//! Connects the web host to the Tauri app: Program state (live, frozen, HOLD) and the
//! `web:status` broadcast (the `WebHost` wiring of `src/main/index.ts`).

use super::{PageStatus, WebDeps, WebHost};
use crate::state::AppState;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

struct RealDeps {
    app: AppHandle,
    state: Arc<Mutex<AppState>>,
}

impl WebDeps for RealDeps {
    fn live(&self, deck_id: &str) -> bool {
        self.state
            .lock()
            .is_ok_and(|st| st.program["shown"]["web"]["deckId"].as_str() == Some(deck_id))
    }

    fn frozen(&self) -> bool {
        self.state
            .lock()
            .is_ok_and(|st| st.program["frozen"].as_bool() == Some(true))
    }

    fn held(&self) -> bool {
        self.state
            .lock()
            .is_ok_and(|st| st.program["webHold"].as_bool() == Some(true))
    }

    fn hold(&self) {
        let out = {
            let Ok(mut st) = self.state.lock() else {
                return;
            };
            let (prog, changed, new_owner) = st.set_web_hold(true);
            crate::emit_state_and_outputs(&self.app, &mut st, &prog, changed, new_owner)
        };
        crate::finish_reconcile(&self.app, out);
    }

    fn canvas(&self) -> (i64, i64) {
        self.state.lock().map_or((1920, 1080), |st| {
            (
                st.program["canvas"]["width"].as_i64().unwrap_or(1920),
                st.program["canvas"]["height"].as_i64().unwrap_or(1080),
            )
        })
    }

    fn status_changed(&self, s: &PageStatus) {
        let _ = self.app.emit("web:status", s.to_value());
    }
}

/// Starts the web host. Only the in-memory page helper exists: it runs under test
/// (`PPT_OUTPUT_DUMP` with `PPT_ENGINE_FAKE=1`); without it no page opens and a web deck never
/// becomes ready, so it never goes on air.
pub fn spawn(
    app: &AppHandle,
    state: &Arc<Mutex<AppState>>,
    under_test: bool,
) -> Option<Arc<WebHost>> {
    let fake_requested = std::env::var("PPT_ENGINE_FAKE").is_ok_and(|v| v == "1");
    if !(under_test && fake_requested) {
        return None;
    }
    Some(WebHost::new(Arc::new(RealDeps {
        app: app.clone(),
        state: Arc::clone(state),
    })))
}
