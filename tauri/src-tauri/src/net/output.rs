//! Wires the network controller to the app: settings, Canvas, the part of the picture to send,
//! status broadcasts and the test environment flags (`createNetOutput` in `src/main/index.ts`).

use super::controller::{
    Event, NetController, NetDeps, NetHandle, NetWindow, RESTART_DELAY, ThreadWorker, WinEvent,
    WorkerHandle,
};
use super::omt_lib::find_omt_dir;
use super::sender::{FakeNdi, WorkerConfig};
use super::types::{NetId, NetSettings, Rect, Size};
use super::window::TauriNetWindow;
use crate::state::AppState;
use serde_json::{Value, json};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

/// `PPT_OMT_FAKE=1`, `PPT_NDI_FAKE=1|missing` and `PPT_NET_FAKE_RECEIVERS` (e2e, no native library).
pub fn worker_config() -> WorkerConfig {
    let fake_ndi = match std::env::var("PPT_NDI_FAKE").as_deref() {
        Ok("missing") => FakeNdi::Missing,
        Ok("1") => FakeNdi::Fake,
        _ => FakeNdi::Real,
    };
    WorkerConfig {
        fake: std::env::var("PPT_OMT_FAKE").as_deref() == Ok("1"),
        fake_ndi,
        lib_dir: find_omt_dir(),
        receivers: std::env::var("PPT_NET_FAKE_RECEIVERS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(1),
    }
}

/// A window that could not be created: it reports itself gone, so the controller tries again.
struct DeadWindow;

impl NetWindow for DeadWindow {
    fn resize(&self, _w: u32, _h: u32) {}
    fn set_frame_rate(&self, _fps: u32) {}
    fn invalidate(&self) {}
    fn repaint(&self) {}
    fn destroy(&self) {}
}

struct RealDeps {
    app: AppHandle,
    cfg: WorkerConfig,
}

impl NetDeps for RealDeps {
    fn create_worker(
        &mut self,
        generation: u64,
        events: Sender<Event>,
    ) -> Result<Box<dyn WorkerHandle>, String> {
        Ok(Box::new(ThreadWorker::spawn(
            self.cfg.clone(),
            generation,
            events,
        )))
    }

    fn create_window(
        &mut self,
        seq: u64,
        events: Sender<Event>,
        size: Size,
        fps: u32,
    ) -> Box<dyn NetWindow> {
        match TauriNetWindow::create(&self.app, seq, events.clone(), size, fps) {
            Ok(w) => Box::new(w),
            Err(e) => {
                eprintln!("[net] {e}");
                for ev in [WinEvent::CaptureFailed, WinEvent::Gone] {
                    let _ = events.send(Event::Window { seq, ev });
                }
                Box::new(DeadWindow)
            }
        }
    }
}

fn canvas_of(program: &Value) -> Size {
    let n = |k: &str| program["canvas"][k].as_f64().unwrap_or(0.0).max(0.0) as u32;
    Size {
        width: n("width"),
        height: n("height"),
    }
}

fn rect_of(v: &Value) -> Option<Rect> {
    let n = |k: &str| v.get(k).and_then(Value::as_f64).map(|f| f as i64);
    Some(Rect {
        x: n("x")?,
        y: n("y")?,
        width: n("width")?,
        height: n("height")?,
    })
}

/// The part of the Canvas the network outputs send. Slides of a Fit deck (PowerPoint, including
/// native slideshow, PDF, folder or image) are cut to their own rectangle (no black bars). KV,
/// Black, web pages and video slides send the whole Canvas, as does everything when the setting
/// is off (`sendRectOf` in `src/main/index.ts`).
fn send_rect(st: &mut AppState) -> Rect {
    let canvas = st.program["canvas"].clone();
    let whole = canvas_rs::port::content_rect(canvas.clone(), None, "fit".into())
        .ok()
        .and_then(|v| rect_of(&v))
        .unwrap_or(Rect {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
        });
    let p = &st.program;
    let content_only = st.settings.get()["sendContentOnly"]
        .as_bool()
        .unwrap_or(true);
    let kv_on_air = p["black"] != json!(true)
        && !p["kvUrl"].is_null()
        && (p["kv"] == json!(true) || p["shown"].is_null());
    if !content_only || p["black"] == json!(true) || kv_on_air {
        return whole;
    }
    let shown = p["shown"].clone();
    let video = !shown["video"].is_null() && shown["video"] != json!(false);
    if shown.is_null() || video {
        return whole;
    }
    let Some(deck_id) = shown["deckId"].as_str() else {
        return whole;
    };
    let Ok(deck) = st.lib.get_deck(deck_id) else {
        return whole;
    };
    if !matches!(
        deck["source"].as_str(),
        Some("pptx" | "pdf" | "folder" | "image")
    ) {
        return whole;
    }
    let fit = shown["fit"].as_str().unwrap_or("fit").to_string();
    let content = json!({ "width": deck["width"], "height": deck["height"] });
    canvas_rs::port::content_rect(canvas, Some(content), fit)
        .ok()
        .and_then(|v| rect_of(&v))
        .unwrap_or(whole)
}

/// Creates the controller thread. The output starts with `NetHandle::start` once the app is up.
pub fn spawn(app: &AppHandle, state: &Arc<Mutex<AppState>>, debug: bool) -> NetHandle {
    let settings = state
        .lock()
        .map(|g| NetSettings::from_settings(&g.settings.get()))
        .unwrap_or_else(|_| NetSettings::from_settings(&json!({})));
    let canvas_state = Arc::clone(state);
    let rect_state = Arc::clone(state);
    let status_state = Arc::clone(state);
    let status_app = app.clone();
    let (controller, handle, rx) = NetController::new(
        settings,
        Box::new(move || {
            canvas_state
                .lock()
                .map(|g| canvas_of(&g.program))
                .unwrap_or(Size {
                    width: 1920,
                    height: 1080,
                })
        }),
        Some(Box::new(move || {
            rect_state.lock().map_or(
                Rect {
                    x: 0,
                    y: 0,
                    width: 0,
                    height: 0,
                },
                |mut g| send_rect(&mut g),
            )
        })),
        Box::new(move |id: NetId, s| {
            let channel = match id {
                NetId::Omt => "omt:status",
                NetId::Ndi => "ndi:status",
            };
            let _ = status_app.emit(channel, s.to_json());
            crate::outputs_maybe_changed(&status_app, &status_state);
        }),
        Box::new(RealDeps {
            app: app.clone(),
            cfg: worker_config(),
        }),
        debug,
        RESTART_DELAY,
    );
    std::thread::Builder::new()
        .name("net-controller".into())
        .spawn(move || controller.run(rx))
        .ok();
    handle
}
