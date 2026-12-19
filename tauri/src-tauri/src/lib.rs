//! Tauri 2 Rust core of Bridgecast (migration in progress; the Electron app stays the product).
//! Most commands are still the prototype's stubs over a fixed demo event; phase 1 ports the real
//! units one by one (see `docs/migration/test-matrix.md`).

mod capture;
#[cfg(feature = "e2e")]
mod control;
mod omt;
mod ppt;
mod protocol;
mod state;

use crate::omt::{OmtSender, find_omt_dir};
use crate::state::{AppState, EVENT_ID};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State, WebviewUrl, WebviewWindowBuilder};

struct ManagedState(Arc<Mutex<AppState>>);

#[tauri::command]
fn events_list(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
    Ok(json!([guard.event]))
}

#[tauri::command]
fn events_create(st: State<'_, ManagedState>, _name: String) -> Result<Value, String> {
    let guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
    Ok(guard.event.clone())
}

#[tauri::command]
fn events_select(st: State<'_, ManagedState>, _event_id: String) -> Result<Value, String> {
    let guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
    Ok(guard.program.clone())
}

#[tauri::command]
fn events_summaries(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
    Ok(guard.event_summary())
}

#[tauri::command]
fn decks_list(st: State<'_, ManagedState>, _event_id: String) -> Result<Value, String> {
    let guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
    Ok(Value::Array(guard.decks.clone()))
}

#[tauri::command]
fn program_get(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
    Ok(guard.session_payload())
}

#[tauri::command]
fn program_dispatch(
    app: AppHandle,
    st: State<'_, ManagedState>,
    action: Value,
) -> Result<Value, String> {
    let next = {
        let mut guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
        guard.dispatch(action)?
    };
    let _ = app.emit("program:state", &next);
    Ok(next)
}

#[tauri::command]
fn settings_get(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
    Ok(guard.settings.clone())
}

#[tauri::command]
fn app_version() -> String {
    concat!(env!("CARGO_PKG_VERSION"), "-tauri").to_string()
}

#[tauri::command]
fn displays_list() -> Value {
    json!([
        {
            "id": "primary",
            "label": "Primary Display",
            "width": 1920,
            "height": 1080,
            "x": 0,
            "y": 0,
            "primary": true
        },
        {
            "id": "proto-offscreen",
            "label": "Prototype Output (Off-screen 1920x1080)",
            "width": 1920,
            "height": 1080,
            "x": -2400,
            "y": 0,
            "primary": false
        }
    ])
}

#[tauri::command]
fn hdmi_get_status(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
    Ok(json!({
        "state": if guard.hdmi_showing { "showing" } else { "off" },
        "displayId": "proto-offscreen"
    }))
}

#[tauri::command]
fn hdmi_set(app: AppHandle, st: State<'_, ManagedState>, hdmi: Value) -> Result<Value, String> {
    let enabled = hdmi
        .get("enabled")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let status = {
        let mut guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
        guard.hdmi_showing = enabled;
        json!({ "state": if enabled { "showing" } else { "off" }, "displayId": "proto-offscreen" })
    };
    let _ = app.emit("hdmi:status", &status);
    Ok(status)
}

#[tauri::command]
fn audio_set(app: AppHandle, st: State<'_, ManagedState>, audio: Value) -> Result<Value, String> {
    {
        let mut guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
        if let Some(obj) = guard.settings.as_object_mut() {
            obj.insert("audio".into(), audio.clone());
        }
    }
    let _ = app.emit("audio:settings", &audio);
    Ok(audio)
}

#[tauri::command]
fn audio_patch(app: AppHandle, st: State<'_, ManagedState>, patch: Value) -> Result<Value, String> {
    let updated = {
        let mut guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
        if let Some(a) = guard
            .settings
            .get_mut("audio")
            .and_then(Value::as_object_mut)
            && let Some(p) = patch.as_object()
        {
            for (k, v) in p {
                a.insert(k.clone(), v.clone());
            }
        }
        guard.settings.get("audio").cloned().unwrap_or(json!({}))
    };
    let _ = app.emit("audio:settings", &updated);
    Ok(updated)
}

#[tauri::command]
fn output_ready(st: State<'_, ManagedState>) -> Result<(), String> {
    let mut guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
    guard.output_ready = true;
    Ok(())
}

#[tauri::command]
fn output_settled(_deck_id: String) {}

#[tauri::command]
fn omt_get_status(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
    Ok(guard.omt_status.clone())
}

#[tauri::command]
fn omt_set(app: AppHandle, st: State<'_, ManagedState>, omt: Value) -> Result<Value, String> {
    let enabled = omt
        .get("enabled")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let name = omt
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Bridgecast-Proto")
        .to_string();
    let status = if enabled {
        match find_omt_dir().and_then(|dir| OmtSender::open(&name, &dir).ok()) {
            Some(sender) => {
                let s = json!({
                    "state": "running",
                    "connections": sender.connections(),
                    "address": sender.address()
                });
                let mut guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
                guard.omt = Some(sender);
                guard.omt_status = s.clone();
                s
            }
            None => {
                let s = json!({
                    "state": "error",
                    "connections": 0,
                    "address": null,
                    "message": "libomt.dll / libvmx.dll not found"
                });
                let mut guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
                guard.omt = None;
                guard.omt_status = s.clone();
                s
            }
        }
    } else {
        let s = json!({ "state": "off", "connections": 0, "address": null });
        let mut guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
        guard.omt = None;
        guard.omt_status = s.clone();
        s
    };
    let _ = app.emit("omt:status", &status);
    Ok(status)
}

#[tauri::command]
fn web_source_id(deck_id: String) -> Value {
    json!({ "kind": "tab", "id": deck_id })
}

#[tauri::command]
fn web_statuses(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
    let statuses: Vec<Value> = guard
        .decks
        .iter()
        .filter(|d| d.get("source").and_then(Value::as_str) == Some("web"))
        .map(|d| {
            json!({
                "deckId": d.get("id"),
                "state": "ready",
                "generation": 1
            })
        })
        .collect();
    Ok(Value::Array(statuses))
}

#[tauri::command]
fn web_deck_url(st: State<'_, ManagedState>, deck_id: String) -> Result<String, String> {
    let guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
    if let Some(d) = guard.deck_by_id(&deck_id)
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
fn slideshow_source_id(st: State<'_, ManagedState>, _deck_id: String) -> Result<String, String> {
    let guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
    Ok(guard
        .ppt
        .as_ref()
        .and_then(|p| p.session.as_ref())
        .and_then(|s| s.capture_id.clone().or_else(|| Some(s.window_id.clone())))
        .unwrap_or_default())
}

#[tauri::command]
fn slideshow_stream_url(st: State<'_, ManagedState>, _deck_id: String) -> Result<String, String> {
    let guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
    Ok(format!("http://127.0.0.1:{}/ppt-stream", guard.control_port))
}

#[tauri::command]
fn slideshow_status(st: State<'_, ManagedState>) -> Result<Value, String> {
    let guard = st.0.lock().map_err(|_| "state lock poisoned".to_string())?;
    Ok(guard.ppt_status.clone())
}

fn default_media_root() -> PathBuf {
    if let Ok(env_dir) = std::env::var("BRIDGECAST_TAURI_DATA") {
        return PathBuf::from(env_dir);
    }
    std::env::temp_dir().join("bridgecast-tauri-data")
}

pub fn create_output_window(app: &AppHandle) -> Result<(), String> {
    let out_win = WebviewWindowBuilder::new(
        app,
        "output",
        WebviewUrl::App("index.html#/output".into()),
    )
    .title("Bridgecast Output (Off-screen)")
    .inner_size(1920.0, 1080.0)
    .position(-2400.0, 0.0)
    .decorations(false)
    .resizable(false)
    .focused(false)
    .skip_taskbar(true)
    .visible(true)
    .build()
    .map_err(|e| format!("failed to build output window: {e}"))?;

    #[cfg(windows)]
    if let Ok(h) = out_win.hwnd() {
        capture::win::make_non_activating(h.0 as isize);
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let media_root = default_media_root();
    let media_root_slide = media_root.clone();
    let web_url =
        std::env::var("BRIDGECAST_TAURI_WEB_URL").unwrap_or_else(|_| "about:blank".to_string());
    let preferred_port: u16 = std::env::var("BRIDGECAST_TAURI_CONTROL_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let quiet_operator = std::env::var("BRIDGECAST_TAURI_QUIET").as_deref() == Ok("1");
    let lazy_output = std::env::var("BRIDGECAST_TAURI_LAZY_OUTPUT").as_deref() == Ok("1");

    let shared_state = Arc::new(Mutex::new(AppState::new(media_root, web_url, preferred_port)));
    if let Ok(mut g) = shared_state.lock() {
        g.quiet = quiet_operator;
        if lazy_output {
            g.hdmi_showing = false;
        }
    }
    #[cfg(feature = "e2e")]
    let state_for_setup = Arc::clone(&shared_state);
    let state_for_exit = Arc::clone(&shared_state);

    let app = tauri::Builder::default()
        .manage(ManagedState(shared_state))
        .register_uri_scheme_protocol("slide", move |_ctx, request| {
            protocol::handle_slide_request(&media_root_slide, request)
        })
        .invoke_handler(tauri::generate_handler![
            events_list,
            events_create,
            events_select,
            events_summaries,
            decks_list,
            program_get,
            program_dispatch,
            settings_get,
            app_version,
            displays_list,
            hdmi_get_status,
            hdmi_set,
            audio_set,
            audio_patch,
            output_ready,
            output_settled,
            omt_get_status,
            omt_set,
            web_source_id,
            web_statuses,
            web_deck_url,
            slideshow_source_id,
            slideshow_stream_url,
            slideshow_status,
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
            let _ = preferred_port;
            println!("BRIDGECAST_TAURI_EVENT={EVENT_ID}");

            let skip_home = std::env::var("PPT_SKIP_HOME").as_deref() == Ok("1");
            let skip_tour = std::env::var("PPT_SKIP_TOUR").as_deref() == Ok("1")
                || std::env::var("PPT_OUTPUT_DUMP").is_ok_and(|v| !v.is_empty());
            let mut query_parts = Vec::new();
            if skip_home {
                query_parts.push("skipHome=1");
            }
            if skip_tour {
                query_parts.push("skipTour=1");
            }
            let main_url = if query_parts.is_empty() {
                "index.html#/".to_string()
            } else {
                format!("index.html#/?{}", query_parts.join("&"))
            };
            let mut main_builder = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::App(main_url.into()),
            )
            .title("Bridgecast")
            .inner_size(1280.0, 800.0)
            .resizable(true)
            .focused(!quiet_operator)
            .skip_taskbar(quiet_operator)
            .visible(true);
            if quiet_operator {
                main_builder = main_builder.position(-2400.0, 0.0);
            }
            let main_win = main_builder
                .build()
                .map_err(|e| format!("failed to build main window: {e}"))?;
            if quiet_operator {
                #[cfg(windows)]
                if let Ok(h) = main_win.hwnd() {
                    capture::win::make_non_activating(h.0 as isize);
                }
            }

            if !lazy_output {
                create_output_window(app.handle())?;
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build the Bridgecast Tauri app");

    app.run(move |_handle, event| {
        if let tauri::RunEvent::Exit = event
            && let Ok(mut guard) = state_for_exit.lock()
        {
            guard.omt = None;
            guard.ppt = None;
        }
    });
}
