//! Connects the slideshow manager to the Tauri app: Program state, the library and the status
//! broadcast (the `createSlideShow` part of `src/main/index.ts`).

use super::fake::FakeEngine;
use super::frames::FrameHub;
use super::manager::{ManagerDeps, SlideShowHandle, Snapshot, Timing};
use super::powerpoint::{EngineOptions, HelperKind, Layout, PowerPointEngine};
use super::sound::{AudioReport, SlideSound};
use super::{Size, SlideShowEngine};
use crate::state::AppState;
use serde_json::{Value, json};
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager};

struct RealDeps {
    app: AppHandle,
    state: Arc<Mutex<AppState>>,
    handle: OnceLock<SlideShowHandle>,
    last_status: Mutex<String>,
    engine_name: &'static str,
    /// The real engine: its start failure shows in the status until a later open works.
    engine: OnceLock<Arc<PowerPointEngine>>,
}

impl RealDeps {
    fn status(&self, decks: &[Value]) -> Value {
        match self.handle.get() {
            Some(h) => h.status(
                decks,
                self.engine.get().and_then(|e| e.helper_error()),
                self.engine_name,
            ),
            None => default_status(),
        }
    }
}

/// The layers that show a deck follow its show to a new window. A show that goes on without its
/// mirror (`capture_window_id`) is captured no more, so they go back to the slide's picture.
pub fn follow(show: &SlideShowHandle, frames: &Arc<FrameHub>) {
    for deck in frames.shown() {
        match show.capture_window_id(&deck).and_then(|id| id.parse().ok()) {
            Some(hwnd) => frames.ensure(&deck, hwnd),
            // A web page has no show, and a show that closed ends its capture itself.
            None if show.window_id(&deck).is_some() => frames.lose(&deck),
            None => {}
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
        {
            let Ok(mut st) = self.state.lock() else {
                return;
            };
            let Ok((prog, changed, new_owner)) = st.dispatch(action) else {
                return;
            };
            crate::emit_state_and_outputs(&self.app, &mut st, &prog, changed, new_owner)
        };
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
        crate::screen::monitors()
            .into_iter()
            .find(|m| m.primary)
            .map_or(
                Size {
                    width: 1920,
                    height: 1080,
                },
                |m| Size {
                    width: i64::from(m.width),
                    height: i64::from(m.height),
                },
            )
    }

    fn status_changed(&self) {
        let decks = self
            .state
            .lock()
            .map(|mut st| st.active_decks())
            .unwrap_or_default();
        if let (Some(_), Some(show), Some(frames)) = (
            self.engine.get(),
            self.handle.get(),
            self.app.try_state::<Arc<FrameHub>>(),
        ) {
            follow(show, &frames);
        }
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
        // A show that became ready (or fell back) moves on or off the output display.
        super::stage::update();
    }
}

/// The real PowerPoint: its engine, the sound of its slides and the pictures of its shows.
pub struct PowerPoint {
    pub engine: Arc<PowerPointEngine>,
    pub sound: Arc<SlideSound>,
    pub frames: Arc<FrameHub>,
}

/// What `spawn` made: the manager, the fake engine when a test asked for it, or the real PowerPoint.
pub struct Spawned {
    pub handle: SlideShowHandle,
    pub fake: Option<FakeEngine>,
    pub powerpoint: Option<Arc<PowerPoint>>,
    pub engine_name: &'static str,
}

/// Which helper runs: `ppt-player-host` when `BRIDGECAST_PPT_PLAYER=1` or the saved setting asks
/// for it, else PowerPoint's. Asked once, at start.
fn use_player(env: Option<&str>, saved: Option<&str>) -> bool {
    env == Some("1") || saved == Some("bridgecast")
}

/// Where the show window and its parked mirror go. The mirror is parked left of every display, so
/// it is never on a screen or under the mouse pointer; it is the one that is captured. The show
/// window opens at the primary display's corner at the bottom of the Z order, like Electron's
/// `ShowStage`: PowerPoint lays a show out wrongly (grey strip on top, black bars on the sides)
/// when it opens on no display, and the output display may be a fake one in tests. The stage
/// then moves the live show under the output window.
fn layout_for(canvas: Size) -> Layout {
    let monitors = crate::screen::monitors();
    let displays: Vec<(i64, i64)> = monitors
        .iter()
        .map(|m| (i64::from(m.x), i64::from(m.y)))
        .collect();
    let mirror = park_at(&displays, canvas.width);
    let scale = monitors.iter().find(|m| m.primary).map_or(1.0, |m| m.scale);
    Layout {
        dpi: scale * 96.0,
        show: (0, 0),
        mirror,
    }
}

/// Where a show window sits while it is not on the output display (see `layout_for`).
pub fn parked_show(canvas: Size) -> (i64, i64) {
    layout_for(canvas).show
}

/// An off-screen parking spot: left of all displays with a 200 px gap (`park-rs`, gated).
pub fn park_at(displays: &[(i64, i64)], width: i64) -> (i64, i64) {
    let displays: Vec<Value> = displays
        .iter()
        .map(|(x, y)| json!({ "x": x, "y": y }))
        .collect();
    let at = park_rs::port::park_at(displays, width as f64).unwrap_or(Value::Null);
    let n = |k: &str| at[k].as_f64().unwrap_or(0.0) as i64;
    (n("x"), n("y"))
}

fn spawn_real(
    app: &AppHandle,
    deps: &Arc<RealDeps>,
    use_player: bool,
) -> Option<(Arc<PowerPoint>, Arc<dyn SlideShowEngine>)> {
    let exe = if use_player {
        crate::ppt::bundled_file(
            "ppt-player/ppt-player-host.exe",
            "native/ppt-player/target/release/ppt-player-host.exe",
        )
        .unwrap_or_else(|| "ppt-player-host.exe".into())
    } else {
        crate::ppt::find_helper_exe("ppt-bridge", "ppt-bridge.exe")
            .unwrap_or_else(|| "ppt-bridge.exe".into())
    };
    let frames = app.state::<Arc<FrameHub>>().inner().clone();

    // The sound and the engine need each other: they meet through these cells.
    let engine_cell: Arc<OnceLock<Arc<PowerPointEngine>>> = Arc::new(OnceLock::new());
    let sound_cell: Arc<OnceLock<Arc<SlideSound>>> = Arc::new(OnceLock::new());
    let note_app = app.clone();
    let route_app = app.clone();
    let set_engine = Arc::clone(&engine_cell);
    let sound = SlideSound::new(
        Arc::new(move |s| match set_engine.get() {
            Some(e) => e.set_sound(s),
            None => Ok(()),
        }),
        Box::new(move |note| {
            let _ = note_app.emit("slideshow:note", &note);
        }),
        Box::new(move |mode| {
            let _ = route_app.emit("slideshow:audioRoute", mode);
        }),
    );
    let _ = sound_cell.set(Arc::clone(&sound));

    let status_deps = Arc::downgrade(deps);
    let audio_cell = Arc::clone(&sound_cell);
    let deck_pipe_cell = Arc::clone(&sound_cell);
    let end_sound_cell = Arc::clone(&sound_cell);
    let pic_frames = Arc::clone(&frames);
    let wake_frames = Arc::clone(&frames);
    let report_state = Arc::clone(&deps.state);
    let release = Arc::clone(&frames);
    let engine = PowerPointEngine::new(EngineOptions {
        kind: if use_player {
            HelperKind::Player
        } else {
            HelperKind::PowerPoint
        },
        exe,
        args: Vec::new(),
        layout: Box::new(layout_for),
        on_start_failure: Box::new(move |_| {
            if let Some(d) = status_deps.upgrade() {
                d.status_changed();
            }
        }),
        on_audio: Box::new(move |report: AudioReport| {
            if let Some(s) = audio_cell.get() {
                s.engine_audio(report);
            }
        }),
        on_deck_pipe: Box::new(move |deck, pipe| {
            if let Some(s) = deck_pipe_cell.get() {
                s.set_deck_pipe(deck, pipe.map(ToString::to_string));
            }
        }),
        on_pictures: Box::new(move |deck, path| pic_frames.ensure_pictures(deck, Path::new(path))),
        on_picture: Box::new(move |deck| wake_frames.notify_picture(deck)),
        on_report: Box::new(move |deck, raw| {
            let Some(report) = crate::library::sanitize_player_report(raw) else {
                return;
            };
            if let Ok(mut st) = report_state.lock()
                && let Err(e) = st.lib.set_deck_player_report(deck, report)
            {
                eprintln!("[slideshow] save player report: {e}");
            }
        }),
        on_session_end: Box::new(move |deck| {
            release.release(deck);
            if let Some(s) = end_sound_cell.get() {
                s.set_deck_pipe(deck, None);
            }
        }),
    });
    let _ = engine_cell.set(Arc::clone(&engine));
    let _ = deps.engine.set(Arc::clone(&engine));
    let pp = Arc::new(PowerPoint {
        engine: Arc::clone(&engine),
        sound,
        frames,
    });
    let engine_dyn: Arc<dyn SlideShowEngine> = engine;
    Some((pp, engine_dyn))
}

/// Starts the slideshow manager. Under test (`PPT_OUTPUT_DUMP`) the in-memory FakeEngine stands in
/// when `PPT_ENGINE_FAKE=1`, and no engine exists otherwise unless `PPT_ENGINE_REAL=1` or the
/// player was chosen (it opens no window, see `use_player`). In the app the real engine runs on
/// Windows (`ppt-player-host` when chosen, PowerPoint otherwise); when it
/// cannot start, native decks play as images (never black, never desktop).
pub fn spawn(app: &AppHandle, state: &Arc<Mutex<AppState>>, under_test: bool) -> Option<Spawned> {
    let fake_requested = std::env::var("PPT_ENGINE_FAKE").is_ok_and(|v| v == "1");
    let real_requested = std::env::var("PPT_ENGINE_REAL").is_ok_and(|v| v == "1");
    let saved = state.lock().ok().map(|st| st.settings.get());
    let player_requested = use_player(
        std::env::var("BRIDGECAST_PPT_PLAYER").ok().as_deref(),
        saved.as_ref().and_then(|s| s["pptPlayer"].as_str()),
    );
    let use_fake = under_test && fake_requested && !player_requested;
    let use_real = cfg!(windows) && (!under_test || real_requested || player_requested);
    if !use_fake && !use_real {
        return None;
    }
    let deps = Arc::new(RealDeps {
        app: app.clone(),
        state: Arc::clone(state),
        handle: OnceLock::new(),
        last_status: Mutex::new(String::new()),
        engine_name: if player_requested {
            "player"
        } else {
            "powerpoint"
        },
        engine: OnceLock::new(),
    });
    let (engine_dyn, fake, powerpoint): (Arc<dyn SlideShowEngine>, _, _) = if use_fake {
        let decks_state = Arc::clone(state);
        let engine = FakeEngine::new(Arc::new(move || {
            decks_state
                .lock()
                .map(|mut st| st.active_decks())
                .unwrap_or_default()
        }));
        (Arc::new(engine.clone()), Some(engine), None)
    } else {
        let (pp, engine) = spawn_real(app, &deps, player_requested)?;
        if !player_requested {
            super::stage::init(app, state);
        }
        (engine, None, Some(pp))
    };
    let handle = SlideShowHandle::new(engine_dyn, deps.clone(), true, Timing::default());
    let _ = deps.handle.set(handle.clone());
    Some(Spawned {
        handle,
        fake,
        powerpoint,
        engine_name: deps.engine_name,
    })
}

#[cfg(test)]
mod tests {
    use super::{park_at, use_player};

    #[test]
    fn parks_left_of_every_display_with_a_gap() {
        assert_eq!(park_at(&[], 1920), (-2120, 0));
        assert_eq!(park_at(&[(0, 0), (1920, 0)], 1920), (-2120, 0));
        assert_eq!(park_at(&[(-1920, -300), (0, 0)], 1000), (-3120, -300));
    }

    #[test]
    fn the_player_runs_for_the_switch_or_the_saved_choice() {
        assert!(!use_player(None, None));
        assert!(!use_player(None, Some("powerpoint")));
        assert!(!use_player(Some("0"), Some("powerpoint")));
        assert!(use_player(None, Some("bridgecast")));
        assert!(use_player(Some("1"), Some("powerpoint")));
    }
}
