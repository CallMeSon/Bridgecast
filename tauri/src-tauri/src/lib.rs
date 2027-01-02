//! Tauri 2 Rust core of Bridgecast (migration in progress; the Electron app stays the product).

mod capture;
mod clicker;
mod close_guard;
#[cfg(feature = "e2e")]
mod control;
mod crash;
pub mod data_safety;
#[cfg(windows)]
mod file_paths;
mod hdmi;
mod helper;
mod import;
#[cfg(windows)]
mod keep_awake;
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
pub(crate) mod press_trace;
mod protocol;
#[cfg(windows)]
mod renderer_watch;
mod settings;
#[cfg(windows)]
mod slide_folder;
mod slideshow;
#[cfg(windows)]
mod startup;
mod state;
mod updater;
mod web;
mod window_setup;
mod zoom;

use crate::import::{ImportJob, is_media_path};
use crate::library::{decode_bytes, now_ms};
use crate::net::NetSettings;
use crate::net::controller::WinEvent;
use crate::slideshow::frames::FrameHub;
use crate::state::AppState;

/// Internal re-exports for `examples/perf_check.rs` (spike benchmark of real core modules).
#[doc(hidden)]
pub mod perf_exports {
    pub use crate::library::{
        JOURNAL_FILE, Library, default_thumb_threads, stage_rendered_deck, write_thumbnail,
        write_thumbnails_bounded,
    };
    pub use crate::net::clock::{Frame, FrameClock};
    pub use crate::state::{DeltaApply, apply_program_wire, diff_program_state};
    use serde_json::Value;
    use std::path::PathBuf;

    pub struct BenchAppState(crate::state::AppState);

    impl BenchAppState {
        pub fn new(data_root: PathBuf, web_url: String) -> Result<Self, String> {
            Ok(Self(crate::state::AppState::new(data_root, web_url)?))
        }

        pub fn program(&self) -> &Value {
            &self.0.program
        }

        pub fn dispatch(&mut self, action: Value) -> Result<(Value, bool, Option<String>), String> {
            self.0.dispatch(action)
        }
    }
}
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

/// The console page on the close question: `shown` says it is on screen, `close` closes the console.
#[tauri::command]
fn close_answer(window: tauri::WebviewWindow, answer: String) {
    if window.label() != "main" {
        return;
    }
    let guard = window.state::<close_guard::CloseGuard>();
    match answer.as_str() {
        "shown" => guard.shown(),
        "close" => {
            guard.confirm();
            let _ = window.close();
        }
        _ => {}
    }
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

/// Takes or drops the hold on the displays, after an output changed.
#[cfg(windows)]
fn sync_keep_awake(st: &mut AppState) {
    let sends = |id| st.net.as_ref().map(|net| net.status(id).state.as_str());
    let outputs = json!({
        "hdmi": st.hdmi.status["state"],
        "omt": sends(net::NetId::Omt),
        "ndi": sends(net::NetId::Ndi),
    });
    st.keep_awake
        .set(keep_awake::outputs_on(&outputs), keep_awake::power_request);
}

/// Broadcasts `web:outputs` when active outputs change and drops capture warnings of outputs that
/// are no longer active (`outputsMaybeChanged` in `src/main/index.ts`).
pub fn outputs_maybe_changed(app: &AppHandle, state: &Arc<Mutex<AppState>>) {
    let (emit_outputs, emit_warnings) = {
        let Ok(mut st) = state.lock() else { return };
        #[cfg(windows)]
        sync_keep_awake(&mut st);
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
            window_setup::destroy_when_built(dead);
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
    if let Err(why) = hdmi::execute_window_op(app, outcome.op) {
        eprintln!("[hdmi] the output window could not be made: {why}");
        if let Ok(mut st) = state.lock() {
            st.hdmi.failed_creates += 1;
            st.hdmi.active_label = None;
        }
        // The next plan makes another window, or says that there is none.
        std::thread::spawn(|| {
            std::thread::sleep(Duration::from_secs(1));
            RECONCILE_WANTED.store(true, Ordering::SeqCst);
        });
    }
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
                .map(|st| st.hdmi.displays_for_renderer());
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
    let accounts = st.settings.get()["webAccounts"].clone();
    let mut decks = st.active_decks();
    for d in &mut decks {
        if d.get("source").and_then(Value::as_str) == Some("web")
            && let Some(obj) = d.get_mut("web").and_then(Value::as_object_mut)
        {
            let resolved =
                web::accounts::resolve_profile(obj.get("profile").and_then(Value::as_str), &accounts);
            obj.insert("profile".into(), Value::String(resolved));
        }
    }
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
    let muted = slideshow::sound::web_page_muted(&st.program, &st.settings.get()["audio"]);
    web.apply_sound(live.as_deref(), muted);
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
    let wire = st.build_program_broadcast();
    let _ = app.emit("program:state", &wire);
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
            if let Ok(resolved) = st.hdmi.validate_and_resolve(&input)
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
async fn decks_remove(
    app: AppHandle,
    st: State<'_, ManagedState>,
    event_id: String,
    deck_id: String,
) -> Result<(), String> {
    let folder = {
        let mut guard = lock_state(&st)?;
        let folder = guard.lib.remove_deck(&event_id, &deck_id)?;
        if let Some(editor) = &guard.editor {
            editor.forget(&deck_id);
        }
        let (prog, changed, new_owner) = guard.refresh();
        emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
        folder
    };
    tauri::async_runtime::spawn_blocking(move || library::delete_deck_folder(&folder))
        .await
        .map_err(|e| e.to_string())?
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
fn ppt_player_set(st: State<'_, ManagedState>, player: Value) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    guard.settings.save_ppt_player(player)
}

/// "Restart now", for a setting that is read at start. On air too: the page's question warned.
/// `request_restart` runs the ordinary quit (`RunEvent::Exit`) and only then starts the new
/// process. A ready update installs in that quit (never on air); its installer then starts the app.
#[tauri::command]
fn app_restart(app: AppHandle) {
    app.request_restart();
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
    let trace_type = action
        .get("type")
        .and_then(Value::as_str)
        .filter(|t| matches!(*t, "next" | "prev"))
        .map(ToString::to_string);
    if let Some(t) = &trace_type {
        press_trace::mark("dispatch_enter", t);
    }
    let prog = {
        let mut guard = lock_state(&st)?;
        let (prog, changed, new_owner) = guard.dispatch(action)?;
        if let Some(t) = &trace_type {
            press_trace::mark("after_reduce", t);
        }
        emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
        prog
    };
    if let Some(t) = &trace_type {
        press_trace::mark("dispatch_done", t);
    }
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
fn displays_list(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = lock_state(&st)?;
    Ok(Value::Array(guard.hdmi.displays_for_renderer()))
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
        let resolved = guard.hdmi.validate_and_resolve(&hdmi)?;
        let saved = guard.settings.save_hdmi(resolved)?;
        let enabled = saved["hdmi"]["enabled"].as_bool().unwrap_or(false);
        guard.hdmi.settings = saved["hdmi"].clone();
        guard.hdmi.failed_creates = 0;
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
    sync_web_sound(&mut guard);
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
    sync_web_sound(&mut guard);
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
    profile: Option<String>,
) -> Result<Value, String> {
    let url = clean_web_url(&url)?;
    let given = name.unwrap_or_default();
    let given = given.trim();
    let mut guard = lock_state(&st)?;
    let settings = guard.settings.get();
    let accounts = &settings["webAccounts"];
    let chosen_profile = match profile.as_deref().filter(|p| !p.is_empty()) {
        Some(p) => {
            if !accounts
                .as_array()
                .is_some_and(|arr| arr.iter().any(|a| a["id"].as_str() == Some(p)))
            {
                return Err("This account no longer exists. Choose another account.".into());
            }
            p.to_string()
        }
        None => settings["webAccount"]
            .as_str()
            .unwrap_or(settings::DEFAULT_WEB_ACCOUNT_ID)
            .to_string(),
    };
    let width = guard.program["canvas"]["width"].as_i64().unwrap_or(1920);
    let height = guard.program["canvas"]["height"].as_i64().unwrap_or(1080);
    let png = black_png(width, height)?;
    let name = if given.is_empty() {
        web_rs::port::web_domain(url.clone())?
    } else {
        web_host_rules_rs::port::web_deck_name(given.to_string(), url.clone())?
    };
    let deck = guard.lib.add_web_deck(
        &event_id,
        &name,
        &url,
        width,
        height,
        &png,
        Some(&chosen_profile),
    )?;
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
    profile: Option<String>,
) -> Result<Value, String> {
    let url = clean_web_url(&url)?;
    let (deck, host, switched_profile) = {
        let mut guard = lock_state(&st)?;
        let existing = guard.lib.get_deck(&deck_id)?;
        let accounts = guard.settings.get()["webAccounts"].clone();
        let old_profile =
            web::accounts::resolve_profile(existing["web"]["profile"].as_str(), &accounts);
        let next_profile = match profile.as_deref().filter(|p| !p.is_empty()) {
            Some(p) => {
                // "default" with no account of that id: the page stays without an account.
                if p != settings::DEFAULT_WEB_ACCOUNT_ID
                    && !accounts
                        .as_array()
                        .is_some_and(|arr| arr.iter().any(|a| a["id"].as_str() == Some(p)))
                {
                    return Err("This account no longer exists. Choose another account.".into());
                }
                Some(p.to_string())
            }
            None => None,
        };
        let switching = next_profile
            .as_deref()
            .filter(|p| *p != old_profile)
            .map(ToString::to_string);
        if switching.is_some()
            && guard.program["shown"]["web"]["deckId"].as_str() == Some(deck_id.as_str())
        {
            return Err(web::CHANGE_ACCOUNT_LIVE.into());
        }
        let deck = guard
            .lib
            .set_web_url(&deck_id, &url, next_profile.as_deref())?;
        (deck, guard.web.clone(), switching)
    };
    if let Some(host) = host {
        if let Some(new_profile) = switched_profile {
            tauri::async_runtime::spawn_blocking(move || {
                host.reopen_deck_profile(&deck_id, &url, &new_profile)
            })
            .await
            .map_err(|e| e.to_string())??;
        } else {
            // No page open (a deck of another event): it loads the new address when its event opens.
            let _ =
                tauri::async_runtime::spawn_blocking(move || host.navigate(&deck_id, &url)).await;
        }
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

/// Resolves the account id of the web deck currently on air, if any.
fn live_web_profile(guard: &mut AppState) -> Option<String> {
    let live_id = guard.program["shown"]["web"]["deckId"].as_str()?.to_string();
    let accounts = guard.settings.get()["webAccounts"].clone();
    let stored = guard
        .lib
        .get_deck(&live_id)
        .ok()
        .and_then(|d| d["web"]["profile"].as_str().map(ToString::to_string));
    Some(web::accounts::resolve_profile(stored.as_deref(), &accounts))
}

#[tauri::command]
fn web_account_set(st: State<'_, ManagedState>, account_id: String) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let accounts = guard.settings.get()["webAccounts"].clone();
    let exists = accounts
        .as_array()
        .is_some_and(|arr| arr.iter().any(|a| a["id"].as_str() == Some(account_id.as_str())));
    if !exists {
        return Err("This account no longer exists.".into());
    }
    guard.settings.save_web_account(&account_id)
}

#[tauri::command]
fn web_account_rename(
    st: State<'_, ManagedState>,
    account_id: String,
    name: String,
) -> Result<Value, String> {
    let mut guard = lock_state(&st)?;
    let mut list = web::accounts::list_of(&guard.settings.get());
    let Some(idx) = list
        .iter()
        .position(|a| a["id"].as_str() == Some(account_id.as_str()))
    else {
        return Err("This account no longer exists.".into());
    };
    let clean = web::accounts::validate_account_name(&name, &list, Some(&account_id))?;
    list[idx]["name"] = Value::String(clean);
    guard.settings.save_web_accounts(Value::Array(list), None)
}

/// Opens the login window of an account, or with no id of a new one, which is saved only when its
/// login finishes.
#[tauri::command]
async fn web_account_open_login(
    st: State<'_, ManagedState>,
    account_id: Option<String>,
) -> Result<String, String> {
    let (host, profile, name, url, finished_host, hdmi_display_id, quiet) = {
        let mut guard = lock_state(&st)?;
        let settings = guard.settings.get();
        let list = web::accounts::list_of(&settings);
        let host = guard.web.clone().ok_or_else(|| {
            "The web page helper is not available on this computer.".to_string()
        })?;
        let (profile, name, logged_in) = match account_id {
            Some(id) => {
                let account = list
                    .iter()
                    .find(|a| a["id"].as_str() == Some(id.as_str()))
                    .ok_or_else(|| "This account no longer exists.".to_string())?;
                let name = account["name"].as_str().unwrap_or_default().to_string();
                let logged_in = account["loggedIn"] == Value::Bool(true);
                (id, name, logged_in)
            }
            None => {
                web::accounts::check_account_limit(&list)?;
                let id = guard.web_login.new_id(&list);
                // Until the login finishes, the next start deletes the folder ("default" never).
                web::accounts::record_pending_delete(&guard.data_root, &id);
                (id, web::accounts::first_free_name(&list), false)
            }
        };
        let url = web::accounts::DEFAULT_LOGIN_URL.to_string();
        let finished_host = web::accounts::FINISHED_HOST.to_string();
        #[cfg(feature = "e2e")]
        let (url, finished_host) = match guard.e2e_login_url.clone() {
            Some(url) => (url, "127.0.0.1".to_string()),
            None => (url, finished_host),
        };
        guard.web_login.start(&profile);
        let hdmi_id = settings["hdmi"]["displayId"].as_i64();
        let finished_host = (!logged_in).then_some(finished_host);
        (host, profile, name, url, finished_host, hdmi_id, guard.quiet)
    };
    let bounds = web::accounts::login_window_bounds(hdmi_display_id, quiet);
    let opts = web::engine::LoginOptions {
        profile,
        name,
        url,
        finished_host,
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
    };
    let (engine, profile) = (host.clone(), opts.profile.clone());
    let opened = tauri::async_runtime::spawn_blocking(move || engine.open_login(&opts))
        .await
        .map_err(|e| e.to_string())?;
    let mut guard = lock_state(&st)?;
    if opened.is_err() {
        guard.web_login.open = false;
    } else if !guard.web_login.open {
        // The console gave up while the window was opening.
        host.close_login(&profile);
    }
    opened
}

/// Whether a web page of any event opens with this account.
#[tauri::command]
fn web_account_used(st: State<'_, ManagedState>, account_id: String) -> Result<bool, String> {
    let mut guard = lock_state(&st)?;
    let accounts = guard.settings.get()["webAccounts"].clone();
    Ok(guard
        .lib
        .web_profiles()
        .iter()
        .any(|p| web::accounts::resolve_profile(p.as_deref(), &accounts) == account_id))
}

/// The console gave up on the login: its window goes too.
#[tauri::command]
fn web_account_close_login(st: State<'_, ManagedState>) -> Result<(), String> {
    let (host, profile) = {
        let mut guard = lock_state(&st)?;
        if !guard.web_login.open {
            return Ok(());
        }
        guard.web_login.open = false;
        (guard.web.clone(), guard.web_login.profile.clone())
    };
    if let Some(host) = host {
        host.close_login(&profile);
    }
    Ok(())
}

#[tauri::command]
async fn web_account_sign_out(
    st: State<'_, ManagedState>,
    account_id: String,
) -> Result<(), String> {
    let (host, data_root) = {
        let mut guard = lock_state(&st)?;
        let accounts = guard.settings.get()["webAccounts"].clone();
        let exists = accounts
            .as_array()
            .is_some_and(|arr| arr.iter().any(|a| a["id"].as_str() == Some(account_id.as_str())));
        if !exists {
            return Err("This account no longer exists.".into());
        }
        if live_web_profile(&mut guard).as_deref() == Some(account_id.as_str()) {
            return Err(web::LOG_OUT_ACCOUNT_LIVE.into());
        }
        (guard.web.clone(), guard.data_root.clone())
    };
    clear_logins(host, data_root, account_id.clone()).await?;
    let mut guard = lock_state(&st)?;
    let mut list = web::accounts::list_of(&guard.settings.get());
    if let Some(account) = list
        .iter_mut()
        .find(|a| a["id"].as_str() == Some(account_id.as_str()))
    {
        account["loggedIn"] = Value::Bool(false);
    }
    guard
        .settings
        .save_web_accounts(Value::Array(list), None)
        .map(|_| ())
}

/// Clears the logins of one profile, through the helper when there is one.
async fn clear_logins(
    host: Option<Arc<web::WebHost>>,
    data_root: std::path::PathBuf,
    profile: String,
) -> Result<(), String> {
    if let Some(host) = host {
        tauri::async_runtime::spawn_blocking(move || host.sign_out_profile(&profile))
            .await
            .map_err(|e| e.to_string())?
    } else if let Some(dir) = web::accounts::profile_dir(&data_root, &profile)
        && dir.exists()
    {
        std::fs::remove_dir_all(&dir)
            .map_err(|e| format!("Could not log out of this account. ({e})"))
    } else {
        Ok(())
    }
}

#[tauri::command]
async fn web_account_remove(
    app: AppHandle,
    st: State<'_, ManagedState>,
    account_id: String,
) -> Result<Value, String> {
    let is_default = account_id == settings::DEFAULT_WEB_ACCOUNT_ID;
    let (host, data_root) = {
        let mut guard = lock_state(&st)?;
        let accounts = guard.settings.get()["webAccounts"].clone();
        let exists = accounts
            .as_array()
            .is_some_and(|arr| arr.iter().any(|a| a["id"].as_str() == Some(account_id.as_str())));
        if !exists {
            return Err("This account no longer exists.".into());
        }
        if live_web_profile(&mut guard).as_deref() == Some(account_id.as_str()) {
            return Err(web::REMOVE_ACCOUNT_LIVE.into());
        }
        (guard.web.clone(), guard.data_root.clone())
    };
    // Clear logins and close any login window for this account first so nothing lingers even if
    // Windows holds the profile folder until the next start. The "default" folder stays, so there
    // a failure stops the removal.
    let cleared = clear_logins(host.clone(), data_root.clone(), account_id.clone()).await;
    if is_default {
        cleared?;
    }
    let saved = {
        let mut guard = lock_state(&st)?;
        if live_web_profile(&mut guard).as_deref() == Some(account_id.as_str()) {
            return Err(web::REMOVE_ACCOUNT_LIVE.into());
        }
        guard.lib.migrate_web_profile(&account_id)?;
        let mut list = web::accounts::list_of(&guard.settings.get());
        let next = web::accounts::account_after_removal(&list, &account_id);
        list.retain(|a| a["id"].as_str() != Some(account_id.as_str()));
        let active_was_removed = guard.settings.get()["webAccount"].as_str() == Some(&account_id);
        let next_active = next.as_deref().filter(|_| active_was_removed);
        let saved = guard
            .settings
            .save_web_accounts(Value::Array(list), next_active)?;
        guard.web_login = Default::default();
        let (prog, changed, new_owner) = guard.refresh();
        emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
        saved
    };
    if let Some(h) = host
        && !is_default
    {
        let id = account_id.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || h.migrate_profile_to_default(&id))
            .await;
    }
    tauri::async_runtime::spawn_blocking(move || {
        if !web::accounts::try_delete_profile_dir(&data_root, &account_id) {
            web::accounts::record_pending_delete(&data_root, &account_id);
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(saved)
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

/// A layer of the calling window shows this deck's live picture from now on: its pictures come as
/// `slideshow/frames.rs` describes. Without a page helper (the in-memory one under test) it answers
/// with the page's address instead, for a frame.
#[tauri::command]
async fn stream_open(
    window: tauri::WebviewWindow,
    frames: State<'_, Arc<FrameHub>>,
    st: State<'_, ManagedState>,
    source: String,
    deck_id: String,
    stream: String,
) -> Result<Option<String>, String> {
    if window_role(window.label()) == "other" {
        return Err("This window shows no live picture.".into());
    }
    let is_web = source == "tab";
    let (made_by_test, web, show, slideshow) = {
        let mut guard = lock_state(&st)?;
        #[cfg(feature = "e2e")]
        let made_by_test = guard.fake_streams.contains(&deck_id);
        #[cfg(not(feature = "e2e"))]
        let made_by_test = false;
        let web = guard.web.clone().filter(|w| w.real());
        if is_web && web.is_none() && !made_by_test {
            let page_url = guard
                .lib
                .get_deck(&deck_id)
                .ok()
                .and_then(|d| d["web"]["url"].as_str().map(ToString::to_string))
                .unwrap_or_else(|| guard.web_url.clone());
            return Ok(Some(page_url));
        }
        let show = guard.slideshow.clone();
        // Only the real PowerPoint has a window to capture.
        (made_by_test, web, show.clone(), show.filter(|_| guard.powerpoint.is_some()))
    };
    let frames = Arc::clone(&frames);
    tauri::async_runtime::spawn_blocking(move || {
        let end = Instant::now() + Duration::from_secs(2);
        while show.as_ref().is_some_and(|s| s.moving(&deck_id)) && Instant::now() < end {
            std::thread::sleep(Duration::from_millis(10));
        }
        frames.open(&deck_id, window.label(), &stream)?;
        if !made_by_test && (is_web || !frames.has_pictures(&deck_id)) {
            // A page may still be opening when the first window asks.
            let end = Instant::now() + Duration::from_secs(if is_web { 3 } else { 0 });
            let hwnd = loop {
                let id = if is_web {
                    web.as_ref().and_then(|w| w.window_id(&deck_id))
                } else {
                    slideshow.as_ref().and_then(|s| s.capture_window_id(&deck_id))
                };
                if let Some(hwnd) = id.and_then(|id| id.parse().ok()) {
                    break hwnd;
                }
                if Instant::now() >= end {
                    return Err("There is no window to capture yet.".to_string());
                }
                std::thread::sleep(Duration::from_millis(50));
            };
            frames.ensure(&deck_id, hwnd);
        }
        if frames.wait_frame(&deck_id, Duration::from_secs(3)) {
            Ok(None)
        } else {
            Err("The window cannot be captured yet.".to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The layer is gone, or shows something else.
#[tauri::command]
fn stream_close(window: tauri::WebviewWindow, frames: State<'_, Arc<FrameHub>>, stream: String) {
    frames.close(window.label(), &stream);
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
    let (decks, slideshow, engine) = {
        let mut guard = lock_state(&st)?;
        let decks = guard.active_decks();
        (decks, guard.slideshow.clone(), guard.engine_name)
    };
    Ok(match slideshow {
        Some(s) => s.status(&decks, None, engine),
        None => slideshow::output::default_status(),
    })
}

/// Stops what holds a port, a key hook, a web page or a PowerPoint show, before this process
/// ends or hands over to a new one. Returns the updater, which a quit finishes last.
pub(crate) fn stop_services(
    state: &Arc<Mutex<AppState>>,
) -> Option<Arc<updater::UpdateManager>> {
    let (net, clicker, slideshow, powerpoint, updater) =
        state.lock().ok().map_or((None, None, None, None, None), |guard| {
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
    let quiet_operator = std::env::var("BRIDGECAST_TAURI_QUIET").as_deref() == Ok("1");
    park::set_quiet(quiet_operator);

    let initial_state = AppState::new(data_root.clone(), web_url)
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
        initial_state.hdmi.fake_displays = Some(displays);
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

    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder.plugin(slide_folder::plugin(media_root_slide.join("decks")));
    let app = builder
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(ManagedState(shared_state))
        .manage(close_guard::CloseGuard::default())
        .on_window_event(|window, event| {
            // A closed window takes no more sound: a send to its channel would still succeed.
            if matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(fanout) = window.try_state::<Arc<slideshow::sound::PcmFanout>>() {
                    fanout.remove(window.label());
                }
                if let Some(frames) = window.try_state::<Arc<FrameHub>>() {
                    frames.window_gone(window.label());
                }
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
        .on_page_load(|webview, page| {
            if matches!(page.event(), tauri::webview::PageLoadEvent::Started)
                && let Some(frames) = webview.try_state::<Arc<FrameHub>>()
            {
                frames.window_gone(webview.label());
            }
        })
        // Off the main thread: a video or a large PDF read there holds up every window.
        .register_asynchronous_uri_scheme_protocol("slide", move |_ctx, request, responder| {
            let root = media_root_slide.clone();
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(protocol::handle_slide_request(&root, request));
            });
        })
        .invoke_handler(tauri::generate_handler![
            popout_closed,
            close_answer,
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
            ppt_player_set,
            app_restart,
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
            zoom::ui_zoom,
            web_set_interact,
            web_home,
            web_frame,
            web_held,
            web_open_prepare,
            web_prepare_closing,
            web_close_prepare,
            web_sign_out,
            web_account_set,
            web_account_rename,
            web_account_open_login,
            web_account_close_login,
            web_account_used,
            web_account_sign_out,
            web_account_remove,
            web_outputs,
            web_capture_failed,
            web_capture_warnings,
            stream_open,
            stream_close,
            web_nav_states,
            web_set_zoom,
            slideshow_note,
            slideshow_audio_route,
            slideshow_audio_subscribe,
            slideshow_status,
            update_status,
            update_check,
            update_download,
            update_install,
            update_skip,
        ])
        .setup(move |app| {
            library::watch_staging();
            if let Ok(mut guard) = state_for_setup.lock() {
                let handle = app.handle().clone();
                guard.settings.on_saved = Some(Box::new(move |settings| {
                    let _ = handle.emit("output:settings", settings);
                }));
            }
            #[cfg(feature = "e2e")]
            {
                let preferred_port: u16 = std::env::var("BRIDGECAST_TAURI_CONTROL_PORT")
                    .ok()
                    .and_then(|s| s.parse().ok())
                    .unwrap_or(0);
                let port = control::spawn_control_server(
                    app.handle().clone(),
                    Arc::clone(&state_for_setup),
                    preferred_port,
                )?;
                println!("BRIDGECAST_TAURI_CONTROL_PORT={port}");
            }

            #[cfg(windows)]
            {
                let windows = slideshow::shared_memory::AppWindows(app.handle().clone());
                let frames = FrameHub::new(Box::new(windows));
                frames.start_idle_reaper();
                app.manage(frames);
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
                    guard.engine_name = spawned.engine_name;
                }
                spawned.handle.sync();
            }

            let editor = slideshow::editor_real::spawn(app.handle(), &state_for_setup);
            if let Ok(mut guard) = state_for_setup.lock() {
                guard.editor = Some(editor);
            }

            // Delete any profile folder Windows still held after Remove, before web-bridge starts.
            web::accounts::cleanup_pending_deletes(&data_root_setup);

            if let Some(spawned) = web::output::spawn(app.handle(), &state_for_setup, debug_dump)
                && let Ok(mut guard) = state_for_setup.lock()
            {
                spawned.host.reopen_at(pages);
                // The real helper's pages play on this PC by themselves: no window adds a copy.
                guard.set_web_page_sounds(spawned.host.real());
                guard.web = Some(spawned.host);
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
            popout::close_through_page(&main_win);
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
