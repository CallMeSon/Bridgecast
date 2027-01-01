//! In-memory engine for tests (port of `fake-engine.ts`): steps follow each slide's `clicks`,
//! hidden slides are skipped by next/prev.

use super::{EngineEvent, EnginePosition, EngineSession, Size, SlideShowEngine};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

type Decks = Arc<dyn Fn() -> Vec<Value> + Send + Sync>;
type Sink = Box<dyn Fn(EngineEvent) + Send + Sync>;

/// A call on a hung engine never returns (the thread is parked for good).
fn never<T>() -> T {
    loop {
        std::thread::park();
    }
}

#[derive(Default)]
struct Inner {
    hung: bool,
    crashed: bool,
    ready_delay_ms: u64,
    move_delay_ms: u64,
    slow_move_ms: u64,
    shutdown_hangs: bool,
    clicks_override: HashMap<String, Vec<i64>>,
    /// Slides with an animation that starts by itself; true: Back never leaves them.
    automatic: HashMap<String, (Vec<i64>, bool)>,
    /// Decks with a running animation.
    running: HashSet<String>,
    live: HashSet<String>,
    /// Shows whose mirror window is gone.
    no_mirror: HashSet<String>,
    max_open: usize,
    opens: Vec<(String, String, Size)>,
    calls: Vec<String>,
    edits: Vec<String>,
    shutdowns: usize,
}

struct Shared {
    decks: Decks,
    inner: Mutex<Inner>,
    sinks: Mutex<Vec<Sink>>,
}

impl Shared {
    fn emit(&self, ev: EngineEvent) {
        if let Ok(sinks) = self.sinks.lock() {
            for sink in sinks.iter() {
                sink(ev.clone());
            }
        }
    }

    fn with<R>(&self, f: impl FnOnce(&mut Inner) -> R) -> R {
        let mut g = self.inner.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        f(&mut g)
    }
}

/// Cloneable handle: the engine itself and the test controls are the same object.
#[derive(Clone)]
pub struct FakeEngine {
    shared: Arc<Shared>,
}

impl FakeEngine {
    pub fn new(decks: Decks) -> Self {
        Self {
            shared: Arc::new(Shared {
                decks,
                inner: Mutex::new(Inner::default()),
                sinks: Mutex::new(Vec::new()),
            }),
        }
    }

    /// Every call from now on never replies (until shutdown).
    pub fn hang(&self) {
        self.shared.with(|i| i.hung = true);
    }

    /// The engine dies: `Exited` is emitted and opens fail until shutdown.
    pub fn crash(&self) {
        self.shared.with(|i| {
            i.crashed = true;
            i.live.clear();
        });
        self.shared.emit(EngineEvent::Exited);
    }

    /// The next shutdown never replies.
    pub fn hang_shutdown(&self) {
        self.shared.with(|i| i.shutdown_hangs = true);
    }

    /// The engine counts other clicks for a deck than the slide says (trigger / After Previous).
    pub fn set_engine_clicks(&self, deck_id: &str, clicks: Vec<i64>) {
        self.shared
            .with(|i| i.clicks_override.insert(deck_id.to_string(), clicks));
    }

    /// These slides start an animation by themselves. Like PowerPoint, Back at step 0 there
    /// only rewinds it: step -1, same slide, until the next call. Back while at -1 leaves.
    /// `stuck`: it never leaves.
    pub fn set_automatic(&self, deck_id: &str, indexes: Vec<i64>, stuck: bool) {
        self.shared
            .with(|i| i.automatic.insert(deck_id.to_string(), (indexes, stuck)));
    }

    /// The show moves by itself (auto advance, After Previous, a click in the window).
    pub fn report(&self, deck_id: &str, index: i64, step: i64) {
        self.shared.emit(position(deck_id, index, step, 0));
    }

    pub fn emit_error(&self, deck_id: Option<String>, message: &str) {
        self.shared.emit(EngineEvent::Error {
            deck_id,
            message: message.to_string(),
        });
    }

    pub fn emit_mirror_failed(&self, deck_id: &str) {
        self.shared.with(|i| i.no_mirror.insert(deck_id.to_string()));
        self.shared
            .emit(EngineEvent::MirrorFailed(deck_id.to_string()));
    }

    /// Opens return only after this many ms.
    pub fn delay_ready(&self, ms: u64) {
        self.shared.with(|i| i.ready_delay_ms = ms);
    }

    /// An animation is running: like PowerPoint, the deck's next Next only ends it.
    pub fn run_animation(&self, deck_id: &str) {
        self.shared.with(|i| i.running.insert(deck_id.to_string()));
    }

    /// A move (next, prev, goto) takes this long and its position report arrives on another
    /// thread after the reply, like the helper's reader thread delivers it.
    pub fn delay_moves(&self, ms: u64) {
        self.shared.with(|i| i.move_delay_ms = ms);
    }

    /// A move takes this long; its report still precedes the reply, like `ppt-bridge`.
    pub fn slow_moves(&self, ms: u64) {
        self.shared.with(|i| i.slow_move_ms = ms);
    }

    /// `(deckId, file, width, height)` of every open so far.
    pub fn opens(&self) -> Vec<(String, String, Size)> {
        self.shared.with(|i| i.opens.clone())
    }

    pub fn calls(&self) -> Vec<String> {
        self.shared.with(|i| i.calls.clone())
    }

    pub fn edits(&self) -> Vec<String> {
        self.shared.with(|i| i.edits.clone())
    }

    pub fn shutdowns(&self) -> usize {
        self.shared.with(|i| i.shutdowns)
    }

    pub fn max_open(&self) -> usize {
        self.shared.with(|i| i.max_open)
    }
}

fn position(deck_id: &str, index: i64, step: i64, clicks: i64) -> EngineEvent {
    EngineEvent::Position(EnginePosition {
        deck_id: deck_id.to_string(),
        index,
        step,
        clicks,
    })
}

struct FakeSession {
    deck_id: String,
    window_id: String,
    shared: Arc<Shared>,
    pos: Mutex<(i64, i64)>,
    /// Like the helper: only a changed position is reported.
    last: Mutex<Option<(i64, i64, i64)>>,
}

impl FakeSession {
    fn slides(&self) -> Vec<Value> {
        (self.shared.decks)()
            .into_iter()
            .find(|d| d["id"].as_str() == Some(self.deck_id.as_str()))
            .and_then(|d| d["slides"].as_array().cloned())
            .unwrap_or_default()
    }

    fn clicks(&self, slides: &[Value], i: i64) -> i64 {
        let over = self
            .shared
            .with(|inner| inner.clicks_override.get(&self.deck_id).and_then(|c| usize::try_from(i).ok().and_then(|u| c.get(u).copied())));
        over.unwrap_or_else(|| {
            usize::try_from(i)
                .ok()
                .and_then(|u| slides.get(u))
                .and_then(|s| s["clicks"].as_i64())
                .unwrap_or(0)
        })
    }

    fn shown(slides: &[Value], i: i64) -> bool {
        usize::try_from(i)
            .ok()
            .and_then(|u| slides.get(u))
            .is_none_or(|s| s["hidden"].as_bool() != Some(true))
    }

    fn guard(&self, label: String) -> Result<(), String> {
        let (hung, ok) = self.shared.with(|i| {
            i.calls.push(label);
            (i.hung, !i.crashed && i.live.contains(&self.deck_id))
        });
        if hung {
            never::<()>();
        }
        if ok { Ok(()) } else { Err("session closed".into()) }
    }

    fn changed(&self, at: (i64, i64, i64)) -> bool {
        let mut last = self.last.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        last.replace(at) != Some(at)
    }

    fn emit(&self, slides: &[Value]) {
        let (index, step) = *self.pos.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let clicks = self.clicks(slides, index);
        if !self.changed((index, step, clicks)) {
            return;
        }
        let ev = position(&self.deck_id, index, step, clicks);
        if self.shared.with(|i| i.move_delay_ms) > 0 {
            let shared = self.shared.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(5));
                shared.emit(ev);
            });
        } else {
            self.shared.emit(ev);
        }
    }

    /// Back on a slide with an automatic animation: true when it only rewound it. The helper
    /// writes that report before its reply, so it is delivered on this thread.
    fn rewind(&self) -> bool {
        let auto = self.shared.with(|i| i.automatic.get(&self.deck_id).cloned());
        let Some((indexes, stuck)) = auto else {
            return false;
        };
        let at = {
            let mut p = self.pos.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            if !indexes.contains(&p.0) || !(p.1 == 0 || (stuck && p.1 == -1)) {
                return false;
            }
            p.1 = -1;
            p.0
        };
        if self.changed((at, -1, 0)) {
            self.shared.emit(position(&self.deck_id, at, -1, 0));
        }
        true
    }

    fn reached(&self) -> Option<(i64, i64)> {
        Some(*self.pos.lock().unwrap_or_else(std::sync::PoisonError::into_inner))
    }

    fn move_wait(&self) {
        let ms = self.shared.with(|i| i.move_delay_ms.max(i.slow_move_ms));
        if ms > 0 {
            std::thread::sleep(Duration::from_millis(ms));
        }
    }
}

impl EngineSession for FakeSession {
    fn deck_id(&self) -> &str {
        &self.deck_id
    }

    fn window_id(&self) -> Option<&str> {
        Some(&self.window_id)
    }

    fn capture_id(&self) -> Option<Option<String>> {
        self.shared.with(|i| i.no_mirror.contains(&self.deck_id)).then_some(None)
    }

    fn next(&self) -> Result<Option<(i64, i64)>, String> {
        self.guard(format!("next:{}", self.deck_id))?;
        self.move_wait();
        if self.shared.with(|i| i.running.remove(&self.deck_id)) {
            return Ok(self.reached());
        }
        let slides = self.slides();
        {
            let mut p = self.pos.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            if p.1 < self.clicks(&slides, p.0) {
                p.1 += 1;
            } else {
                let mut i = p.0 + 1;
                let n = i64::try_from(slides.len()).unwrap_or(i64::MAX);
                while i < n && !Self::shown(&slides, i) {
                    i += 1;
                }
                if i < n {
                    *p = (i, 0);
                }
            }
        }
        self.emit(&slides);
        Ok(self.reached())
    }

    fn prev(&self) -> Result<Option<(i64, i64)>, String> {
        self.guard(format!("prev:{}", self.deck_id))?;
        self.move_wait();
        if self.rewind() {
            return Ok(self.reached());
        }
        let slides = self.slides();
        {
            let mut p = self.pos.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            if p.1 > 0 {
                p.1 -= 1;
            } else {
                let mut i = p.0 - 1;
                while i >= 0 && !Self::shown(&slides, i) {
                    i -= 1;
                }
                if i >= 0 {
                    *p = (i, self.clicks(&slides, i));
                }
            }
        }
        self.emit(&slides);
        Ok(self.reached())
    }

    fn goto(&self, index: i64) -> Result<(), String> {
        self.guard(format!("goto:{}:{}", self.deck_id, index))?;
        self.move_wait();
        let slides = self.slides();
        *self.pos.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = (index, 0);
        self.emit(&slides);
        Ok(())
    }

    fn close(&self) -> Result<(), String> {
        let hung = self.shared.with(|i| {
            i.calls.push(format!("close:{}", self.deck_id));
            i.hung
        });
        if hung {
            never::<()>();
        }
        self.shared.with(|i| i.live.remove(&self.deck_id));
        Ok(())
    }
}

/// Window ids are decimal handles like the bridge's HWNDs; stable per deck.
fn fake_window_id(deck_id: &str) -> String {
    static IDS: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let mut ids = IDS.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let at = ids.iter().position(|d| d == deck_id).unwrap_or_else(|| {
        ids.push(deck_id.to_string());
        ids.len() - 1
    });
    (1000 + at).to_string()
}

impl SlideShowEngine for FakeEngine {
    fn open(&self, deck_id: &str, file: &str, canvas: Size) -> Result<Arc<dyn EngineSession>, String> {
        let (hung, crashed) = self.shared.with(|i| {
            i.calls.push(format!("open:{deck_id}"));
            i.opens.push((deck_id.to_string(), file.to_string(), canvas));
            (i.hung, i.crashed)
        });
        if hung {
            never::<()>();
        }
        if crashed {
            return Err("engine crashed".into());
        }
        let delay = self.shared.with(|i| {
            i.live.insert(deck_id.to_string());
            i.no_mirror.remove(deck_id);
            i.max_open = i.max_open.max(i.live.len());
            i.ready_delay_ms
        });
        if delay > 0 {
            std::thread::sleep(Duration::from_millis(delay));
        }
        Ok(Arc::new(FakeSession {
            deck_id: deck_id.to_string(),
            window_id: fake_window_id(deck_id),
            shared: self.shared.clone(),
            pos: Mutex::new((0, 0)),
            last: Mutex::new(None),
        }))
    }

    fn subscribe(&self, sink: Sink) {
        if let Ok(mut s) = self.shared.sinks.lock() {
            s.push(sink);
        }
    }

    fn ping(&self) -> Result<(), String> {
        if self.shared.with(|i| i.hung) {
            never::<()>();
        }
        Ok(())
    }

    fn edit(&self, file: &str) -> Result<(), String> {
        let (hung, crashed) = self.shared.with(|i| {
            i.calls.push("edit".into());
            (i.hung, i.crashed)
        });
        if hung {
            never::<()>();
        }
        if crashed {
            return Err("engine crashed".into());
        }
        self.shared.with(|i| i.edits.push(file.to_string()));
        Ok(())
    }

    fn shutdown(&self) -> Result<(), String> {
        let hangs = self.shared.with(|i| {
            i.shutdowns += 1;
            i.hung = false;
            i.crashed = false;
            i.live.clear();
            std::mem::take(&mut i.shutdown_hangs)
        });
        if hangs {
            never::<()>();
        }
        Ok(())
    }
}
