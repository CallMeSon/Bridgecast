//! Tauri 2 Rust core of Bridgecast (migration in progress; the Electron app stays the product).

mod capture;
mod clicker;
#[cfg(feature = "e2e")]
mod control;
mod crash;
pub mod data_safety;
#[cfg(windows)]
mod file_paths;
mod hdmi;
mod import;
mod legacy_storage;
mod library;
mod net;
mod operator;
mod park;
#[cfg(windows)]
mod permissions;
mod screen;
mod popout;
mod ppt;
mod protocol;
#[cfg(windows)]
mod renderer_watch;
mod settings;
mod slideshow;
#[cfg(windows)]
mod startup;
mod state;
mod updater;
mod web;
mod window_setup;

use crate::import::{ImportJob, is_media_path};
use crate::library::{decode_bytes, now_ms};
use crate::net::NetSettings;
use crate::net::controller::WinEvent;
use crate::state::AppState;
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

struct ManagedState(Arc<Mutex<AppState>>);

#[tauri::command]
fn popout_closed(app: AppHandle, id: String) {
    popout::closed(&app, &id);
}

fn lock_state<'a>(
    st: &'a State<'_, ManagedState>,
) -> Result<std::sync::MutexGuard<'a, AppState>, String> {
    st.0.lock().map_err(|_| "state lock poisoned".to_string())
}

/// Tells the network output what the saved settings say now.
fn sync_network(st: &AppState) {
    if let Some(net) = &st.net {
        net.apply(NetSettings::from_settings(&st.settings.get()));
    }
}

/// Which app window role a Tauri window label maps to (`AppWindowRole` in `host-rules.ts`).
pub fn window_role(label: &str) -> &'static str {
    if label == "output" || label.starts_with("output-") {
        "hdmi"
    } else if net::window::seq_of_label(label).is_some() {
        "omt"
    } else if web::prepare::deck_of_label(label).is_some() {
        "prepare"
    } else if label == "main" || label.starts_with("popout-") {
        "operator"
    } else {
        "other"
    }
}

/// Which outputs are currently active (`outputsActive` in `src/main/index.ts`).
pub fn outputs_active(st: &AppState) -> (bool, bool) {
    let hdmi = st.hdmi.status["state"].as_str() == Some("showing");
    let omt = st
        .net
        .as_ref()
        .is_some_and(net::controller::NetHandle::window_active);
    (hdmi, omt)
}

/// Broadcasts `web:outputs` when active outputs change and drops capture warnings of outputs that
/// are no longer active (`outputsMaybeChanged` in `src/main/index.ts`).
pub fn outputs_maybe_changed(app: &AppHandle, state: &Arc<Mutex<AppState>>) {
    let (emit_outputs, emit_warnings) = {
        let Ok(mut st) = state.lock() else { return };
        let now = outputs_active(&st);
        let emit_outputs = if st.last_web_outputs != Some(now) {
            st.last_web_outputs = Some(now);
            Some(json!({ "hdmi": now.0, "omt": now.1 }))
        } else {
            None
        };
        let next = web_host_rules_rs::port::update_capture_warnings(
            Value::Array(st.web_capture_warnings.clone()),
            None,
            String::new(),
            false,
            json!({ "hdmi": now.0, "omt": now.1 }),
            None,
        )
        .unwrap_or_else(|_| st.web_capture_warnings.clone());
        let emit_warnings = if next != st.web_capture_warnings {
            st.web_capture_warnings = next.clone();
            Some(Value::Array(next))
        } else {
            None
        };
        (emit_outputs, emit_warnings)
    };
    if let Some(o) = emit_outputs {
        let _ = app.emit("web:outputs", o);
    }
    if let Some(w) = emit_warnings {
        let _ = app.emit("web:captureWarnings", w);
    }
}

/// The HDMI output's renderer died. The dead window stays as cover while a new one is built
/// (`scheduleRestart` in `src/main/display-output.ts`).
fn hdmi_renderer_gone(app: &AppHandle, label: &str) {
    let Some(st) = app.try_state::<ManagedState>() else {
        return;
    };
    let ours = |s: &mut AppState| {
        (s.hdmi.active_label.as_deref() == Some(label) && s.hdmi.begin_crash_recovery())
            .then(|| s.hdmi.cover_label.as_deref() == Some(label))
    };
    if let Some(covering) = st.0.lock().ok().and_then(|mut s| ours(&mut s)) {
        eprintln!("[hdmi] renderer stopped; recreating it");
        std::thread::sleep(std::time::Duration::from_millis(1000));
        // A window that was not on screen covers nothing, and nothing else would destroy it.
        // Not before the wait: destroyed right after its renderer died, it can take the WebView2
        // browser process, and so every window, down with it.
        if !covering && let Some(dead) = app.get_webview_window(label) {
            let _ = dead.destroy();
        }
        run_hdmi_reconcile(app, &st.0);
    }
}

pub fn run_hdmi_reconcile(app: &AppHandle, state: &Arc<Mutex<AppState>>) {
    // The windows are dead: none is built, shown or moved again in this process.
    if crash::crashing() {
        return;
    }
    // A plan and its window work are one step, or a plan made later could be run first. Never
    // taken on the main thread (window creation waits for it) or under the state lock.
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let _one = ONE_AT_A_TIME.lock();
    let outcome = {
        let Ok(mut st) = state.lock() else { return };
        let out = st.hdmi.plan_reconcile(app);
        if let Some(tid) = out.retarget_id {
            let mut h = st.settings.get()["hdmi"].clone();
            if let Some(o) = h.as_object_mut() {
                o.insert("displayId".into(), json!(tid));
            }
            let _ = st.settings.save_hdmi(h);
        }
        out
    };
    hdmi::execute_window_op(app, outcome.op, outcome.allow_close);
    if let Some(status) = outcome.status_changed {
        let _ = app.emit("hdmi:status", &status);
        outputs_maybe_changed(app, state);
    }
    // A native show moves with the output window.
    slideshow::stage::update();
    if let Ok((data_root, hdmi)) = state
        .lock()
        .map(|st| (st.data_root.clone(), st.hdmi.status.clone()))
    {
        crash::output_is_up(&data_root, &hdmi);
    }
}

/// The `screen` events of Electron's `HdmiOutput`. Tauri passes on no display change, so the
/// displays, and the one the operator window is on, are read several times a second. The first
/// reading places the output at startup.
fn watch_displays(app: AppHandle, state: Arc<Mutex<AppState>>) {
    std::thread::spawn(move || {
        let mut seen = None;
        loop {
            // The list marks the operator's display, so a moved window is a change too.
            let now = state
                .lock()
                .ok()
                .map(|st| st.hdmi.displays_for_renderer(&app));
            if let Some(now) = now
                && seen.as_ref() != Some(&now)
            {
                let _ = app.emit("displays:changed", &now);
                run_hdmi_reconcile(&app, &state);
                seen = Some(now);
            } else if RECONCILE_WANTED.swap(false, Ordering::SeqCst) {
                run_hdmi_reconcile(&app, &state);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    });
}

/// Keeps one page per web deck of the open event (and the page on air) open.
pub fn sync_web(st: &mut AppState) {
    let Some(web) = st.web.clone() else { return };
    let decks = st.active_decks();
    let shown = st.program["shown"]["web"]["deckId"]
        .as_str()
        .map(ToString::to_string);
    web.sync(&decks, shown.as_deref());
    let canvas = &st.program["canvas"];
    if let (Some(w), Some(h)) = (canvas["width"].as_i64(), canvas["height"].as_i64()) {
        web.set_canvas(w, h);
    }
}

/// The pages' own sound follows the program: only the page on air is unmuted on this PC, and its
/// pipe feeds the outputs (the output windows add the deck level and the master).
pub fn sync_web_sound(st: &mut AppState) {
    let Some(web) = st.web.clone() else { return };
    let live = st.program["shown"]["web"]["deckId"]
        .as_str()
        .map(ToString::to_string);
    let covered = st.program["black"].as_bool() == Some(true)
        || program_rs::port::kv_on_air(st.program.clone()).unwrap_or(false);
    web.apply_sound(live.as_deref(), covered);
    if let Some(pp) = &st.powerpoint {
        pp.sound
            .set_web_pipe(live.as_deref().and_then(|d| web.audio_pipe(d)));
    }
}

/// The open event changed what the HDMI output should do (`watch_displays` acts on it).
static RECONCILE_WANTED: AtomicBool = AtomicBool::new(false);

pub fn emit_state_and_outputs(
    app: &AppHandle,
    st: &mut AppState,
    prog: &Value,
    changed: bool,
    new_owner: Option<String>,
) {
    sync_web(st);
    sync_web_sound(st);
    if !changed {
        return;
    }
    let _ = app.emit("program:state", prog);
    // The Canvas may differ (event override, machine default), and what is on air decides the
    // part of the picture the network sends.
    if let Some(net) = &st.net {
        net.canvas_changed();
    }
    // What is on air decides whether the clicker keys are claimed.
    if let Some(clicker) = &st.clicker {
        clicker.sync();
    }
    // A version found during a show downloads once the Program is off air.
    if let Some(updater) = &st.updater {
        updater.program_changed(prog);
    }
    // What is on air decides which slide shows stay open and where they are.
    if let Some(slideshow) = &st.slideshow {
        slideshow.sync();
    }
    // The live native show sits on the output display, under the output window.
    slideshow::stage::update();
    // A saved edit of a deck that left air is applied now.
    if let Some(editor) = &st.editor {
        editor.left_air();
    }
    // PowerPoint's own volume follows what is on air.
    if let Some(pp) = &st.powerpoint {
        pp.sound.program(&st.program, &st.settings.get()["audio"]);
    }
    if let Some(owner) = new_owner {
        let want_hdmi_on = st
            .lib
            .find_event(&owner)
            .and_then(|e| e.get("outputs"))
            .and_then(|o| o.get("hdmi"))
            .and_then(Value::as_bool)
            == Some(true);
        let mut changed = st.apply_event_outputs(&owner).is_some();
        if want_hdmi_on && st.settings.get()["hdmi"]["enabled"].as_bool() != Some(true) {
            let mut input = st.settings.get()["hdmi"].clone();
            if let Some(o) = input.as_object_mut() {
                o.insert("enabled".into(), Value::Bool(true));
            }
            if let Ok(resolved) = st.hdmi.validate_and_resolve(app, &input)
                && let Ok(saved) = st.settings.save_hdmi(resolved)
            {
                st.hdmi.settings = saved["hdmi"].clone();
                changed = true;
            }
        }
        if changed {
            // The caller holds the state lock: the display thread does the window work.
            RECONCILE_WANTED.store(true, Ordering::SeqCst);
            sync_network(st);
            let _ = app.emit("output:settings", &st.settings.get());
        }
    }
}

#[tauri::command]
fn events_list(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = lock_state(&st)?;
    Ok(Value::Array(guard.lib.list_events()))
}

#[tauri::command]
fn events_create(
    st: State<'_, ManagedState>,
    name: String,
    options: Option<Value>,
) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    guard.lib.create_event(&name, now_ms(), options.as_ref())
}

#[tauri::command]
async fn events_select(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
) -> Result<Value, String> {
    let prog = {
        let mut guard = lock_state(&st)?;
        let (prog, changed, new_owner) = guard.set_event(&event_id)?;
        let _ = guard.lib.touch_event(&event_id, now_ms());
        emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
        prog
    };
    Ok(prog)
}

#[tauri::command]
fn events_summaries(st: State<'_, ManagedState>) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    Ok(Value::Array(guard.lib.event_summaries()))
}

#[tauri::command]
fn events_set_archived(
    st: State<'_, ManagedState>,
    event_id: String,
    archived: bool,
) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    if archived {
        let p = &guard.program;
        let same_air = p.get("airEvent").and_then(Value::as_str) == Some(event_id.as_str());
        let shown = p.get("shown").is_some_and(|v| !v.is_null());
        let kv_on_air = program_rs::port::kv_on_air(p.clone()).unwrap_or(false);
        let kv_flag = p.get("kv").and_then(Value::as_bool).unwrap_or(false);
        let black = p.get("black").and_then(Value::as_bool).unwrap_or(false);
        let has_kv = p.get("kvUrl").is_some_and(|v| !v.is_null());
        if same_air && (shown || (kv_flag && kv_on_air) || (black && has_kv)) {
            return Err(
                "This event is on air. Take a slide of another event, then archive it.".into(),
            );
        }
    }
    guard.lib.set_archived(&event_id, archived)
}

#[tauri::command]
async fn events_delete(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
) -> Result<Value, String> {
    let prog = {
        let mut guard = lock_state(&st)?;
        let (prog, changed, new_owner) = guard.remove_event(&event_id)?;
        emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
        prog
    };
    Ok(prog)
}

#[tauri::command]
fn decks_list(st: State<'_, ManagedState>, event_id: String) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    Ok(Value::Array(guard.lib.get_decks(&event_id)?))
}

#[tauri::command]
fn decks_import(
    st: State<'_, ManagedState>,
    event_id: String,
    files: Vec<Value>,
) -> Result<(), String> {
    let mut guard = lock_state(&st)?;
    let _ = guard.lib.get_decks(&event_id)?;
    if files.len() > 200 {
        return Err("The file list is not valid. Choose the files again.".into());
    }
    let mut jobs = Vec::with_capacity(files.len());
    for f in files {
        let id = f
            .get("id")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "The file list is not valid. Choose the files again.".to_string())?
            .to_string();
        let raw_path = f
            .get("path")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "The file list is not valid. Choose the files again.".to_string())?;
        let p = PathBuf::from(raw_path);
        if !p.is_absolute() {
            return Err(
                "The file location is not valid. Drag the file in from File Explorer, or use Add files."
                    .into(),
            );
        }
        let name = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(raw_path)
            .to_string();
        jobs.push(ImportJob {
            id,
            event_id: event_id.clone(),
            name,
            path: p,
        });
    }
    let tx = guard
        .import_tx
        .as_ref()
        .ok_or_else(|| "Import worker is not running.".to_string())?
        .clone();
    drop(guard);
    for job in jobs {
        let _ = tx.send(job);
    }
    Ok(())
}

/// `async`: the video is copied on a worker thread, with no lock held.
#[tauri::command(async)]
fn decks_add_media(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
    payload: Value,
) -> Result<Value, String> {
    let bad = "The video details are not valid. Choose the video file again.";
    let raw_path = payload
        .get("path")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| bad.to_string())?;
    let path = PathBuf::from(raw_path);
    if !path.is_absolute() {
        return Err(bad.into());
    }
    if !is_media_path(&path) {
        return Err(
            "This file type is not supported. Choose an MP4, M4V, MOV, WebM, MKV or OGV video."
                .into(),
        );
    }
    if !path.is_file() {
        return Err(
            "The video file was not found. Check that it was not moved, then choose it again."
                .into(),
        );
    }
    let duration = payload
        .get("duration")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite() && *v > 0.0)
        .ok_or_else(|| bad.to_string())?;
    let width = payload
        .get("width")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite() && *v > 0.0)
        .map(|v| v.round() as i64)
        .ok_or_else(|| bad.to_string())?;
    let height = payload
        .get("height")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite() && *v > 0.0)
        .map(|v| v.round() as i64)
        .ok_or_else(|| bad.to_string())?;
    let poster = payload
        .get("poster")
        .ok_or_else(|| bad.to_string())
        .and_then(decode_bytes)
        .map_err(|_| bad.to_string())?;
    if poster.is_empty() {
        return Err(bad.into());
    }
    let name = payload
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| {
            path.file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Video")
                .to_string()
        });

    let root = library_root(&st, &event_id)?;
    let staged = library::stage_media_deck(
        &root, &event_id, &name, width, height, &poster, &path, duration,
    )?;
    let mut guard = lock_state(&st)?;
    let deck = guard.lib.register(staged)?;
    let (prog, changed, new_owner) = guard.refresh();
    emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    Ok(deck)
}

/// The library folder, to copy a new deck into with no lock held. Fails for an unknown event.
fn library_root(st: &State<'_, ManagedState>, event_id: &str) -> Result<PathBuf, String> {
    let mut guard = lock_state(st)?;
    let _ = guard.lib.get_decks(event_id)?;
    Ok(guard.lib.root().to_path_buf())
}

#[tauri::command]
fn decks_stage_page(
    st: State<'_, ManagedState>,
    batch: Option<String>,
    png: Value,
) -> Result<String, String> {
    let bytes = decode_bytes(&png)?;
    let mut guard = lock_state(&st)?;
    guard.staging.add(batch, &bytes)
}

/// `async`: the pages and the PDF are copied on a worker thread, with no lock held.
#[tauri::command(async)]
fn decks_add_rendered(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
    payload: Value,
) -> Result<Value, String> {
    let source = match payload.get("source").and_then(Value::as_str) {
        Some("pdf") => "pdf",
        Some("image") => "image",
        _ => return Err("The import result is not valid. Try importing the file again.".into()),
    };
    let what = if source == "pdf" { "PDF" } else { "image" };
    let name = payload
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Untitled")
        .to_string();
    let width = payload.get("width").and_then(Value::as_i64).unwrap_or(1920);
    let height = payload
        .get("height")
        .and_then(Value::as_i64)
        .unwrap_or(1080);
    let notes: Vec<String> = payload
        .get("notes")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .map(|v| v.as_str().unwrap_or("").to_string())
                .collect()
        })
        .unwrap_or_default();
    let source_path = payload
        .get("sourcePath")
        .and_then(Value::as_str)
        .map(ToString::to_string);

    let staged_batch = payload
        .get("staged")
        .and_then(Value::as_str)
        .map(ToString::to_string);

    let root = library_root(&st, &event_id)?;
    let (staged_dir, staged_files, pages) = if let Some(batch_id) = staged_batch {
        let (dir, files) = lock_state(&st)?.staging.take(&batch_id)?;
        (Some(dir), Some(files), Vec::new())
    } else {
        let raw_pages = payload
            .get("pages")
            .and_then(Value::as_array)
            .ok_or_else(|| {
                format!("The {what} render result is empty. Try importing the {what} again.")
            })?;
        if raw_pages.is_empty() {
            return Err(format!(
                "The {what} render result is empty. Try importing the {what} again."
            ));
        }
        let mut decoded = Vec::with_capacity(raw_pages.len());
        for p in raw_pages {
            decoded.push(decode_bytes(p).map_err(|_| {
                format!("The {what} render result is not valid. Try importing the {what} again.")
            })?);
        }
        (None, None, decoded)
    };

    let staged = library::stage_rendered_deck(
        &root,
        &event_id,
        &name,
        source,
        width,
        height,
        pages,
        staged_files,
        &notes,
        source_path.as_deref(),
    );
    if let Some(dir) = staged_dir {
        let _ = std::fs::remove_dir_all(dir);
    }
    let mut guard = lock_state(&st)?;
    let deck = guard.lib.register(staged?)?;
    let (prog, changed, new_owner) = guard.refresh();
    emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    Ok(deck)
}

#[tauri::command]
fn decks_reorder(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
    items: Vec<Value>,
) -> Result<(), String> {
    let mut guard = lock_state(&st)?;
    guard.lib.reorder(&event_id, items)?;
    let (prog, changed, new_owner) = guard.refresh();
    emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    Ok(())
}

#[tauri::command]
fn slides_reorder(
    app: AppHandle,
    st: State<'_, ManagedState>,
    deck_id: String,
    order: Vec<usize>,
) -> Result<(), String> {
    let mut guard = lock_state(&st)?;
    let (prog, changed, new_owner) = guard.reorder_slides(&deck_id, &order)?;
    emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    Ok(())
}

#[tauri::command]
fn decks_remove(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
    deck_id: String,
) -> Result<(), String> {
    let mut guard = lock_state(&st)?;
    guard.lib.remove_deck(&event_id, &deck_id)?;
    if let Some(editor) = &guard.editor {
        editor.forget(&deck_id);
    }
    let (prog, changed, new_owner) = guard.refresh();
    emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    Ok(())
}

fn deck_editor(st: &State<'_, ManagedState>) -> Result<Arc<slideshow::editor::DeckEditor>, String> {
    lock_state(st)?
        .editor
        .clone()
        .ok_or_else(|| "Editing is not available yet. Wait a moment, then try again.".to_string())
}

/// Edit in PowerPoint: opens the deck's working copy (`confirmed` is for LibreOffice, not used here).
#[tauri::command]
async fn deck_edit(st: State<'_, ManagedState>, deck_id: String) -> Result<(), String> {
    let editor = deck_editor(&st)?;
    tauri::async_runtime::spawn_blocking(move || editor.edit(&deck_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn deck_edit_done(st: State<'_, ManagedState>, deck_id: String) -> Result<(), String> {
    let editor = deck_editor(&st)?;
    tauri::async_runtime::spawn_blocking(move || editor.done(&deck_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn deck_apply_now(st: State<'_, ManagedState>, deck_id: String) -> Result<(), String> {
    let editor = deck_editor(&st)?;
    tauri::async_runtime::spawn_blocking(move || editor.apply_now(&deck_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn deck_revert(st: State<'_, ManagedState>, deck_id: String) -> Result<(), String> {
    let editor = deck_editor(&st)?;
    tauri::async_runtime::spawn_blocking(move || editor.revert(&deck_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn deck_is_edited(st: State<'_, ManagedState>, deck_id: String) -> Result<bool, String> {
    Ok(lock_state(&st)?.lib.is_edited(&deck_id))
}

#[tauri::command]
fn decks_orphans(st: State<'_, ManagedState>) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    Ok(Value::Array(guard.lib.orphan_decks()))
}

#[tauri::command]
fn decks_restore(
    app: AppHandle,
    st: State<'_, ManagedState>,
    deck_id: String,
    event_id: String,
) -> Result<bool, String> {
    let mut guard = lock_state(&st)?;
    let restored = guard.lib.restore_deck(&deck_id, &event_id)?;
    if restored {
        let (prog, changed, new_owner) = guard.refresh();
        emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    }
    Ok(restored)
}

#[tauri::command]
fn decks_rename(
    st: State<'_, ManagedState>,
    event_id: String,
    deck_id: String,
    name: String,
) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    guard.lib.rename_deck(&event_id, &deck_id, &name)
}

#[tauri::command]
fn decks_set_fit(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
    deck_id: String,
    fit: Value,
) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let deck = guard.lib.set_deck_fit(&event_id, &deck_id, fit)?;
    let (prog, changed, new_owner) = guard.refresh();
    emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    Ok(deck)
}

#[tauri::command]
fn decks_set_audio(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
    deck_id: String,
    audio: Value,
) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let deck = guard.lib.set_deck_audio(&event_id, &deck_id, &audio)?;
    let (prog, changed, new_owner) = guard.refresh();
    emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    Ok(deck)
}

#[tauri::command]
fn deck_set_playback(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
    deck_id: String,
    playback: Value,
) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let deck = guard.lib.set_playback(&event_id, &deck_id, playback)?;
    let (prog, changed, new_owner) = guard.refresh();
    emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    Ok(deck)
}

#[tauri::command]
fn sections_add(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
    at: Value,
) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let res = guard.lib.add_section(&event_id, &at, None)?;
    let (prog, changed, new_owner) = guard.refresh();
    emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    Ok(res)
}

#[tauri::command]
fn sections_rename(
    st: State<'_, ManagedState>,
    event_id: String,
    section_id: String,
    name: String,
) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    guard.lib.rename_section(&event_id, &section_id, &name)
}

#[tauri::command]
fn sections_remove(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
    section_id: String,
) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let ev = guard.lib.remove_section(&event_id, &section_id)?;
    let (prog, changed, new_owner) = guard.refresh();
    emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    Ok(ev)
}

#[tauri::command]
fn events_set_canvas(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
    canvas: Option<Value>,
) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let ev = guard.lib.set_event_canvas(&event_id, canvas)?;
    let (prog, changed, new_owner) = guard.refresh();
    emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    Ok(ev)
}

#[tauri::command]
fn canvas_set_default(
    app: AppHandle,
    st: State<'_, ManagedState>,
    canvas: Value,
) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let saved = guard.settings.save_canvas(canvas)?;
    let (prog, changed, new_owner) = guard.refresh();
    emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    Ok(saved)
}

#[tauri::command]
fn import_set_format(st: State<'_, ManagedState>, format: Value) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    guard.settings.save_ppt_import_format(format)
}

#[tauri::command]
fn header_set_hidden(st: State<'_, ManagedState>, hidden: Value) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    guard.settings.save_header_hidden(hidden)
}

#[tauri::command]
fn kv_set(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
    path: String,
) -> Result<Value, String> {
    if !std::path::Path::new(&path).is_absolute() {
        return Err(
            "The file location is not valid. Choose the KV image with Select image or Replace."
                .into(),
        );
    }
    let mut guard = lock_state(&st)?;
    let (ev, prog, changed, new_owner) = guard.set_kv(&event_id, &path)?;
    emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    Ok(ev)
}

#[tauri::command]
fn kv_clear(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let (ev, prog, changed, new_owner) = guard.clear_kv(&event_id)?;
    emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    Ok(ev)
}

#[tauri::command]
fn program_get(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = lock_state(&st)?;
    Ok(guard.session_payload())
}

#[tauri::command]
async fn program_dispatch(
    app: AppHandle,
    st: State<'_, ManagedState>,
    action: Value,
) -> Result<Value, String> {
    // Resume PowerPoint clears the manager's fallback first (the engine gate refuses it while set).
    if action.get("type").and_then(Value::as_str) == Some("resumeNative") {
        let (slideshow, prog) = {
            let guard = lock_state(&st)?;
            (guard.slideshow.clone(), guard.program.clone())
        };
        if let Some(slideshow) = slideshow
            && let Some(id) = action.get("deckId").and_then(Value::as_str)
        {
            slideshow.resume_native(id);
        }
        return Ok(prog);
    }
    let prog = {
        let mut guard = lock_state(&st)?;
        let (prog, changed, new_owner) = guard.dispatch(action)?;
        emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
        prog
    };
    Ok(prog)
}

#[tauri::command]
fn settings_get(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = lock_state(&st)?;
    Ok(guard.settings.get())
}

#[tauri::command]
async fn clicker_status(clicker: State<'_, clicker::ClickerHandle>) -> Result<Value, String> {
    let status = clicker.status();
    Ok(if status.is_null() {
        clicker.sync_wait()
    } else {
        status
    })
}

#[tauri::command]
async fn clicker_set(
    st: State<'_, ManagedState>,
    clicker: State<'_, clicker::ClickerHandle>,
    on: bool,
) -> Result<Value, String> {
    {
        let mut guard = lock_state(&st)?;
        let _ = guard.settings.save_global_clicker(on)?;
    }
    // The clicker thread reads the settings itself: the lock must be free before it is asked.
    Ok(clicker.sync_wait())
}

#[tauri::command]
async fn clicker_set_keys(
    st: State<'_, ManagedState>,
    clicker: State<'_, clicker::ClickerHandle>,
    keys: Value,
) -> Result<Value, String> {
    if !keys.is_array() {
        return Err("The clicker keys are not valid. Reload the app, then try again.".into());
    }
    {
        let mut guard = lock_state(&st)?;
        let _ = guard.settings.save_clicker_keys(keys)?;
    }
    Ok(clicker.sync_wait())
}

/// The notice of a crash restart, for the console's notice area (`onDeckEditError`).
#[tauri::command]
fn recovery_notice(st: State<'_, ManagedState>) -> Result<Option<Value>, String> {
    Ok(lock_state(&st)?
        .take_recovery_notice()
        .map(|message| json!({ "deckId": "", "message": message })))
}

#[tauri::command]
fn app_version() -> String {
    concat!(env!("CARGO_PKG_VERSION"), "-tauri").to_string()
}

#[tauri::command]
fn displays_list(app: AppHandle, st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = lock_state(&st)?;
    Ok(Value::Array(guard.hdmi.displays_for_renderer(&app)))
}

#[tauri::command]
fn hdmi_get_status(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = lock_state(&st)?;
    Ok(guard.hdmi.status.clone())
}

#[tauri::command]
async fn hdmi_set(
    app: AppHandle,
    st: State<'_, ManagedState>,
    hdmi: Value,
) -> Result<Value, String> {
    let saved = {
        let mut guard = lock_state(&st)?;
        let resolved = guard.hdmi.validate_and_resolve(&app, &hdmi)?;
        let saved = guard.settings.save_hdmi(resolved)?;
        let enabled = saved["hdmi"]["enabled"].as_bool().unwrap_or(false);
        guard.hdmi.settings = saved["hdmi"].clone();
        guard.remember_output(json!({ "hdmi": enabled }));
        saved
    };
    run_hdmi_reconcile(&app, &st.0);
    Ok(saved)
}

#[tauri::command]
fn audio_set(app: AppHandle, st: State<'_, ManagedState>, audio: Value) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let saved = guard.settings.save_audio(audio)?;
    let _ = app.emit("audio:settings", &saved["audio"]);
    if let Some(pp) = &guard.powerpoint {
        pp.sound.program(&guard.program, &saved["audio"]);
    }
    Ok(saved)
}

#[tauri::command]
fn audio_patch(app: AppHandle, st: State<'_, ManagedState>, patch: Value) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let saved = guard.settings.patch_audio(patch)?;
    let _ = app.emit("audio:settings", &saved["audio"]);
    if let Some(pp) = &guard.powerpoint {
        pp.sound.program(&guard.program, &saved["audio"]);
    }
    Ok(saved)
}

/// Raw 48 kHz planar stereo from the network window's sound tap (`samples` in the header).
#[tauri::command]
fn omt_audio(
    window: tauri::WebviewWindow,
    net: State<'_, net::controller::NetHandle>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let Some(seq) = net::window::seq_of_label(window.label()) else {
        return Err("Not the network window.".into());
    };
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Sound must be sent as raw bytes.".into());
    };
    let samples: u32 = request
        .headers()
        .get("samples")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .ok_or("Sound has no sample count.")?;
    let data: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect();
    // No application lock: the sound must not wait while the app is busy.
    net.window_event(seq, WinEvent::Audio { data, samples });
    Ok(())
}

/// The network window's sound tap could not load (`reportOmtWarning`).
#[tauri::command]
fn omt_warning(
    window: tauri::WebviewWindow,
    st: State<'_, ManagedState>,
    warning: String,
) -> Result<(), String> {
    let Some(seq) = net::window::seq_of_label(window.label()) else {
        return Err("Not the network window.".into());
    };
    let net = lock_state(&st)?.net.clone();
    if let Some(net) = net {
        net.window_event(seq, WinEvent::Warning(warning));
    }
    Ok(())
}

#[tauri::command]
async fn output_ready(
    app: AppHandle,
    window: tauri::WebviewWindow,
    st: State<'_, ManagedState>,
) -> Result<(), String> {
    if let Some(seq) = net::window::seq_of_label(window.label()) {
        // Only this window's own renderer can make the network output ready.
        let net = lock_state(&st)?.net.clone();
        if let Some(net) = net {
            net.window_event(seq, WinEvent::Ready);
        }
        return Ok(());
    }
    {
        let mut guard = lock_state(&st)?;
        if guard.hdmi.active_label.as_deref() != Some(window.label()) {
            return Ok(());
        }
        guard.hdmi.ready = true;
    }
    run_hdmi_reconcile(&app, &st.0);
    Ok(())
}

#[tauri::command]
fn output_settled(window: tauri::WebviewWindow, deck_id: String) {
    if window_role(window.label()) == "hdmi" {
        slideshow::stage::set_settled(Some(deck_id));
    }
}

#[tauri::command]
fn omt_get_status(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = lock_state(&st)?;
    Ok(guard.net.as_ref().map_or_else(
        || net::NetStatus::off().to_json(),
        |n| n.status(net::NetId::Omt).to_json(),
    ))
}

#[tauri::command]
fn omt_set(st: State<'_, ManagedState>, omt: Value) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let saved = guard.settings.save_omt(omt)?;
    let enabled = saved["omt"]["enabled"].as_bool().unwrap_or(false);
    guard.remember_output(json!({ "omt": enabled }));
    sync_network(&guard);
    Ok(saved)
}

#[tauri::command]
fn ndi_get_status(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = lock_state(&st)?;
    Ok(guard.net.as_ref().map_or_else(
        || net::NetStatus::off().to_json(),
        |n| n.status(net::NetId::Ndi).to_json(),
    ))
}

#[tauri::command]
fn ndi_set(st: State<'_, ManagedState>, ndi: Value) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let saved = guard.settings.save_ndi(ndi)?;
    let enabled = saved["ndi"]["enabled"].as_bool().unwrap_or(false);
    guard.remember_output(json!({ "ndi": enabled }));
    sync_network(&guard);
    Ok(saved)
}

#[tauri::command]
fn network_set_fps(st: State<'_, ManagedState>, fps: i64) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let mut omt = guard.settings.get()["omt"].clone();
    if let Some(o) = omt.as_object_mut() {
        o.insert("fps".into(), json!(if fps == 60 { 60 } else { 30 }));
    }
    let saved = guard.settings.save_omt(omt)?;
    sync_network(&guard);
    Ok(saved)
}

#[tauri::command]
fn network_set_content_only(st: State<'_, ManagedState>, on: bool) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let saved = guard.settings.save_send_content_only(on)?;
    if let Some(net) = &guard.net {
        net.content_changed();
    }
    Ok(saved)
}

#[tauri::command]
fn web_source_id(deck_id: String) -> Value {
    json!({ "kind": "tab", "id": deck_id })
}

#[tauri::command]
fn web_statuses(st: State<'_, ManagedState>) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    if let Some(web) = &guard.web {
        return Ok(Value::Array(
            web.statuses().iter().map(web::PageStatus::to_value).collect(),
        ));
    }
    let decks = guard.active_decks();
    let statuses: Vec<Value> = decks
        .iter()
        .filter(|d| d.get("source").and_then(Value::as_str) == Some("web"))
        .map(|d| {
            json!({
                "deckId": d.get("id"),
                "status": "loading"
            })
        })
        .collect();
    Ok(Value::Array(statuses))
}

/// An address a web deck may take (`sanitizeWebUrl`): the cleaned address, or the reason.
fn clean_web_url(input: &str) -> Result<String, String> {
    let clean = web_rs::port::sanitize_web_url(input.to_string())?;
    match clean.get("url").and_then(Value::as_str) {
        Some(url) => Ok(url.to_string()),
        None => Err(clean
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("Enter a web address.")
            .to_string()),
    }
}

/// A black PNG at the canvas size: a new web deck's first picture until its page has loaded.
fn black_png(width: i64, height: i64) -> Result<Vec<u8>, String> {
    let (w, h) = (width.clamp(1, 8192) as u32, height.clamp(1, 8192) as u32);
    let img = image::RgbaImage::from_pixel(w, h, image::Rgba([0, 0, 0, 255]));
    let mut out = std::io::Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    Ok(out.into_inner())
}

#[tauri::command]
fn web_add(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
    url: String,
    name: Option<String>,
) -> Result<Value, String> {
    let url = clean_web_url(&url)?;
    let given = name.unwrap_or_default();
    let given = given.trim();
    let mut guard = lock_state(&st)?;
    let width = guard.program["canvas"]["width"].as_i64().unwrap_or(1920);
    let height = guard.program["canvas"]["height"].as_i64().unwrap_or(1080);
    let png = black_png(width, height)?;
    let name = if given.is_empty() {
        web_rs::port::web_domain(url.clone())?
    } else {
        web_host_rules_rs::port::web_deck_name(given.to_string(), url.clone())?
    };
    let deck = guard
        .lib
        .add_web_deck(&event_id, &name, &url, width, height, &png)?;
    let (prog, changed, new_owner) = guard.refresh();
    emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
    if given.is_empty()
        && let (Some(web), Some(id)) = (&guard.web, deck["id"].as_str())
    {
        web.name_from_title(id);
    }
    Ok(deck)
}

/// The page host and the shared state, for the commands that wait on a page.
fn web_host(st: &State<'_, ManagedState>) -> Result<Arc<web::WebHost>, String> {
    lock_state(st)?
        .web
        .clone()
        .ok_or_else(|| "The web page is not open. Reload the deck, then try again.".to_string())
}

#[tauri::command]
async fn web_set_url(
    st: State<'_, ManagedState>,
    deck_id: String,
    url: String,
) -> Result<Value, String> {
    let url = clean_web_url(&url)?;
    let (deck, host) = {
        let mut guard = lock_state(&st)?;
        (guard.lib.set_web_url(&deck_id, &url)?, guard.web.clone())
    };
    if let Some(host) = host {
        // No page open (a deck of another event): it loads the new address when its event opens.
        let _ = tauri::async_runtime::spawn_blocking(move || host.navigate(&deck_id, &url)).await;
    }
    Ok(deck)
}

#[tauri::command]
async fn web_reload(st: State<'_, ManagedState>, deck_id: String) -> Result<(), String> {
    let host = web_host(&st)?;
    tauri::async_runtime::spawn_blocking(move || host.reload(&deck_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn web_nav(
    st: State<'_, ManagedState>,
    deck_id: String,
    dir: String,
) -> Result<(), String> {
    if dir != "back" && dir != "forward" {
        return Err("The navigation is not valid. Use Back or Forward.".into());
    }
    let host = web_host(&st)?;
    let step = if dir == "back" { -1 } else { 1 };
    tauri::async_runtime::spawn_blocking(move || host.step_history(&deck_id, step))
        .await
        .map_err(|e| e.to_string())?
}

/// Only the operator window (and its pop-outs) or a Prepare window drive a page; outputs only show it.
fn control_window(window: &tauri::WebviewWindow) -> Result<&'static str, String> {
    let role = window_role(window.label());
    if role == "operator" || role == "prepare" {
        Ok(role)
    } else {
        Err("This window cannot control a web page.".into())
    }
}

/// One input event of the operator's Interact (or a frozen page): false when refused.
/// A Prepare window may drive only the deck it was opened for (`prepareInputAllowed`).
#[tauri::command]
fn web_input(
    window: tauri::WebviewWindow,
    st: State<'_, ManagedState>,
    deck_id: String,
    input: Value,
) -> Result<bool, String> {
    let role = control_window(&window)?;
    let prepare_deck = web::prepare::deck_of_label(window.label()).map(ToString::to_string);
    if !web_host_rules_rs::port::prepare_input_allowed(
        role.to_string(),
        deck_id.clone(),
        prepare_deck,
    )? {
        return Ok(false);
    }
    Ok(web_host(&st)?.prepare_input(&deck_id, &input))
}

#[tauri::command]
fn web_set_interact(
    window: tauri::WebviewWindow,
    st: State<'_, ManagedState>,
    deck_id: String,
    on: bool,
) -> Result<(), String> {
    let role = control_window(&window)?;
    let prepare_deck = web::prepare::deck_of_label(window.label()).map(ToString::to_string);
    if !web_host_rules_rs::port::prepare_input_allowed(
        role.to_string(),
        deck_id.clone(),
        prepare_deck,
    )? {
        return Err("This window cannot control a web page.".into());
    }
    web_host(&st)?.set_interact(&deck_id, on, window.label())
}

#[tauri::command]
fn web_stop(st: State<'_, ManagedState>, deck_id: String) -> Result<(), String> {
    web_host(&st)?.stop(&deck_id)
}

#[tauri::command]
async fn web_home(st: State<'_, ManagedState>, deck_id: String) -> Result<(), String> {
    let (host, url) = {
        let mut guard = lock_state(&st)?;
        let url = guard
            .lib
            .get_deck(&deck_id)?
            .get("web")
            .and_then(|w| w.get("url"))
            .and_then(Value::as_str)
            .map(ToString::to_string);
        (guard.web.clone(), url)
    };
    let (Some(host), Some(url)) = (host, url) else {
        return Err("The web page is not open. Reload the deck, then try again.".into());
    };
    tauri::async_runtime::spawn_blocking(move || host.navigate(&deck_id, &url))
        .await
        .map_err(|e| e.to_string())?
}

/// An app window received a captured frame of the page (ready gate). Only active outputs (or the
/// operator window when no output is active) count; a Prepare window never opens the ready gate.
#[tauri::command]
fn web_frame(
    window: tauri::WebviewWindow,
    st: State<'_, ManagedState>,
    deck_id: String,
) -> Result<(), String> {
    let (host, active) = {
        let guard = lock_state(&st)?;
        (guard.web.clone(), outputs_active(&guard))
    };
    let role = window_role(window.label());
    let allowed = web_host_rules_rs::port::frame_sender_allowed(
        role.to_string(),
        json!({ "hdmi": active.0, "omt": active.1 }),
    )
    .ok()
    .and_then(|v| v.as_bool())
    .unwrap_or(false);
    if allowed && let Some(host) = host {
        host.frame_seen(&deck_id);
    }
    Ok(())
}

/// An active output (or the operator when no output is active) lost its capture of the page.
#[tauri::command]
fn web_ended(
    window: tauri::WebviewWindow,
    st: State<'_, ManagedState>,
    deck_id: String,
) -> Result<(), String> {
    let (host, active) = {
        let guard = lock_state(&st)?;
        (guard.web.clone(), outputs_active(&guard))
    };
    let role = window_role(window.label());
    let allowed = web_host_rules_rs::port::frame_sender_allowed(
        role.to_string(),
        json!({ "hdmi": active.0, "omt": active.1 }),
    )
    .ok()
    .and_then(|v| v.as_bool())
    .unwrap_or(false);
    if allowed && let Some(host) = host {
        host.capture_ended(&deck_id);
    }
    Ok(())
}

/// An output (or operator) reports it paused the live page's stream during HOLD (`HeldAcks`).
#[tauri::command]
fn web_held(
    window: tauri::WebviewWindow,
    st: State<'_, ManagedState>,
    deck_id: String,
) -> Result<(), String> {
    let acks = Arc::clone(&lock_state(&st)?.web_held_acks);
    acks.ack(&deck_id, window_role(window.label()));
    Ok(())
}

/// Opens (or focuses) the Prepare window for `deck_id`. Async so WebView2 window creation runs
/// off the IPC thread and never deadlocks the UI message loop.
#[tauri::command]
async fn web_open_prepare(
    app: AppHandle,
    st: State<'_, ManagedState>,
    deck_id: String,
) -> Result<(), String> {
    let (data_root, quiet, host) = {
        let guard = lock_state(&st)?;
        (guard.data_root.clone(), guard.quiet, guard.web.clone())
    };
    let label = web::prepare::label_for(&deck_id).ok_or_else(|| "Invalid deck ID.".to_string())?;
    web::prepare::open(&app, &deck_id, &data_root, quiet, move || {
        if let Some(host) = host {
            host.release_interact_owner(&label);
        }
    })
}

/// Drops Interact switches owned by a Prepare window that is reloading or closing (AC-033.48).
#[tauri::command]
fn web_prepare_closing(
    window: tauri::WebviewWindow,
    st: State<'_, ManagedState>,
) -> Result<(), String> {
    if window_role(window.label()) != "prepare" {
        return Ok(());
    }
    if let Some(host) = lock_state(&st)?.web.clone() {
        host.release_interact_owner(window.label());
    }
    Ok(())
}

/// Closes the Prepare window cleanly when its page calls `window.close()` (Done button).
#[tauri::command]
fn web_close_prepare(
    window: tauri::WebviewWindow,
    st: State<'_, ManagedState>,
) -> Result<(), String> {
    if window_role(window.label()) != "prepare" {
        return Ok(());
    }
    if let Some(host) = lock_state(&st)?.web.clone() {
        host.release_interact_owner(window.label());
    }
    let _ = window.close();
    Ok(())
}

/// Clears all website sign-in data and reloads pages; refused while any web page is on air.
#[tauri::command]
async fn web_sign_out(st: State<'_, ManagedState>) -> Result<(), String> {
    let (host, web_live) = {
        let guard = lock_state(&st)?;
        (
            guard.web.clone(),
            guard.program["shown"]["web"].is_object(),
        )
    };
    if let Some(host) = host {
        tauri::async_runtime::spawn_blocking(move || host.sign_out_all())
            .await
            .map_err(|e| e.to_string())?
    } else if web_live {
        Err(web::SIGN_OUT_LIVE.into())
    } else {
        Ok(())
    }
}

/// Which outputs count for the ready gate (`{ hdmi, omt }`).
#[tauri::command]
fn web_outputs(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = lock_state(&st)?;
    let (hdmi, omt) = outputs_active(&guard);
    Ok(json!({ "hdmi": hdmi, "omt": omt }))
}

/// Reports (or clears) a capture failure on an HDMI or OMT output window.
#[tauri::command]
fn web_capture_failed(
    app: AppHandle,
    window: tauri::WebviewWindow,
    st: State<'_, ManagedState>,
    deck_id: String,
    failed: bool,
) -> Result<(), String> {
    let role = window_role(window.label());
    if role != "hdmi" && role != "omt" {
        return Ok(());
    }
    let emit_warnings = {
        let mut guard = lock_state(&st)?;
        let active = outputs_active(&guard);
        let deck = guard.active_decks().into_iter().find(|d| {
            d.get("id").and_then(Value::as_str) == Some(deck_id.as_str())
        });
        let kind = deck
            .and_then(|d| playback_rs::port::playback_of(d).ok())
            .filter(|p| p == "native")
            .map(|_| "slides".to_string())
            .unwrap_or_else(|| "web".to_string());
        let next = web_host_rules_rs::port::update_capture_warnings(
            Value::Array(guard.web_capture_warnings.clone()),
            Some(role.to_string()),
            deck_id,
            failed,
            json!({ "hdmi": active.0, "omt": active.1 }),
            Some(kind),
        )?;
        if next != guard.web_capture_warnings {
            guard.web_capture_warnings = next.clone();
            Some(Value::Array(next))
        } else {
            None
        }
    };
    if let Some(w) = emit_warnings {
        let _ = app.emit("web:captureWarnings", w);
    }
    Ok(())
}

/// Active capture warnings reported by output windows.
#[tauri::command]
fn web_capture_warnings(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = lock_state(&st)?;
    Ok(Value::Array(guard.web_capture_warnings.clone()))
}

/// What an output shows of a web deck: the helper window's captured frames (`frames`), or the page
/// itself in a frame when no helper exists (`page`, the in-memory helper under test).
#[tauri::command]
async fn web_stream(st: State<'_, ManagedState>, deck_id: String) -> Result<Value, String> {
    let (web, frames, page_url) = {
        let mut guard = lock_state(&st)?;
        #[cfg(feature = "e2e")]
        if let Some(url) = guard.fake_streams.get(&deck_id) {
            return Ok(json!({ "kind": "frames", "url": url }));
        }
        let page_url = guard
            .lib
            .get_deck(&deck_id)
            .ok()
            .and_then(|d| {
                d.get("web")
                    .and_then(|w| w.get("url"))
                    .and_then(Value::as_str)
                    .map(ToString::to_string)
            })
            .unwrap_or_else(|| guard.web_url.clone());
        (guard.web.clone(), guard.web_frames.clone(), page_url)
    };
    let (Some(web), Some(frames)) = (web.filter(|w| w.real()), frames) else {
        return Ok(json!({ "kind": "page", "url": page_url }));
    };
    let no_picture = "The web page cannot be captured yet.";
    tauri::async_runtime::spawn_blocking(move || {
        // The page may still be opening when the first output asks.
        let end = Instant::now() + Duration::from_secs(3);
        let hwnd = loop {
            if let Some(h) = web.window_id(&deck_id).and_then(|w| w.parse::<isize>().ok()) {
                break h;
            }
            if Instant::now() >= end {
                return Err(no_picture.to_string());
            }
            std::thread::sleep(Duration::from_millis(50));
        };
        frames.ensure(&deck_id, hwnd);
        if frames.wait_frame(&deck_id, Duration::from_secs(3)) {
            Ok(json!({ "kind": "frames", "url": frames.url(&deck_id) }))
        } else {
            Err(no_picture.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn web_nav_states(st: State<'_, ManagedState>) -> Result<Value, String> {
    Ok(Value::Array(
        lock_state(&st)?
            .web
            .as_ref()
            .map(|w| w.nav_states().iter().map(web::engine::NavState::to_value).collect())
            .unwrap_or_default(),
    ))
}

/// A page zoom from the list; refused while the deck is on air and not frozen.
#[tauri::command]
async fn web_set_zoom(
    st: State<'_, ManagedState>,
    deck_id: String,
    zoom: f64,
) -> Result<Value, String> {
    let (host, deck) = {
        let mut guard = lock_state(&st)?;
        let host = guard
            .web
            .clone()
            .ok_or_else(|| "The web page is not open. Reload the deck, then try again.".to_string())?;
        let live = guard.program["shown"]["web"]["deckId"].as_str() == Some(deck_id.as_str());
        let frozen = guard.program["frozen"].as_bool() == Some(true);
        if live && !frozen {
            return Err("Freeze first or take another deck, then change the page zoom.".into());
        }
        (host, guard.lib.set_web_zoom(&deck_id, zoom)?)
    };
    // The helper applies it to the page, not to the window; a failure is only a warning.
    let _ = tauri::async_runtime::spawn_blocking(move || host.set_zoom(&deck_id, zoom)).await;
    Ok(deck)
}

#[tauri::command]
fn web_deck_url(st: State<'_, ManagedState>, deck_id: String) -> Result<String, String> {
    let mut guard = lock_state(&st)?;
    if let Ok(d) = guard.lib.get_deck(&deck_id)
        && let Some(u) = d
            .get("web")
            .and_then(|w| w.get("url"))
            .and_then(Value::as_str)
    {
        return Ok(u.to_string());
    }
    Ok(guard.web_url.clone())
}

#[tauri::command]
fn slideshow_source_id(
    window: tauri::WebviewWindow,
    st: State<'_, ManagedState>,
    _deck_id: String,
) -> Result<String, String> {
    if window_role(window.label()) == "prepare" {
        return Err("This window cannot read the slide show capture.".into());
    }
    let guard = lock_state(&st)?;
    Ok(guard
        .ppt
        .as_ref()
        .and_then(|p| p.session.as_ref())
        .and_then(|s| s.capture_id.clone().or_else(|| Some(s.window_id.clone())))
        .unwrap_or_default())
}

#[tauri::command]
async fn slideshow_stream_url(
    st: State<'_, ManagedState>,
    deck_id: String,
) -> Result<String, String> {
    let (powerpoint, slideshow, control_port, latest) = {
        let guard = lock_state(&st)?;
        (
            guard.powerpoint.clone(),
            guard.slideshow.clone(),
            guard.control_port,
            Arc::clone(&guard.ppt_latest_jpeg),
        )
    };
    let no_picture = "The slide show cannot be captured on this PC yet.";
    // Without a captured frame the layer shows the slide's picture (never black, never desktop).
    if let Some(pp) = powerpoint {
        let hwnd = slideshow
            .and_then(|s| s.capture_window_id(&deck_id))
            .and_then(|id| id.parse::<isize>().ok())
            .ok_or(no_picture)?;
        return tauri::async_runtime::spawn_blocking(move || {
            pp.frames.ensure(&deck_id, hwnd);
            if pp.frames.wait_frame(&deck_id, Duration::from_secs(3)) {
                Ok(pp.frames.url(&deck_id))
            } else {
                Err(no_picture.to_string())
            }
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    if !latest.lock().is_ok_and(|g| g.is_some()) {
        return Err(no_picture.into());
    }
    Ok(format!("http://127.0.0.1:{control_port}/ppt-stream"))
}

/// The operator note about PowerPoint's sound (null = none).
#[tauri::command]
fn slideshow_note(st: State<'_, ManagedState>) -> Result<Option<String>, String> {
    Ok(lock_state(&st)?.powerpoint.as_ref().and_then(|p| p.sound.note()))
}

#[tauri::command]
fn slideshow_audio_route(st: State<'_, ManagedState>) -> Result<String, String> {
    Ok(lock_state(&st)?
        .powerpoint
        .as_ref()
        .map_or_else(|| "device".to_string(), |p| p.sound.route_mode()))
}

/// A window asks for PowerPoint's sound: 10 ms blocks of planar float32 bytes, while a native
/// slide is on air.
#[tauri::command]
fn slideshow_audio_subscribe(
    window: tauri::WebviewWindow,
    fanout: State<'_, Arc<slideshow::sound::PcmFanout>>,
    on_block: tauri::ipc::Channel<tauri::ipc::InvokeResponseBody>,
) -> Result<(), String> {
    fanout.add(
        window.label(),
        Box::new(move |block| {
            on_block
                .send(tauri::ipc::InvokeResponseBody::Raw(block.to_vec()))
                .is_ok()
        }),
    );
    Ok(())
}

fn updater_of(
    st: &State<'_, ManagedState>,
) -> Result<Option<Arc<updater::UpdateManager>>, String> {
    Ok(lock_state(st)?.updater.clone())
}

/// Why updates are off goes to the log only (`updater::init`): Electron's status carries no
/// reason, and Settings prints whatever reason it is given.
fn update_status_of(u: &Option<Arc<updater::UpdateManager>>) -> Value {
    u.as_ref()
        .map_or_else(|| json!({ "kind": "unsupported" }), |u| u.status())
}

#[tauri::command]
fn update_status(st: State<'_, ManagedState>) -> Result<Value, String> {
    let u = updater_of(&st)?;
    Ok(update_status_of(&u))
}

#[tauri::command]
async fn update_check(st: State<'_, ManagedState>) -> Result<Value, String> {
    let u = updater_of(&st)?;
    if let Some(m) = u.clone() {
        let _ = tauri::async_runtime::spawn_blocking(move || m.check(true)).await;
    }
    Ok(update_status_of(&u))
}

#[tauri::command]
async fn update_download(st: State<'_, ManagedState>) -> Result<Value, String> {
    let u = updater_of(&st)?;
    if let Some(m) = u.clone() {
        let _ = tauri::async_runtime::spawn_blocking(move || m.download()).await;
    }
    Ok(update_status_of(&u))
}

#[tauri::command]
fn update_install(st: State<'_, ManagedState>) -> Result<bool, String> {
    Ok(updater_of(&st)?.is_some_and(|m| m.install()))
}

#[tauri::command]
fn update_skip(st: State<'_, ManagedState>) -> Result<Value, String> {
    let u = updater_of(&st)?;
    if let Some(m) = &u {
        m.skip();
    }
    Ok(update_status_of(&u))
}

#[tauri::command]
fn slideshow_status(st: State<'_, ManagedState>) -> Result<Value, String> {
    let (decks, slideshow) = {
        let mut guard = lock_state(&st)?;
        (guard.active_decks(), guard.slideshow.clone())
    };
    Ok(match slideshow {
        Some(s) => s.status(&decks, None, "powerpoint"),
        None => slideshow::output::default_status(),
    })
}

#[tauri::command]
fn data_copy_from_electron(
    app: AppHandle,
    st: State<'_, ManagedState>,
    source_dir: Option<String>,
) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let src = match source_dir.filter(|s| !s.is_empty()) {
        Some(s) => PathBuf::from(s),
        None => data_safety::default_electron_data_dir().ok_or_else(|| {
            "Could not locate Electron Bridgecast data folder (APPDATA is unset).".to_string()
        })?,
    };
    let dst = guard.data_root.clone();
    let report = data_safety::copy_from_electron_into_locked(&src, &dst)?;
    guard.reload_from_disk()?;
    let prog = guard.program.clone();
    let settings = guard.settings.get();
    let _ = app.emit("program:state", &prog);
    let _ = app.emit("output:settings", &settings);
    let _ = app.emit("audio:settings", &settings["audio"]);
    serde_json::to_value(report).map_err(|e| e.to_string())
}

pub fn create_output_window(app: &AppHandle) -> Result<(), String> {
    let out_win =
        crate::window_setup::set_up(WebviewWindowBuilder::new(app, "output", WebviewUrl::App("index.html#/output".into())))
            .title("Bridgecast HDMI")
            .inner_size(1920.0, 1080.0)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .focused(false)
            .focusable(false)
            .skip_taskbar(true)
            .visible(false)
            .build()
            .map_err(|e| format!("failed to build output window: {e}"))?;
    park::show_off_screen(&out_win, tauri::LogicalPosition::new(-2400.0, 0.0))?;

    #[cfg(windows)]
    if let Ok(h) = out_win.hwnd() {
        screen::remember(out_win.label(), h.0 as isize);
        capture::win::make_non_activating(h.0 as isize);
        capture::win::make_square(h.0 as isize);
    }
    Ok(())
}

/// Stops what holds a port, a key hook, a web page or a PowerPoint show, before this process
/// ends or hands over to a new one. Returns the updater, which a quit finishes last.
pub(crate) fn stop_services(
    state: &Arc<Mutex<AppState>>,
) -> Option<Arc<updater::UpdateManager>> {
    let (net, clicker, slideshow, powerpoint, updater) =
        state.lock().ok().map_or((None, None, None, None, None), |mut guard| {
            guard.ppt = None;
            if let Some(editor) = &guard.editor {
                editor.dispose();
            }
            if let Some(u) = &guard.updater {
                u.prepare_quit();
            }
            if let Some(w) = &guard.web {
                w.shutdown();
            }
            (
                guard.net.clone(),
                guard.clicker.clone(),
                guard.slideshow.clone(),
                guard.powerpoint.clone(),
                guard.updater.clone(),
            )
        });
    if let Some(pp) = powerpoint {
        // PowerPoint's own volume goes back to what it was before the helper ends.
        let _ = pp.engine.set_sound(None);
        pp.sound.dispose();
        pp.frames.release_all();
    }
    if let Some(slideshow) = slideshow {
        slideshow.shutdown();
    }
    if let Some(clicker) = clicker {
        clicker.shutdown();
    }
    if let Some(net) = net {
        net.shutdown();
    }
    updater
}

/// Ends a start that cannot go on: the reason in a message box, never in a quiet test run.
fn cannot_start(reason: &str, code: i32) -> ! {
    #[cfg(windows)]
    if std::env::var("BRIDGECAST_TAURI_QUIET").as_deref() != Ok("1") {
        startup::error_box(reason);
    }
    std::process::exit(code)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
// Probe only.
fn probe_now() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

/// Probe only: one write per line, so that threads do not cut into each other.
fn probe_log(line: String) {
    use std::io::Write;
    if let Ok(log) = std::env::var("SLIDE_LOG")
        && let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(log)
    {
        let _ = f.write_all(line.as_bytes());
    }
}

/// Probe only (C): the slide files over loopback HTTP, answered by the same handler as slide://.
/// Fixed port and no key: not for a real build.
fn probe_http(root: std::path::PathBuf) {
    use std::io::{Read, Write};
    let Ok(listener) = std::net::TcpListener::bind("127.0.0.1:47613") else {
        return;
    };
    std::thread::spawn(move || {
        for mut s in listener.incoming().flatten() {
            let root = root.clone();
            std::thread::spawn(move || {
                let mut head = Vec::new();
                let mut buf = [0u8; 4096];
                while !head.windows(4).any(|w| w == b"\r\n\r\n") {
                    match s.read(&mut buf) {
                        Ok(0) | Err(_) => return,
                        Ok(n) => head.extend_from_slice(&buf[..n]),
                    }
                }
                let asked = probe_now();
                let head = String::from_utf8_lossy(&head);
                let mut lines = head.lines();
                let mut first = lines.next().unwrap_or("").split(' ');
                let method = first.next().unwrap_or("");
                let target = first.next().unwrap_or("/");
                if method == "OPTIONS" {
                    let _ = s.write_all(b"HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: *\r\nAccess-Control-Allow-Private-Network: true\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    return;
                }
                let mut req = tauri::http::Request::builder().uri(format!("http://127.0.0.1{target}"));
                for line in lines {
                    if let Some((k, v)) = line.split_once(':')
                        && k.eq_ignore_ascii_case("range")
                    {
                        req = req.header("range", v.trim());
                    }
                }
                let Ok(req) = req.body(Vec::new()) else { return };
                let path = req.uri().path().to_string();
                let reply = protocol::handle_slide_request(&root, req);
                let done = probe_now();
                let mut out = format!(
                    "HTTP/1.1 {}\r\nConnection: close\r\nTiming-Allow-Origin: *\r\n",
                    reply.status()
                );
                for (k, v) in reply.headers() {
                    out.push_str(&format!("{k}: {}\r\n", v.to_str().unwrap_or("")));
                }
                if !reply.headers().contains_key("content-length") {
                    out.push_str(&format!("content-length: {}\r\n", reply.body().len()));
                }
                out.push_str("\r\n");
                let _ = s.write_all(out.as_bytes()).and_then(|_| s.write_all(reply.body()));
                let len = reply.body().len();
                probe_log(format!("{path} {len} {asked:.1} {done:.1} {:.1}\n", probe_now()));
            });
        }
    });
}

/// Probe only: how a window built off the main thread gets the folder mapping before its first
/// load. `PROBE_START=blank`: build on about:blank, then navigate (the mapping job is queued during
/// the build, ahead of the navigation). `main`: build on the main thread, where the plugin hook runs
/// inline. Anything else: as before.
pub(crate) fn probe_window(
    app: &tauri::AppHandle,
    page: String,
    build: impl FnOnce(tauri::AppHandle, tauri::WebviewUrl) -> tauri::Result<tauri::WebviewWindow>
    + Send
    + 'static,
) -> tauri::Result<tauri::WebviewWindow> {
    let handle = app.clone();
    match std::env::var("PROBE_START").as_deref() {
        Ok("main") => {
            let (tx, rx) = std::sync::mpsc::channel();
            app.run_on_main_thread(move || {
                let _ = tx.send(build(handle, tauri::WebviewUrl::App(page.into())));
            })?;
            rx.recv().map_err(|_| tauri::Error::FailedToReceiveMessage)?
        }
        Ok("blank") => {
            let blank = "about:blank".parse().expect("about:blank");
            let win = build(handle, tauri::WebviewUrl::External(blank))?;
            let url = format!("{}/{page}", permissions::app_origin());
            win.navigate(url.parse().expect("app page"))?;
            Ok(win)
        }
        _ => build(handle, tauri::WebviewUrl::App(page.into())),
    }
}

/// Probe only (D): WebView2 reads the decks folder itself, in our own windows only. Three host
/// names, one per access kind, so that one run can compare them.
fn probe_map(webview: &tauri::Webview, decks: std::path::PathBuf) {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use windows::core::{HSTRING, Interface};
    let label = webview.label().to_string();
    let ours = label == "main"
        || ["output", "omt-", "popout-", "prepare"].iter().any(|p| label.starts_with(p));
    let left_out = std::env::var("PROBE_UNMAPPED").is_ok_and(|p| label.starts_with(&p));
    if !ours || left_out {
        return;
    }
    let _ = webview.with_webview(move |w| {
        // SAFETY: plain WebView2 COM calls, on the thread that owns the webview.
        let result = unsafe {
            w.controller()
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_3>())
                .and_then(|core| {
                    core.SetVirtualHostNameToFolderMapping(
                        &HSTRING::from("bridgecast-kv.example"),
                        &HSTRING::from(decks.with_file_name("kv").to_string_lossy().as_ref()),
                        COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW,
                    )?;
                    for (host, kind) in [
                        ("bridgecast-slides.example", COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW),
                        ("bc-denycors.example", COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS),
                        ("bc-deny.example", COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY),
                    ] {
                        core.SetVirtualHostNameToFolderMapping(
                            &HSTRING::from(host),
                            &HSTRING::from(decks.to_string_lossy().as_ref()),
                            kind,
                        )?;
                    }
                    Ok(())
                })
        };
        if let Err(e) = result {
            eprintln!("[probe] cannot map the decks folder: {e}");
        }
    });
}

pub fn run() {
    // First: it changes the environment, which no other thread may be reading.
    let resume = crash::take_handoff();
    // The tests' slow PC: a restarted app that needs this long to get going.
    #[cfg(feature = "e2e")]
    if resume.is_some()
        && let Ok(Ok(ms)) = std::env::var("BRIDGECAST_E2E_SLOW_RESTART_MS").map(|v| v.parse())
    {
        std::thread::sleep(std::time::Duration::from_millis(ms));
    }
    let cli = data_safety::parse_cli_args(std::env::args());
    let data_root = data_safety::resolve_data_root(&cli);

    if cli.copy_from_electron {
        let src = match cli
            .electron_dir
            .or_else(data_safety::default_electron_data_dir)
        {
            Some(p) => p,
            None => {
                eprintln!("Could not locate Electron Bridgecast data folder (APPDATA is unset).");
                std::process::exit(1);
            }
        };
        let running = format!(
            "Copying your events from \"{}\". A large library takes a few minutes; leave both apps closed until the next message.",
            src.display()
        );
        #[cfg(windows)]
        let copied = startup::while_running(&running, || {
            data_safety::copy_from_electron(&src, &data_root)
        });
        #[cfg(not(windows))]
        let copied = data_safety::copy_from_electron(&src, &data_root);
        let (text, code) = match copied {
            Ok(report) => (
                format!(
                    "Copied {} files ({} bytes, {} UI storage keys) from \"{}\" into \"{}\".",
                    report.copied_files,
                    report.copied_bytes,
                    report.imported_storage_keys,
                    report.source,
                    report.destination
                ),
                0,
            ),
            Err(err) => (err, 1),
        };
        if code == 0 {
            println!("{text}");
        } else {
            eprintln!("{text}");
        }
        #[cfg(windows)]
        startup::notice(&text, code == 0);
        std::process::exit(code);
    }

    let data_lock = match data_safety::DataDirLock::acquire(&data_root) {
        Ok(lock) => lock,
        Err(err) => {
            eprintln!("{err}");
            // Another start of this app on the same folder: show that one instead.
            #[cfg(windows)]
            if startup::show_running(&data_root) {
                std::process::exit(2);
            }
            cannot_start(&err, 2);
        }
    };
    if let Ok(mut held) = crash::DATA_LOCK.lock() {
        *held = Some(data_lock);
    }

    let media_root_slide = data_root.clone();
    let web_url =
        std::env::var("BRIDGECAST_TAURI_WEB_URL").unwrap_or_else(|_| "about:blank".to_string());
    let preferred_port: u16 = std::env::var("BRIDGECAST_TAURI_CONTROL_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let quiet_operator = std::env::var("BRIDGECAST_TAURI_QUIET").as_deref() == Ok("1");
    park::set_quiet(quiet_operator);

    let initial_state = AppState::new(data_root.clone(), web_url, preferred_port)
        .unwrap_or_else(|err| {
            eprintln!("[library] {err}");
            cannot_start(&format!("{err}\n\nLocation: {}", data_root.display()), 1)
        });
    let mut initial_state = initial_state;
    // The tests' made-up displays, so that a restarted app has them from its first moment.
    #[cfg(feature = "e2e")]
    if let Ok(list) = std::env::var("BRIDGECAST_E2E_DISPLAYS")
        && let Ok(Value::Array(displays)) = serde_json::from_str(&list)
    {
        initial_state.hdmi.fake_displays = Some(hdmi::normalize_fake_displays(displays));
    }
    hdmi::migrate_display_id(&mut initial_state.settings, &screen::monitors());
    let resumed = resume.is_some();
    let pages = resume.as_ref().map(|h| h.pages.clone()).unwrap_or_default();
    if let Some(handoff) = &resume {
        crash::resume(&mut initial_state, handoff);
    }
    let shared_state = Arc::new(Mutex::new(initial_state));
    if let Ok(mut g) = shared_state.lock() {
        g.quiet = quiet_operator;
        g.hdmi.quiet = quiet_operator;
    }
    let state_for_setup = Arc::clone(&shared_state);
    let state_for_exit = Arc::clone(&shared_state);
    window_setup::set_data_root(&data_root);
    let data_root_setup = data_root;

    probe_http(media_root_slide.clone());
    let probe_decks = media_root_slide.join("decks");
    let _ = std::fs::create_dir_all(&probe_decks);
    let _ = std::fs::create_dir_all(probe_decks.with_file_name("kv"));
    // A page reads this to learn that its window has the mapping.
    let _ = std::fs::write(probe_decks.join("mapped"), "1");

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(ManagedState(shared_state))
        .on_window_event(|window, event| {
            // A closed window takes no more sound: a send to its channel would still succeed.
            if matches!(event, tauri::WindowEvent::Destroyed)
                && let Some(fanout) = window.try_state::<Arc<slideshow::sound::PcmFanout>>()
            {
                fanout.remove(window.label());
            }
            // The clicker keys are claimed only while no Bridgecast window has focus.
            let Some(clicker) = window.try_state::<clicker::ClickerHandle>() else {
                return;
            };
            match event {
                tauri::WindowEvent::Focused(on) => {
                    clicker.focus.window(window.label(), *on);
                    clicker.sync();
                }
                tauri::WindowEvent::Destroyed => {
                    clicker.focus.window(window.label(), false);
                    clicker.sync();
                }
                _ => {}
            }
        })
        // Off the main thread: a video or a large PDF read there holds up every window.
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("probe-map")
                .on_webview_ready(move |webview| probe_map(&webview, probe_decks.clone()))
                .build(),
        )
        .register_asynchronous_uri_scheme_protocol("slide", move |ctx, request, responder| {
            // Probe only: when the reply was asked, when the handler was done, when the UI thread
            // had passed it on.
            let asked = probe_now();
            let app = ctx.app_handle().clone();
            let root = media_root_slide.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let path = request.uri().path().to_string();
                let mut reply = protocol::handle_slide_request(&root, request);
                reply
                    .headers_mut()
                    .insert("timing-allow-origin", tauri::http::HeaderValue::from_static("*"));
                let done = probe_now();
                let len = reply.body().len();
                responder.respond(reply);
                // Runs after wry's own posted closure, which copies the body on the UI thread.
                let _ = app.run_on_main_thread(move || {
                    probe_log(format!("{path} {len} {asked:.1} {done:.1} {:.1}\n", probe_now()))
                });
            });
        })
        .invoke_handler(tauri::generate_handler![
            popout_closed,
            events_list,
            events_create,
            events_select,
            events_summaries,
            events_set_archived,
            events_delete,
            decks_list,
            decks_import,
            decks_add_media,
            decks_stage_page,
            decks_add_rendered,
            decks_reorder,
            slides_reorder,
            decks_remove,
            decks_orphans,
            deck_edit,
            deck_edit_done,
            deck_apply_now,
            deck_revert,
            deck_is_edited,
            decks_restore,
            decks_rename,
            decks_set_fit,
            decks_set_audio,
            deck_set_playback,
            sections_add,
            sections_rename,
            sections_remove,
            events_set_canvas,
            canvas_set_default,
            import_set_format,
            header_set_hidden,
            kv_set,
            kv_clear,
            program_get,
            program_dispatch,
            settings_get,
            clicker_status,
            clicker_set,
            clicker_set_keys,
            recovery_notice,
            app_version,
            displays_list,
            hdmi_get_status,
            hdmi_set,
            audio_set,
            audio_patch,
            output_ready,
            omt_audio,
            omt_warning,
            output_settled,
            omt_get_status,
            omt_set,
            ndi_get_status,
            ndi_set,
            network_set_fps,
            network_set_content_only,
            web_source_id,
            web_statuses,
            web_add,
            web_set_url,
            web_reload,
            web_nav,
            web_stop,
            web_input,
            web_set_interact,
            web_home,
            web_frame,
            web_ended,
            web_held,
            web_open_prepare,
            web_prepare_closing,
            web_close_prepare,
            web_sign_out,
            web_outputs,
            web_capture_failed,
            web_capture_warnings,
            web_deck_url,
            web_stream,
            web_nav_states,
            web_set_zoom,
            slideshow_source_id,
            slideshow_stream_url,
            slideshow_note,
            slideshow_audio_route,
            slideshow_audio_subscribe,
            slideshow_status,
            update_status,
            update_check,
            update_download,
            update_install,
            update_skip,
            data_copy_from_electron,
        ])
        .setup(move |app| {
            #[cfg(feature = "e2e")]
            {
                let port = control::spawn_control_server(
                    app.handle().clone(),
                    Arc::clone(&state_for_setup),
                    preferred_port,
                )?;
                if let Ok(mut guard) = state_for_setup.lock() {
                    guard.control_port = port;
                }
                println!("BRIDGECAST_TAURI_CONTROL_PORT={port}");
            }
            #[cfg(not(feature = "e2e"))]
            {
                let _ = preferred_port;
                let _ = &state_for_setup;
            }

            let import_tx =
                import::spawn_import_worker(app.handle().clone(), Arc::clone(&state_for_setup));
            if let Ok(mut guard) = state_for_setup.lock() {
                guard.import_tx = Some(import_tx);
            }

            let debug_dump = std::env::var("PPT_OUTPUT_DUMP").is_ok_and(|v| !v.is_empty());
            let net_handle = net::output::spawn(app.handle(), &state_for_setup, debug_dump);
            if let Ok(mut guard) = state_for_setup.lock() {
                guard.net = Some(net_handle.clone());
            }
            app.manage(net_handle.clone());
            net_handle.start();

            let clicker_handle = clicker::output::spawn(
                app.handle(),
                &state_for_setup,
                debug_dump || std::env::var("BRIDGECAST_TAURI_QUIET").as_deref() == Ok("1"),
            );
            if let Ok(mut guard) = state_for_setup.lock() {
                guard.clicker = Some(clicker_handle.clone());
            }
            app.manage(clicker_handle);

            let (updater_mgr, _) = updater::spawn(app.handle(), &state_for_setup);
            if let Ok(mut guard) = state_for_setup.lock() {
                guard.updater = updater_mgr;
            }

            let spawned = slideshow::output::spawn(app.handle(), &state_for_setup, debug_dump);
            // The windows that take PowerPoint's sound. Its own state: a closing window is
            // dropped from it without the application lock.
            app.manage(
                spawned
                    .as_ref()
                    .and_then(|s| s.powerpoint.as_ref())
                    .map_or_else(Default::default, |p| Arc::clone(p.sound.fanout())),
            );
            if let Some(spawned) = spawned {
                if let Ok(mut guard) = state_for_setup.lock() {
                    guard.slideshow = Some(spawned.handle.clone());
                    guard.engine_fake = spawned.fake;
                    guard.powerpoint = spawned.powerpoint;
                }
                spawned.handle.sync();
            }

            let editor = slideshow::editor_real::spawn(app.handle(), &state_for_setup);
            if let Ok(mut guard) = state_for_setup.lock() {
                guard.editor = Some(editor);
            }

            if let Some(spawned) = web::output::spawn(app.handle(), &state_for_setup, debug_dump)
                && let Ok(mut guard) = state_for_setup.lock()
            {
                spawned.host.reopen_at(pages);
                guard.web = Some(spawned.host);
                guard.web_frames = spawned.frames;
                sync_web(&mut guard);
            }

            // What is on air again decides the sound, the clicker keys and the slide shows.
            if resumed && let Ok(mut guard) = state_for_setup.lock() {
                let program = guard.program.clone();
                emit_state_and_outputs(app.handle(), &mut guard, &program, true, None);
            }

            // A restart after a crash goes back to the console, not to Home.
            let skip_home = resumed || std::env::var("PPT_SKIP_HOME").as_deref() == Ok("1");
            let skip_tour = resumed
                || std::env::var("PPT_SKIP_TOUR").as_deref() == Ok("1")
                || std::env::var("PPT_OUTPUT_DUMP").is_ok_and(|v| !v.is_empty());
            let mut query_parts = Vec::new();
            if skip_home {
                query_parts.push("skipHome=1");
            }
            if skip_tour {
                query_parts.push("skipTour=1");
            }
            if debug_dump {
                query_parts.push("e2e=1");
            }
            let main_url = if query_parts.is_empty() {
                "index.html#/".to_string()
            } else {
                format!("index.html#/?{}", query_parts.join("&"))
            };
            let mut main_builder =
                crate::window_setup::set_up(WebviewWindowBuilder::new(app, "main", WebviewUrl::App(main_url.into())))
                    .title("Bridgecast")
                    .resizable(true)
                    .background_color(operator::BACKGROUND)
                    .focused(!quiet_operator)
                    .focusable(!quiet_operator)
                    .skip_taskbar(quiet_operator)
                    // Shown once it has Electron's size and place, or, in a quiet run, once it
                    // is off every display (`park`).
                    .visible(false)
                    .on_new_window(popout::on_new_window(app.handle().clone(), quiet_operator));
            if let Some(script) = legacy_storage::migration_init_script(&data_root_setup) {
                main_builder = main_builder.initialization_script(&script);
            }
            let main_win = main_builder
                .build()
                .map_err(|e| format!("failed to build main window: {e}"))?;
            #[cfg(windows)]
            file_paths::listen(&main_win);
            #[cfg(windows)]
            permissions::grant_sound_devices(&main_win);
            // For the browser process: its death reaches every webview, this one is always there.
            #[cfg(windows)]
            renderer_watch::watch(&main_win, || {});
            #[cfg(windows)]
            {
                let app = app.handle().clone();
                startup::on_second_start(&data_root_setup, move || {
                    if quiet_operator {
                        return;
                    }
                    if let Some(win) = app.get_webview_window("main") {
                        let _ = win.unminimize();
                        let _ = win.show();
                        let _ = win.set_focus();
                    }
                });
            }
            operator::size_like_electron(&main_win)
                .map_err(|e| format!("failed to size main window: {e}"))?;
            let app_for_popouts = app.handle().clone();
            main_win.on_window_event(move |event| {
                if matches!(event, tauri::WindowEvent::Destroyed) {
                    popout::close_all(&app_for_popouts);
                    web::prepare::close_all(&app_for_popouts);
                    // The output windows refuse to close, so Tauri would never quit by itself.
                    app_for_popouts.exit(0);
                }
            });
            if let Ok(h) = main_win.hwnd() {
                screen::remember(main_win.label(), h.0 as isize);
            }
            if quiet_operator {
                let shift = hdmi::quiet_shift_x(&park::monitor_rects(), 4096);
                park::show_off_screen(&main_win, tauri::PhysicalPosition::new(shift as i32, 0))?;
                #[cfg(windows)]
                if let Ok(h) = main_win.hwnd() {
                    capture::win::make_non_activating(h.0 as isize);
                }
            } else {
                main_win
                    .show()
                    .map_err(|e| format!("failed to show main window: {e}"))?;
            }
            watch_displays(app.handle().clone(), Arc::clone(&state_for_setup));

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build the Bridgecast Tauri app");

    app.run(move |_handle, event| {
        if let tauri::RunEvent::Exit = event {
            let updater = stop_services(&state_for_exit);
            crash::release_data_lock();
            // Last: on Windows the installer ends the process, so every cleanup above is done.
            if let Some(u) = updater {
                u.finish_quit();
            }
        }
    });
}
