//! Keeps the live native show window on the output display, directly under the output window
//! (the placement half of `ShowStage` in `src/main/slideshow/placement.ts`). Every other show
//! goes to the bottom of the Z order, and with no output window all shows return to their
//! resting place.
//!
//! shortcut: the show is never raised above the output window (Electron's `raisedDeck` speed-up),
//! so the output window always draws the picture; add it when the capture path costs too much.

use super::output::parked_show;
use crate::state::AppState;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::AppHandle;

pub struct ShowStage {
    app: AppHandle,
    state: Arc<Mutex<AppState>>,
    /// Something changed since the worker last looked.
    dirty: AtomicBool,
    /// A worker thread is running.
    busy: AtomicBool,
    /// The placement the engine last accepted; `None` = shows are parked.
    placed: Mutex<Option<String>>,
}

static STAGE: OnceLock<Arc<ShowStage>> = OnceLock::new();

/// Starts the stage of the real PowerPoint engine.
pub fn init(app: &AppHandle, state: &Arc<Mutex<AppState>>) {
    let _ = STAGE.set(Arc::new(ShowStage {
        app: app.clone(),
        state: Arc::clone(state),
        dirty: AtomicBool::new(false),
        busy: AtomicBool::new(false),
        placed: Mutex::new(None),
    }));
}

/// Call on every Program change, output window change and engine status change. Never blocks.
pub fn update() {
    if let Some(stage) = STAGE.get() {
        stage.update();
    }
}

/// What the stage reads before it places: the live native deck and the output window.
struct View {
    deck: Option<(String, String)>,
    /// Handle of the output window, and the physical top-left of its display.
    output: Option<(String, i64, i64)>,
    parked: (i64, i64),
}

impl ShowStage {
    fn update(self: &Arc<Self>) {
        self.dirty.store(true, Ordering::SeqCst);
        if self.busy.swap(true, Ordering::SeqCst) {
            return;
        }
        let me = Arc::clone(self);
        std::thread::spawn(move || {
            loop {
                while me.dirty.swap(false, Ordering::SeqCst) {
                    me.place();
                }
                me.busy.store(false, Ordering::SeqCst);
                // A change that came in between the last look and the flag.
                if !me.dirty.load(Ordering::SeqCst) || me.busy.swap(true, Ordering::SeqCst) {
                    break;
                }
            }
        });
    }

    fn view(&self) -> Option<(View, super::SlideShowHandle)> {
        let st = self.state.lock().ok()?;
        let handle = st.slideshow.clone()?;
        let shown = &st.program["shown"];
        let deck = (shown["playback"] == "native")
            .then(|| shown["deckId"].as_str())
            .flatten()
            .filter(|id| handle.ready(id))
            .and_then(|id| Some((id.to_string(), handle.window_id(id)?)));
        let output = st.hdmi.active_window(&self.app).and_then(|w| {
            let at = w.outer_position().ok()?;
            Some((w.hwnd().ok()?.0 as isize, i64::from(at.x), i64::from(at.y)))
        });
        let canvas = super::Size {
            width: st.program["canvas"]["width"].as_i64().unwrap_or(1920),
            height: st.program["canvas"]["height"].as_i64().unwrap_or(1080),
        };
        let view = View {
            deck,
            output: output.map(|(h, x, y)| (h.to_string(), x, y)),
            parked: parked_show(&self.app, canvas),
        };
        Some((view, handle))
    }

    /// Puts the live show directly under the output window and every other show at the bottom.
    fn place(&self) {
        let Some((view, handle)) = self.view() else {
            return;
        };
        let mut placed = self.placed.lock().unwrap_or_else(|e| e.into_inner());
        let (x, y, live): (i64, i64, Option<Value>) = match &view.output {
            Some((hwnd, x, y)) => (
                *x,
                *y,
                view.deck
                    .as_ref()
                    .map(|(_, wid)| json!({ "windowId": wid, "under": hwnd })),
            ),
            // No output display: every show goes back to its parking spot.
            None => (view.parked.0, view.parked.1, None),
        };
        let key = json!([x, y, live]).to_string();
        let parked_key = json!([view.parked.0, view.parked.1, Value::Null]).to_string();
        if placed.as_deref().unwrap_or(&parked_key) == key {
            return;
        }
        if handle.set_placement(x, y, live) {
            *placed = Some(key);
        } else {
            // Tried again on the next change.
            *placed = None;
        }
    }
}
