//! Connects the web host to the Tauri app: Program state (live, frozen, HOLD), the `web:status`
//! and `web:nav` broadcasts, the helper window the outputs capture and the page's sound (the
//! `WebHost` wiring of `src/main/index.ts`).

use super::accounts;
use super::bridge::{BridgeEngine, BridgeOptions, HELPER_START_FAILED, find_exe};
use super::engine::{FakeEngine, NavState, PageEngine};
use super::supervisor::{Supervisor, SupervisorOptions};
use super::{HeldAcks, PageStatus, WebDeps, WebHost};
use crate::slideshow::frames::FrameHub;
use crate::slideshow::sound::page_level;
use crate::state::AppState;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

/// While a page's window gives no picture: how often to look whether it is still the page's window.
const FIRST_FRAME_WAIT: Duration = Duration::from_secs(30);
/// HOLD before navigating waits at most this long for the outputs to pause their stream.
const HELD_ACK_TIMEOUT: Duration = Duration::from_millis(1000);

struct RealDeps {
    app: AppHandle,
    state: Arc<Mutex<AppState>>,
    frames: Option<Arc<FrameHub>>,
    held_acks: Arc<HeldAcks>,
    host: OnceLock<Weak<WebHost>>,
}

impl RealDeps {
    fn host(&self) -> Option<Arc<WebHost>> {
        self.host.get().and_then(Weak::upgrade)
    }

    fn hold_deck(app: &AppHandle, state: &Arc<Mutex<AppState>>, deck_id: &str) {
        {
            let Ok(mut st) = state.lock() else {
                return;
            };
            if st.program["shown"]["web"]["deckId"].as_str() != Some(deck_id) {
                return;
            }
            let (prog, changed, new_owner) = st.set_web_hold(true);
            crate::emit_state_and_outputs(app, &mut st, &prog, changed, new_owner)
        };
    }
}

impl WebDeps for RealDeps {
    fn live(&self, deck_id: &str) -> bool {
        self.state
            .lock()
            .is_ok_and(|st| st.program["shown"]["web"]["deckId"].as_str() == Some(deck_id))
    }

    fn any_web_live(&self) -> bool {
        self.state
            .lock()
            .is_ok_and(|st| st.program["shown"]["web"].is_object())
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
        {
            let Ok(mut st) = self.state.lock() else {
                return;
            };
            let (prog, changed, new_owner) = st.set_web_hold(true);
            crate::emit_state_and_outputs(&self.app, &mut st, &prog, changed, new_owner)
        };
    }

    fn wait_held(&self, deck_id: &str) {
        let (hdmi, omt) = self
            .state
            .lock()
            .map_or((false, false), |st| crate::outputs_active(&st));
        let roles = web_host_rules_rs::port::held_ack_roles(json!({ "hdmi": hdmi, "omt": omt }))
            .unwrap_or_default();
        self.held_acks.wait(deck_id, roles, HELD_ACK_TIMEOUT);
    }

    fn canvas(&self) -> (i64, i64) {
        self.state.lock().map_or((1920, 1080), |st| {
            (
                st.program["canvas"]["width"].as_i64().unwrap_or(1920),
                st.program["canvas"]["height"].as_i64().unwrap_or(1080),
            )
        })
    }

    fn name_deck(&self, deck_id: &str, name: &str) {
        let Ok(mut st) = self.state.lock() else {
            return;
        };
        let Some(event_id) = st.lib.event_of_deck(deck_id) else {
            return;
        };
        if let Err(e) = st.lib.rename_deck(&event_id, deck_id, name) {
            eprintln!("[web] deck could not be named after the page: {e}");
        }
    }

    fn save_snapshot(&self, deck_id: &str, png: &[u8]) {
        let Ok(mut st) = self.state.lock() else {
            return;
        };
        if let Err(e) = st.lib.update_web_snapshot(deck_id, png) {
            eprintln!("[web] page snapshot not saved: {e}");
        }
    }

    fn login_finished(&self, profile: &str) {
        let Ok(mut st) = self.state.lock() else {
            return;
        };
        let list = accounts::list_of(&st.settings.get());
        let Some(list) = st.web_login.finished(list, profile) else {
            return;
        };
        let saved = st
            .settings
            .save_web_accounts(Value::Array(list), Some(profile));
        if saved.is_ok() {
            accounts::forget_pending_delete(&st.data_root, profile);
        }
        let _ = self.app.emit("web:loginEnded", saved.is_ok());
    }

    fn login_named(&self, profile: &str, name: &str) {
        let Ok(mut st) = self.state.lock() else {
            return;
        };
        let list = accounts::list_of(&st.settings.get());
        if let Some(list) = st.web_login.named(list, profile, name) {
            let _ = st.settings.save_web_accounts(Value::Array(list), None);
        }
    }

    fn login_ended(&self, profile: Option<&str>) {
        let Ok(mut st) = self.state.lock() else {
            return;
        };
        if st.web_login.ended(profile) {
            let _ = self.app.emit("web:loginEnded", false);
        }
    }

    fn login_focus(&self, focused: bool) {
        if let Some(clicker) = self.app.try_state::<crate::clicker::ClickerHandle>() {
            clicker.focus.window("web-login", focused);
            clicker.sync();
        }
    }

    fn level(&self, deck_id: &str) -> f64 {
        self.state.lock().map_or(0.0, |mut st| {
            // The deck on air by what is shown, the others by the library.
            let shown = &st.program["shown"];
            let deck = if shown["web"]["deckId"].as_str() == Some(deck_id) {
                shown["audio"].clone()
            } else {
                st.active_decks()
                    .iter()
                    .find(|d| d["id"] == deck_id)
                    .map_or(Value::Null, |d| d["audio"].clone())
            };
            page_level(&deck, &st.settings.get()["audio"])
        })
    }

    fn status_changed(&self, s: &PageStatus) {
        let _ = self.app.emit("web:status", s.to_value());
    }

    /// Left of every display, so the mouse pointer can never be inside the page window (Windows
    /// capture paints the pointer into the frame).
    fn park(&self, width: i64) -> (i64, i64) {
        let displays: Vec<(i64, i64)> = crate::screen::monitors()
            .iter()
            .map(|m| (i64::from(m.x), i64::from(m.y)))
            .collect();
        crate::slideshow::output::park_at(&displays, width)
    }

    fn nav_changed(&self, s: &NavState) {
        let _ = self.app.emit("web:navState", s.to_value());
    }

    /// The page's window or pipe changed (opened, restarted), or the page went: the capture
    /// follows the window, its first frame opens the ready gate (Electron asks the operator
    /// window for that), and the page's sound follows the deck on air.
    fn page_changed(&self, deck_id: &str) {
        let Some(host) = self.host() else { return };
        if let Some(frames) = &self.frames {
            let window = host.window_id(deck_id);
            match window.as_ref().and_then(|w| w.parse::<isize>().ok()) {
                Some(hwnd) => {
                    frames.ensure(deck_id, hwnd);
                    let (frames, host, id) =
                        (Arc::clone(frames), Arc::clone(&host), deck_id.to_string());
                    std::thread::spawn(move || {
                        // However late it comes: nothing else opens the gate.
                        while !frames.wait_frame(&id, FIRST_FRAME_WAIT) {
                            if host.window_id(&id) != window {
                                return;
                            }
                        }
                        host.frame_seen(&id);
                    });
                }
                None => frames.release(deck_id),
            }
        }
        if let Ok(mut st) = self.state.lock() {
            crate::sync_web_sound(&mut st);
        }
    }
}

/// What `spawn` made.
pub struct Spawned {
    pub host: Arc<WebHost>,
}

/// Starts the web host. In the app on Windows the page helper (`web-bridge.exe` behind a
/// supervisor) runs; under test (`PPT_OUTPUT_DUMP`) the in-memory helper stands in when
/// `PPT_ENGINE_FAKE=1`, and the real one runs only with `PPT_WEB_REAL=1`, so a quiet run never
/// opens a page window. Without a helper no page opens and a web deck never becomes ready, so it
/// never goes on air (never black, never desktop).
pub fn spawn(app: &AppHandle, state: &Arc<Mutex<AppState>>, under_test: bool) -> Option<Spawned> {
    let fake_requested = std::env::var("PPT_ENGINE_FAKE").is_ok_and(|v| v == "1");
    let real_requested = std::env::var("PPT_WEB_REAL").is_ok_and(|v| v == "1");
    let use_fake = under_test && fake_requested;
    let use_real = cfg!(windows)
        && !use_fake
        && (!under_test || real_requested)
        && std::env::var("PPT_WEB_BACKEND").as_deref() != Ok("electron");
    if !use_fake && !use_real {
        return None;
    }
    let (engine, frames): (Arc<dyn PageEngine>, Option<Arc<FrameHub>>) = if use_fake {
        (FakeEngine::new(), None)
    } else {
        let exe = find_exe()?;
        // Inside the data folder, as Electron keeps it: Tauri writes nowhere else.
        let user_data = state.lock().ok()?.data_root.join("web-profile");
        let app_hold = app.clone();
        let state_hold = Arc::clone(state);
        let sup = Supervisor::new(SupervisorOptions {
            create: Box::new(move || {
                let _ = std::fs::create_dir_all(&user_data);
                BridgeEngine::new(BridgeOptions {
                    exe: exe.clone(),
                    args: vec!["--user-data".into(), user_data.display().to_string()],
                    on_start_failure: Box::new(|m| eprintln!("[web] {m}")),
                })
            }),
            on_hold: Box::new(move |deck| RealDeps::hold_deck(&app_hold, &state_hold, deck)),
            on_fallback: Box::new(|m| eprintln!("[web] {m}")),
            ping: Duration::from_millis(1000),
            max_failures: 3,
            healthy_after: Duration::from_secs(300),
            start_failure: HELPER_START_FAILED,
        });
        (sup, Some(app.state::<Arc<FrameHub>>().inner().clone()))
    };
    let held_acks = state
        .lock()
        .map(|st| Arc::clone(&st.web_held_acks))
        .unwrap_or_else(|_| Arc::new(HeldAcks::new()));
    let deps = Arc::new(RealDeps {
        app: app.clone(),
        state: Arc::clone(state),
        frames,
        held_acks,
        host: OnceLock::new(),
    });
    let host = WebHost::new(deps.clone(), engine);
    let _ = deps.host.set(Arc::downgrade(&host));
    Some(Spawned { host })
}
