//! Keeps the live native show window on the output display, directly under the output window,
//! and raises it above the output window when `raised_deck` allows it (port of `ShowStage` in
//! `src/main/slideshow/placement.ts` and `placeBelow` in `src/main/slideshow/win-zorder.ts`).
//!
//! Only Bridgecast's own output window moves in the Z order for the swap (`place_below` /
//! `bring_topmost`), so putting the output back on top for Freeze, Black, KV, Zoom or a deck
//! change is immediate and works even while PowerPoint hangs.

use super::Size;
use super::output::parked_show;
use crate::state::AppState;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::AppHandle;

/// Covers the zoom-out animation (150 ms) and the picture starting to move again after Freeze.
pub const RAISE_DELAY: Duration = Duration::from_millis(300);

/// The output display and handle in physical pixels.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OutputDisplay {
    pub hwnd: isize,
    pub x: i64,
    pub y: i64,
    pub size: Size,
}

/// The deck whose PowerPoint window may sit ABOVE the output window, or `None` (`raisedDeck` in
/// `src/main/slideshow/placement.ts`).
pub fn raised_deck(
    program: &Value,
    display: Option<Size>,
    ready: impl FnOnce(&str) -> bool,
    settled: Option<&str>,
    show_size: impl FnOnce(&str) -> Option<Size>,
) -> Option<String> {
    let id = placement_rs::port::native_source(program.clone())
        .ok()
        .flatten()?;
    if program["frozen"].as_bool() == Some(true) {
        return None;
    }
    if program["zoom"]["scale"].as_f64() != Some(1.0) {
        return None;
    }
    let cw = program["canvas"]["width"].as_i64()?;
    let ch = program["canvas"]["height"].as_i64()?;
    let disp = display?;
    if disp.width != cw || disp.height != ch {
        return None;
    }
    let show = show_size(&id)?;
    if show.width != cw || show.height != ch {
        return None;
    }
    (settled == Some(id.as_str()) && ready(&id)).then_some(id)
}

/// What `StageCore` needs from the app (mocked in unit tests).
trait StageHost: Send + Sync + 'static {
    fn snapshot(&self) -> Option<StageSnapshot>;
    fn set_placement(&self, x: i64, y: i64, live: Option<Value>) -> bool;
    fn to_top(&self, output_hwnd: isize);
    fn below(&self, output_hwnd: isize, show_window_id: &str) -> bool;
}

struct StageSnapshot {
    program: Value,
    /// Live native deck id + window handle + show size, if ready.
    live_show: Option<(String, String, Option<Size>)>,
    output: Option<OutputDisplay>,
    parked: (i64, i64),
}

struct StageState {
    source: Option<String>,
    settled: Option<String>,
    /// The show window currently above the output window (with the output handle lowered below it).
    up: Option<(String, isize)>,
    /// Last output window handle seen (a recreated output window clears `settled` and `placed`).
    last_output: Option<OutputDisplay>,
    /// The placement the engine last accepted; `None` = not placed yet / needs retry.
    placed: Option<String>,
    /// False before the first placement on an output (shows already start parked).
    ever_placed: bool,
    /// True once `set_placement` succeeded with a live show under the output window.
    ready: bool,
    /// Generation counter cancelling any pending delayed raise.
    raise_gen: u64,
}

impl StageState {
    fn new() -> Self {
        Self {
            source: None,
            settled: None,
            up: None,
            last_output: None,
            placed: None,
            ever_placed: false,
            ready: false,
            raise_gen: 0,
        }
    }
}

struct StageCore {
    host: Arc<dyn StageHost>,
    delay: Duration,
    inner: Mutex<StageState>,
    dirty: AtomicBool,
    busy: AtomicBool,
}

impl StageCore {
    fn new(host: Arc<dyn StageHost>, delay: Duration) -> Arc<Self> {
        Arc::new(Self {
            host,
            delay,
            inner: Mutex::new(StageState::new()),
            dirty: AtomicBool::new(false),
            busy: AtomicBool::new(false),
        })
    }

    fn set_settled(self: &Arc<Self>, deck_id: Option<String>) {
        if let Ok(mut g) = self.inner.lock() {
            g.settled = deck_id;
        }
        self.schedule_update();
    }

    fn schedule_update(self: &Arc<Self>) {
        self.dirty.store(true, Ordering::SeqCst);
        if self.busy.swap(true, Ordering::SeqCst) {
            return;
        }
        let me = Arc::clone(self);
        std::thread::spawn(move || {
            loop {
                while me.dirty.swap(false, Ordering::SeqCst) {
                    me.step();
                }
                me.busy.store(false, Ordering::SeqCst);
                if !me.dirty.load(Ordering::SeqCst) || me.busy.swap(true, Ordering::SeqCst) {
                    break;
                }
            }
        });
    }

    fn wanted(snap: &StageSnapshot, settled: Option<&str>) -> Option<String> {
        let disp = snap.output.as_ref().map(|o| o.size);
        let deck = raised_deck(
            &snap.program,
            disp,
            |id| snap.live_show.as_ref().is_some_and(|(lid, _, _)| lid == id),
            settled,
            |id| {
                snap.live_show
                    .as_ref()
                    .filter(|(lid, _, _)| lid == id)
                    .and_then(|(_, _, sz)| *sz)
            },
        )?;
        snap.live_show
            .as_ref()
            .filter(|(lid, _, _)| lid == &deck)
            .map(|(_, wid, _)| wid.clone())
    }

    /// Runs one synchronous reconciliation step (also called directly in unit tests).
    fn step(self: &Arc<Self>) {
        let Some(snap) = self.host.snapshot() else {
            return;
        };
        let source = placement_rs::port::native_source(snap.program.clone())
            .ok()
            .flatten();

        let (lower_hwnd, place_req, schedule_raise) = {
            let mut g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let mut lower_hwnd: Option<isize> = None;

            // Display / output window changed or disappeared: lower first and reset placement.
            if g.last_output != snap.output {
                if let Some((_, hwnd)) = g.up.take() {
                    lower_hwnd = Some(hwnd);
                }
                g.raise_gen = g.raise_gen.wrapping_add(1);
                g.placed = None;
                g.ready = false;
                if g.last_output.as_ref().map(|o| o.hwnd) != snap.output.as_ref().map(|o| o.hwnd) {
                    g.settled = None;
                }
                g.last_output = snap.output.clone();
            }

            // Source changed (e.g. Black, KV, another deck): output builds a new layer and must
            // report `output:settled` again before raising.
            if source != g.source {
                g.source = source;
                g.settled = None;
            }

            let want = Self::wanted(&snap, g.settled.as_deref());
            if let Some((up_wid, up_hwnd)) = &g.up
                && want.as_deref() != Some(up_wid.as_str())
            {
                lower_hwnd = Some(*up_hwnd);
                g.up = None;
                g.placed = None;
                g.raise_gen = g.raise_gen.wrapping_add(1);
            }

            // Compute desired placement under the output window (or parked when no output exists).
            let (x, y, live, out_hwnd): (i64, i64, Option<Value>, Option<isize>) =
                match &snap.output {
                    Some(o) => (
                        o.x,
                        o.y,
                        snap.live_show.as_ref().map(
                            |(_, wid, _)| json!({ "windowId": wid, "under": o.hwnd.to_string() }),
                        ),
                        Some(o.hwnd),
                    ),
                    None => (snap.parked.0, snap.parked.1, None, None),
                };
            let key = json!([x, y, live]).to_string();
            let already_parked = !g.ever_placed && snap.output.is_none();
            let need_place = !already_parked && g.placed.as_deref() != Some(key.as_str());
            let place_req = if need_place {
                g.placed = Some(key);
                g.ever_placed = true;
                g.ready = false;
                Some((x, y, live, out_hwnd))
            } else {
                None
            };

            let schedule_raise = if place_req.is_none() {
                if want.is_none() || !g.ready {
                    g.raise_gen = g.raise_gen.wrapping_add(1);
                    None
                } else if g.up.as_ref().map(|(w, _)| w.as_str()) != want.as_deref() {
                    g.raise_gen = g.raise_gen.wrapping_add(1);
                    Some(g.raise_gen)
                } else {
                    None
                }
            } else {
                None
            };

            (lower_hwnd, place_req, schedule_raise)
        };

        if let Some(hwnd) = lower_hwnd {
            self.host.to_top(hwnd);
        }

        let mut post_raise_gen = schedule_raise;
        if let Some((x, y, live, out_hwnd)) = place_req {
            let is_live = live.is_some();
            if is_live && let Some(hwnd) = out_hwnd {
                self.host.to_top(hwnd);
            }
            let ok = self.host.set_placement(x, y, live);
            let mut g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if !ok {
                g.placed = None;
                g.ready = false;
            } else {
                g.ready = is_live;
                if g.ready {
                    let want = Self::wanted(&snap, g.settled.as_deref());
                    if want.is_some() && g.up.as_ref().map(|(w, _)| w.as_str()) != want.as_deref() {
                        g.raise_gen = g.raise_gen.wrapping_add(1);
                        post_raise_gen = Some(g.raise_gen);
                    }
                }
            }
        }

        if let Some(gen_id) = post_raise_gen {
            self.spawn_raise(gen_id);
        }
    }

    fn spawn_raise(self: &Arc<Self>, gen_id: u64) {
        if self.delay.is_zero() {
            self.try_raise(gen_id);
            return;
        }
        let me = Arc::clone(self);
        let delay = self.delay;
        std::thread::spawn(move || {
            std::thread::sleep(delay);
            me.try_raise(gen_id);
        });
    }

    fn try_raise(&self, gen_id: u64) {
        let Some(snap) = self.host.snapshot() else {
            return;
        };
        let target = {
            let g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if g.raise_gen != gen_id || !g.ready {
                return;
            }
            let Some(o) = &snap.output else { return };
            let Some(want) = Self::wanted(&snap, g.settled.as_deref()) else {
                return;
            };
            if g.up.as_ref().map(|(w, _)| w.as_str()) == Some(want.as_str()) {
                return;
            }
            (o.hwnd, want)
        };
        if self.host.below(target.0, &target.1) {
            let mut g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if g.raise_gen == gen_id && g.ready {
                g.up = Some((target.1, target.0));
            } else {
                // Cancelled while `below` ran: immediately restore output on top.
                drop(g);
                self.host.to_top(target.0);
            }
        }
    }
}

struct AppHost {
    app: AppHandle,
    state: Arc<Mutex<AppState>>,
}

impl StageHost for AppHost {
    fn snapshot(&self) -> Option<StageSnapshot> {
        let st = self.state.lock().ok()?;
        let handle = st.slideshow.clone()?;
        let shown = &st.program["shown"];
        let live_show = (shown["playback"] == "native")
            .then(|| shown["deckId"].as_str())
            .flatten()
            .filter(|id| handle.ready(id))
            .and_then(|id| Some((id.to_string(), handle.window_id(id)?, handle.show_size(id))));
        // A hidden output (display unplugged) is no place for a show: Windows may have moved that
        // window onto the operator display.
        let visible = st.hdmi.visible.then(|| st.hdmi.active_window(&self.app));
        let output = visible.flatten().and_then(|w| {
            let at = crate::screen::window(w.label())?;
            Some(OutputDisplay {
                hwnd: at.hwnd,
                x: i64::from(at.x),
                y: i64::from(at.y),
                size: Size {
                    width: i64::from(at.outer.0),
                    height: i64::from(at.outer.1),
                },
            })
        });
        let canvas = Size {
            width: st.program["canvas"]["width"].as_i64().unwrap_or(1920),
            height: st.program["canvas"]["height"].as_i64().unwrap_or(1080),
        };
        Some(StageSnapshot {
            program: st.program.clone(),
            live_show,
            output,
            parked: parked_show(canvas),
        })
    }

    fn set_placement(&self, x: i64, y: i64, live: Option<Value>) -> bool {
        let handle = self.state.lock().ok().and_then(|st| st.slideshow.clone());
        handle.is_some_and(|h| h.set_placement(x, y, live))
    }

    fn to_top(&self, output_hwnd: isize) {
        #[cfg(windows)]
        crate::capture::win::bring_topmost(output_hwnd);
        #[cfg(not(windows))]
        let _ = output_hwnd;
    }

    fn below(&self, output_hwnd: isize, show_window_id: &str) -> bool {
        #[cfg(windows)]
        {
            show_window_id
                .parse::<isize>()
                .ok()
                .is_some_and(|other| crate::capture::win::place_below(output_hwnd, other))
        }
        #[cfg(not(windows))]
        {
            let _ = (output_hwnd, show_window_id);
            false
        }
    }
}

static STAGE: OnceLock<Arc<StageCore>> = OnceLock::new();

/// Starts the stage of the real PowerPoint engine.
pub fn init(app: &AppHandle, state: &Arc<Mutex<AppState>>) {
    let host = Arc::new(AppHost {
        app: app.clone(),
        state: Arc::clone(state),
    });
    let _ = STAGE.set(StageCore::new(host, RAISE_DELAY));
}

/// Call on every Program change, output window change and engine status change. Never blocks.
pub fn update() {
    if let Some(stage) = STAGE.get() {
        stage.schedule_update();
    }
}

/// The HDMI output window finished transitioning onto this deck's stream (`output:settled`).
pub fn set_settled(deck_id: Option<String>) {
    if let Some(stage) = STAGE.get() {
        stage.set_settled(deck_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    const HD: Size = Size {
        width: 1920,
        height: 1080,
    };

    fn live_prog() -> Value {
        json!({
            "deckId": "a",
            "index": 0,
            "shown": { "deckId": "a", "index": 0, "file": "001.png", "playback": "native" },
            "frozen": false,
            "black": false,
            "kv": false,
            "kvUrl": null,
            "canvas": { "width": 1920, "height": 1080, "origin": "default" },
            "zoom": { "scale": 1, "cx": 0.5, "cy": 0.5 }
        })
    }

    #[test]
    fn raised_deck_matches_electron_rules() {
        let base = live_prog();
        assert_eq!(
            raised_deck(&base, Some(HD), |_| true, Some("a"), |_| Some(HD)),
            Some("a".into())
        );

        let blocked = [
            json!({ "black": true }),
            json!({ "kv": true, "kvUrl": "kv://x" }),
            json!({ "frozen": true }),
            json!({ "zoom": { "scale": 2, "cx": 0.5, "cy": 0.5 } }),
            json!({ "shown": null }),
            json!({ "shown": { "deckId": "a", "index": 0, "file": "001.png", "playback": "images" } }),
            json!({ "shown": { "deckId": "a", "index": 0, "file": "001.png", "playback": "vector" } }),
            json!({ "shown": { "deckId": "a", "index": 0, "file": "001.png", "web": { "deckId": "a" } } }),
            json!({ "canvas": { "width": 1280, "height": 720, "origin": "default" } }),
        ];
        for patch in blocked {
            let mut p = base.clone();
            for (k, v) in patch.as_object().unwrap() {
                p[k] = v.clone();
            }
            assert_eq!(
                raised_deck(&p, Some(HD), |_| true, Some("a"), |_| Some(HD)),
                None,
                "patch {patch} must block raise"
            );
        }

        // Missing display, unready engine, unsettled or wrong deck settled, wrong show size.
        assert_eq!(
            raised_deck(&base, None, |_| true, Some("a"), |_| Some(HD)),
            None
        );
        assert_eq!(
            raised_deck(&base, Some(HD), |_| false, Some("a"), |_| Some(HD)),
            None
        );
        assert_eq!(
            raised_deck(&base, Some(HD), |_| true, None, |_| Some(HD)),
            None
        );
        assert_eq!(
            raised_deck(&base, Some(HD), |_| true, Some("b"), |_| Some(HD)),
            None
        );
        assert_eq!(
            raised_deck(
                &base,
                Some(HD),
                |_| true,
                Some("a"),
                |_| Some(Size {
                    width: 1440,
                    height: 1080
                })
            ),
            None
        );
        assert_eq!(
            raised_deck(&base, Some(HD), |_| true, Some("a"), |_| None),
            None
        );
    }

    struct MockHost {
        program: Mutex<Value>,
        ready: Mutex<HashSet<String>>,
        output: Mutex<Option<OutputDisplay>>,
        fail_place: AtomicBool,
        log: Mutex<Vec<String>>,
    }

    impl MockHost {
        fn new() -> Arc<Self> {
            let mut ready = HashSet::new();
            ready.insert("a".into());
            ready.insert("b".into());
            Arc::new(Self {
                program: Mutex::new(live_prog()),
                ready: Mutex::new(ready),
                output: Mutex::new(Some(OutputDisplay {
                    hwnd: 99,
                    x: 1920,
                    y: 0,
                    size: HD,
                })),
                fail_place: AtomicBool::new(false),
                log: Mutex::new(Vec::new()),
            })
        }

        fn logs(&self) -> Vec<String> {
            self.log.lock().unwrap().clone()
        }
    }

    impl StageHost for MockHost {
        fn snapshot(&self) -> Option<StageSnapshot> {
            let program = self.program.lock().unwrap().clone();
            let ready = self.ready.lock().unwrap();
            let live_show = (program["shown"]["playback"] == "native")
                .then(|| program["shown"]["deckId"].as_str())
                .flatten()
                .filter(|id| ready.contains(*id))
                .map(|id| (id.to_string(), format!("w-{id}"), Some(HD)));
            Some(StageSnapshot {
                program,
                live_show,
                output: self.output.lock().unwrap().clone(),
                parked: (0, 0),
            })
        }

        fn set_placement(&self, x: i64, y: i64, live: Option<Value>) -> bool {
            let desc = match &live {
                Some(v) => format!(
                    "{} under {}",
                    v["windowId"].as_str().unwrap_or(""),
                    v["under"].as_str().unwrap_or("")
                ),
                None => "-".into(),
            };
            self.log
                .lock()
                .unwrap()
                .push(format!("place {x},{y} {desc}"));
            !self.fail_place.load(Ordering::SeqCst)
        }

        fn to_top(&self, _output_hwnd: isize) {
            self.log.lock().unwrap().push("output on top".into());
        }

        fn below(&self, _output_hwnd: isize, show_window_id: &str) -> bool {
            self.log
                .lock()
                .unwrap()
                .push(format!("output below {show_window_id}"));
            true
        }
    }

    #[test]
    fn places_under_output_raises_on_settled_and_lowers_on_black_freeze_switch_or_drop() {
        let host = MockHost::new();
        let stage = StageCore::new(host.clone(), Duration::ZERO);

        // Before settled: places under output, does not raise.
        stage.step();
        assert_eq!(
            host.logs(),
            vec!["output on top", "place 1920,0 w-a under 99"]
        );

        // Settled: raises show above output.
        stage.inner.lock().unwrap().settled = Some("a".into());
        stage.step();
        assert_eq!(
            host.logs().last().map(String::as_str),
            Some("output below w-a")
        );

        // Black: puts output back on top immediately and requires new settled after Black off.
        host.program.lock().unwrap()["black"] = json!(true);
        stage.step();
        assert!(host.logs().ends_with(&[
            "output on top".to_string(),
            "output on top".to_string(),
            "place 1920,0 w-a under 99".to_string(),
        ]));
        let count_after_black = host.logs().len();
        host.program.lock().unwrap()["black"] = json!(false);
        stage.step();
        assert_eq!(
            host.logs().len(),
            count_after_black,
            "waits for settled again"
        );
        stage.inner.lock().unwrap().settled = Some("a".into());
        stage.step();
        assert_eq!(
            host.logs().last().map(String::as_str),
            Some("output below w-a")
        );

        // Freeze lowers, unfreeze raises again without needing a new settled report.
        host.program.lock().unwrap()["frozen"] = json!(true);
        stage.step();
        host.program.lock().unwrap()["frozen"] = json!(false);
        stage.step();
        assert_eq!(
            host.logs().last().map(String::as_str),
            Some("output below w-a")
        );

        // Switching to deck b lowers a, places b, then raises b once settled.
        host.program.lock().unwrap()["shown"]["deckId"] = json!("b");
        stage.step();
        assert_eq!(
            host.logs().last().map(String::as_str),
            Some("place 1920,0 w-b under 99")
        );
        stage.inner.lock().unwrap().settled = Some("b".into());
        stage.step();
        assert_eq!(
            host.logs().last().map(String::as_str),
            Some("output below w-b")
        );

        // Leaving output display lowers and parks.
        *host.output.lock().unwrap() = None;
        stage.step();
        assert!(
            host.logs()
                .ends_with(&["output on top".to_string(), "place 0,0 -".to_string(),])
        );

        // Failed placement never raises.
        let host2 = MockHost::new();
        host2.fail_place.store(true, Ordering::SeqCst);
        let stage2 = StageCore::new(host2.clone(), Duration::ZERO);
        stage2.inner.lock().unwrap().settled = Some("a".into());
        stage2.step();
        assert!(!host2.logs().iter().any(|l| l.starts_with("output below")));
    }
}
