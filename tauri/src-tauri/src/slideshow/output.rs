//! Connects the slideshow manager to the Tauri app: Program state, the library and the status
//! broadcast (the `createSlideShow` part of `src/main/index.ts`).

use super::fake::FakeEngine;
use super::manager::{ManagerDeps, SlideShowHandle, Snapshot, Timing};
use super::{Size, SlideShowEngine};
use crate::state::AppState;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Emitter};

struct RealDeps {
    app: AppHandle,
    state: Arc<Mutex<AppState>>,
    handle: OnceLock<SlideShowHandle>,
    last_status: Mutex<String>,
    engine_name: &'static str,
}

impl RealDeps {
    fn status(&self, decks: &[Value]) -> Value {
        match self.handle.get() {
            Some(h) => h.status(decks, None, self.engine_name),
            None => default_status(),
        }
    }
}

/// The status when no engine exists on this PC: every native deck plays as images.
pub fn default_status() -> Value {
    json!({
        "decks": {},
        "resumable": [],
        "helperError": null,
        "mirrorWarning": null,
        "engine": "powerpoint"
    })
}

impl ManagerDeps for RealDeps {
    fn snapshot(&self) -> Snapshot {
        let Ok(mut st) = self.state.lock() else {
            return Snapshot {
                program: Value::Null,
                decks: Vec::new(),
                canvas: Size {
                    width: 1920,
                    height: 1080,
                },
            };
        };
        let canvas = Size {
            width: st.program["canvas"]["width"].as_i64().unwrap_or(1920),
            height: st.program["canvas"]["height"].as_i64().unwrap_or(1080),
        };
        Snapshot {
            program: st.program.clone(),
            decks: st.active_decks(),
            canvas,
        }
    }

    fn dispatch(&self, action: Value) {
        let out = {
            let Ok(mut st) = self.state.lock() else { return };
            let Ok((prog, changed, new_owner)) = st.dispatch(action) else {
                return;
            };
            crate::emit_state_and_outputs(&self.app, &mut st, &prog, changed, new_owner)
        };
        crate::finish_reconcile(&self.app, out);
    }

    fn file_of(&self, deck_id: &str) -> String {
        let Ok(st) = self.state.lock() else {
            return String::new();
        };
        match st.lib.source_file_path(deck_id) {
            Ok(p) => p.to_string_lossy().into_owned(),
            Err(e) => {
                eprintln!("[slideshow] deck file: {e}");
                String::new()
            }
        }
    }

    fn screen_size(&self) -> Size {
        self.app
            .primary_monitor()
            .ok()
            .flatten()
            .map_or(
                Size {
                    width: 1920,
                    height: 1080,
                },
                |m| Size {
                    width: i64::from(m.size().width),
                    height: i64::from(m.size().height),
                },
            )
    }

    fn status_changed(&self) {
        let decks = self
            .state
            .lock()
            .map(|mut st| st.active_decks())
            .unwrap_or_default();
        let next = self.status(&decks);
        let json = next.to_string();
        let Ok(mut last) = self.last_status.lock() else {
            return;
        };
        if *last == json {
            return;
        }
        *last = json;
        drop(last);
        let _ = self.app.emit("slideshow:status", &next);
    }
}

/// What `spawn` made: the manager, and the fake engine when a test asked for it.
pub struct Spawned {
    pub handle: SlideShowHandle,
    pub fake: Option<FakeEngine>,
}

/// Starts the slideshow manager. Only the in-memory FakeEngine exists yet: it stands in under
/// test (`PPT_OUTPUT_DUMP` + `PPT_ENGINE_FAKE=1`); without it no slide show is ever opened and
/// native decks play as images (never black, never desktop).
pub fn spawn(app: &AppHandle, state: &Arc<Mutex<AppState>>, under_test: bool) -> Option<Spawned> {
    let fake_requested = std::env::var("PPT_ENGINE_FAKE").is_ok_and(|v| v == "1");
    if !(under_test && fake_requested) {
        return None;
    }
    let decks_state = Arc::clone(state);
    let engine = FakeEngine::new(Arc::new(move || {
        decks_state
            .lock()
            .map(|mut st| st.active_decks())
            .unwrap_or_default()
    }));
    let deps = Arc::new(RealDeps {
        app: app.clone(),
        state: Arc::clone(state),
        handle: OnceLock::new(),
        last_status: Mutex::new(String::new()),
        engine_name: "powerpoint",
    });
    let engine_dyn: Arc<dyn SlideShowEngine> = Arc::new(engine.clone());
    let handle = SlideShowHandle::new(engine_dyn, deps.clone(), true, Timing::default());
    let _ = deps.handle.set(handle.clone());
    Some(Spawned {
        handle,
        fake: Some(engine),
    })
}
