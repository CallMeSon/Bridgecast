//! Keeps the native slideshow sessions (live deck + next native deck, at most 2), drives the
//! engine from state changes and reports the engine position back. The engine position wins over
//! reducer state. Port of `src/main/slideshow/manager.ts`.
//!
//! Threads: one manager thread owns the events and the timers, one drive thread runs the engine
//! moves one after the other (the JS `chain`), and every engine call runs on a short helper thread
//! with a time limit. Nothing here holds a lock while it calls the engine or `ManagerDeps`.

use super::{EngineEvent, EnginePosition, EngineSession, Size, SlideShowEngine};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// Live deck + the next native deck.
const MAX_SESSIONS: usize = 2;
/// Farther than this in show order, the engine jumps (goto) instead of stepping.
const MAX_WALK: i64 = 8;

pub const MIRROR_CAPTURE_FAILED: &str =
    "PowerPoint can't be captured without the pointer on this PC. The output shows the slide images.";

#[derive(Clone, Copy, Debug)]
pub struct Timing {
    pub heartbeat: Duration,
    pub hang: Duration,
    pub retry: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            heartbeat: Duration::from_millis(1000),
            hang: Duration::from_millis(3000),
            retry: Duration::from_millis(3000),
        }
    }
}

/// What the manager needs to know about the app, read fresh each time.
#[derive(Clone, Debug)]
pub struct Snapshot {
    pub program: Value,
    pub decks: Vec<Value>,
    pub canvas: Size,
}

/// The app side of the manager. `snapshot` and `dispatch` lock the app state, so the manager
/// never calls them while it holds one of its own locks.
pub trait ManagerDeps: Send + Sync {
    fn snapshot(&self) -> Snapshot;
    fn dispatch(&self, action: Value);
    /// Path of the deck's PowerPoint file.
    fn file_of(&self, deck_id: &str) -> String;
    /// Primary screen in physical pixels: a show window is never made larger.
    fn screen_size(&self) -> Size;
    /// Session readiness may have changed (the caller compares).
    fn status_changed(&self);
}

struct Entry {
    id: u64,
    canvas: Size,
    session: Option<Arc<dyn EngineSession>>,
    closing: bool,
    /// Where the engine is in this deck (after open: the first slide).
    pos: Option<(i64, i64)>,
    /// A fresh session starts on its first slide. Until the first drive has brought it to the
    /// wanted position its engine positions are only recorded, not dispatched.
    settling: bool,
}

#[derive(Default)]
struct Inner {
    entries: HashMap<String, Entry>,
    /// nativeFallback was dispatched for these decks and not yet resumed.
    fallen: HashSet<String>,
    down: bool,
    /// Decks whose open failed or errored; not reopened until the retry timer fires.
    blocked: HashSet<String>,
    /// Last open error logged per deck: the same failure comes back every retry.
    open_errors: HashMap<String, String>,
    last_ok: Option<Instant>,
    ping_in_flight: bool,
    retry_at: Option<Instant>,
    /// Bumped when the engine goes down; work from an older generation is abandoned.
    epoch: u64,
    /// Decks whose file is being replaced: no session is opened for them until `resume`.
    held: HashSet<String>,
    /// Decks whose DWM and WGC mirrors both failed on open.
    mirror_failed: HashSet<String>,
    /// Callers of `suspend` waiting for a deck's session to be gone.
    gone_waiters: HashMap<String, Vec<Sender<()>>>,
    disposed: bool,
    next_entry: u64,
}

impl Inner {
    fn notify_gone(&mut self, deck_id: &str) {
        self.mirror_failed.remove(deck_id);
        if let Some(waiters) = self.gone_waiters.remove(deck_id) {
            for w in waiters {
                let _ = w.send(());
            }
        }
    }

    fn is_ready(&self, can_capture: bool, deck_id: &str) -> bool {
        can_capture
            && self
                .entries
                .get(deck_id)
                .is_some_and(|e| e.session.is_some() && !e.closing)
            && !self.down
            && !self.fallen.contains(deck_id)
    }
}

#[derive(Clone)]
struct WindowInfo {
    window_id: String,
    capture_id: Option<Option<String>>,
    show: Size,
}

/// What the app reads without asking the manager thread (the engine gate runs inside a dispatch).
#[derive(Default)]
struct Published {
    ready: HashSet<String>,
    open: HashSet<String>,
    fallen: HashSet<String>,
    mirror_failed: bool,
    /// Open shows that have not reached the slide on air yet.
    moving: HashSet<String>,
    windows: HashMap<String, WindowInfo>,
}

enum Msg {
    Sync,
    Engine(EngineEvent),
    /// Answered once every message before it is handled.
    Drain(Sender<()>),
    OpenDone {
        deck_id: String,
        entry: u64,
        result: Result<Arc<dyn EngineSession>, String>,
    },
    CloseDone {
        deck_id: String,
        entry: u64,
    },
    ShutdownDone {
        epoch: u64,
    },
    Pong {
        epoch: u64,
        ok: bool,
    },
    ResumeNative(String),
    Suspend {
        deck_id: String,
        gone: Sender<()>,
    },
    Resume(String),
    Dispose,
}

struct DriveJob {
    deck_id: String,
    epoch: u64,
}

struct Core {
    engine: Arc<dyn SlideShowEngine>,
    deps: Arc<dyn ManagerDeps>,
    can_capture: bool,
    timing: Timing,
    inner: Mutex<Inner>,
    published: Mutex<Published>,
    tx: Sender<Msg>,
    drive_tx: Sender<DriveJob>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn same_size(a: Size, b: Size) -> bool {
    a.width == b.width && a.height == b.height
}

fn shown_of(program: &Value) -> Option<(String, i64, i64, String)> {
    let s = program.get("shown")?;
    if s.is_null() {
        return None;
    }
    Some((
        s["deckId"].as_str()?.to_string(),
        s["index"].as_i64().unwrap_or(0),
        s["step"].as_i64().unwrap_or(0),
        s["playback"].as_str().unwrap_or("").to_string(),
    ))
}

fn is_native(d: &Value) -> bool {
    playback_rs::port::playback_of(d.clone()).is_ok_and(|p| p == "native")
}

fn deck_slides(decks: &[Value], deck_id: &str) -> Vec<Value> {
    decks
        .iter()
        .find(|d| d["id"].as_str() == Some(deck_id))
        .and_then(|d| d["slides"].as_array().cloned())
        .unwrap_or_default()
}

fn live_native(snap: &Snapshot) -> Option<String> {
    let (id, ..) = shown_of(&snap.program)?;
    let d = snap.decks.iter().find(|d| d["id"].as_str() == Some(id.as_str()))?;
    is_native(d).then_some(id)
}

fn wanted_decks(snap: &Snapshot) -> Vec<String> {
    let anchor = live_native(snap).or_else(|| snap.program["deckId"].as_str().map(str::to_string));
    let Some(at) = anchor
        .as_deref()
        .and_then(|a| snap.decks.iter().position(|d| d["id"].as_str() == Some(a)))
    else {
        return Vec::new();
    };
    let mut out = Vec::new();
    if is_native(&snap.decks[at])
        && let Some(id) = snap.decks[at]["id"].as_str()
    {
        out.push(id.to_string());
    }
    if let Some(id) = snap.decks[at + 1..]
        .iter()
        .find(|d| is_native(d))
        .and_then(|d| d["id"].as_str())
    {
        out.push(id.to_string());
    }
    out.truncate(MAX_SESSIONS);
    out
}

fn show_size(snap: &Snapshot, deck_id: &str, screen: Size) -> Size {
    let deck = snap
        .decks
        .iter()
        .find(|d| d["id"].as_str() == Some(deck_id))
        .cloned();
    let canvas = json!({ "width": snap.canvas.width, "height": snap.canvas.height });
    let screen = json!({ "width": screen.width, "height": screen.height });
    canvas_rs::port::slide_show_size(canvas, deck, screen)
        .ok()
        .and_then(|v| Some((v["width"].as_f64()?, v["height"].as_f64()?)))
        .map_or(snap.canvas, |(w, h)| Size {
            width: w.round() as i64,
            height: h.round() as i64,
        })
}

impl Core {
    fn mutate<R>(&self, f: impl FnOnce(&mut Inner) -> R) -> R {
        let mut g = lock(&self.inner);
        let r = f(&mut g);
        let mut p = lock(&self.published);
        p.ready = g
            .entries
            .keys()
            .filter(|id| g.is_ready(self.can_capture, id))
            .cloned()
            .collect();
        p.open = g
            .entries
            .iter()
            .filter(|(_, e)| self.can_capture && e.session.is_some() && !e.closing && !g.down)
            .map(|(id, _)| id.clone())
            .collect();
        p.fallen = g.fallen.clone();
        p.mirror_failed = !g.mirror_failed.is_empty();
        p.moving = g
            .entries
            .iter()
            .filter(|(_, e)| e.settling && e.session.is_some() && !e.closing)
            .map(|(id, _)| id.clone())
            .collect();
        p.windows = g
            .entries
            .iter()
            .filter_map(|(id, e)| {
                let s = e.session.as_ref().filter(|_| !e.closing)?;
                let window_id = s.window_id()?;
                Some((
                    id.clone(),
                    WindowInfo {
                        window_id: window_id.to_string(),
                        capture_id: s.capture_id(),
                        show: e.canvas,
                    },
                ))
            })
            .collect();
        r
    }

    fn read<R>(&self, f: impl FnOnce(&Inner) -> R) -> R {
        f(&lock(&self.inner))
    }

    fn epoch(&self) -> u64 {
        self.read(|i| i.epoch)
    }

    /// Runs an engine call on its own thread; a call that does not return in time is an error.
    fn call<T: Send + 'static>(
        &self,
        f: impl FnOnce() -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(f());
        });
        rx.recv_timeout(self.timing.hang)
            .unwrap_or_else(|_| Err("engine call timed out".into()))
    }

    /// An engine move from the drive thread. Its reports are sent before its reply but queue for
    /// the manager thread, so they are waited for: the position read next is the current one.
    fn move_call<T: Send + 'static>(
        &self,
        f: impl FnOnce() -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let reached = self.call(f)?;
        let (tx, rx) = mpsc::channel();
        let _ = self.tx.send(Msg::Drain(tx));
        let _ = rx.recv_timeout(self.timing.hang);
        Ok(reached)
    }

    fn notify_status(&self) {
        self.deps.status_changed();
    }

    fn live(&self) -> Option<String> {
        live_native(&self.deps.snapshot())
    }

    fn fall_back(&self, deck_id: &str) {
        self.mutate(|i| i.fallen.insert(deck_id.to_string()));
        self.deps
            .dispatch(json!({ "type": "nativeFallback", "deckId": deck_id }));
    }

    /// Brings sessions and the engine position in line with the state.
    fn sync(&self) {
        if self.read(|i| i.disposed) {
            return;
        }
        let snap = self.deps.snapshot();
        let live = live_native(&snap);
        let wanted = wanted_decks(&snap);
        let screen = self.deps.screen_size();
        let mut to_close: Vec<(String, u64, Arc<dyn EngineSession>)> = Vec::new();
        let mut to_open: Vec<(String, u64, Size)> = Vec::new();
        self.mutate(|i| {
            // A fallback only lasts while its deck is on air.
            i.fallen.retain(|id| Some(id.as_str()) == live.as_deref());
            let ids: Vec<String> = i.entries.keys().cloned().collect();
            for id in ids {
                let keep = wanted.contains(&id) && !i.held.contains(&id);
                let size = show_size(&snap, &id, screen);
                let Some(e) = i.entries.get_mut(&id) else { continue };
                let stale = live.as_deref() != Some(id.as_str()) && !same_size(e.canvas, size);
                if !e.closing && (!keep || stale) {
                    e.closing = true;
                    // else: the open is still pending; it closes the session when it resolves
                    if let Some(s) = &e.session {
                        to_close.push((id.clone(), e.id, s.clone()));
                    }
                }
            }
            if !i.down && self.can_capture {
                for id in &wanted {
                    if i.entries.contains_key(id) || i.blocked.contains(id) || i.held.contains(id) {
                        continue;
                    }
                    if i.entries.len() >= MAX_SESSIONS {
                        break; // wait for a close to finish
                    }
                    let size = show_size(&snap, id, screen);
                    i.next_entry += 1;
                    let eid = i.next_entry;
                    i.entries.insert(
                        id.clone(),
                        Entry {
                            id: eid,
                            canvas: size,
                            session: None,
                            closing: false,
                            pos: None,
                            settling: true,
                        },
                    );
                    to_open.push((id.clone(), eid, size));
                }
            }
        });
        for (deck_id, entry, session) in to_close {
            self.finish_close(deck_id, entry, session);
        }
        for (deck_id, entry, size) in to_open {
            self.open_entry(deck_id, entry, size);
        }
        if let Some(live) = live {
            self.drive(&live);
        }
        self.notify_status();
    }

    fn open_entry(&self, deck_id: String, entry: u64, size: Size) {
        let engine = self.engine.clone();
        let deps = self.deps.clone();
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let file = deps.file_of(&deck_id);
            let result = engine.open(&deck_id, &file, size);
            let _ = tx.send(Msg::OpenDone {
                deck_id,
                entry,
                result,
            });
        });
    }

    fn finish_close(&self, deck_id: String, entry: u64, session: Arc<dyn EngineSession>) {
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let _ = session.close();
            let _ = tx.send(Msg::CloseDone { deck_id, entry });
        });
    }

    fn on_open_done(
        &self,
        deck_id: String,
        entry: u64,
        result: Result<Arc<dyn EngineSession>, String>,
    ) {
        let current = self.read(|i| i.entries.get(&deck_id).map(|e| e.id));
        if current != Some(entry) {
            if let Ok(session) = result {
                std::thread::spawn(move || {
                    let _ = session.close(); // engine restarted meanwhile
                });
            }
            return;
        }
        match result {
            Ok(session) => {
                let closing = self.mutate(|i| {
                    i.open_errors.remove(&deck_id);
                    if session.capture_id() != Some(None) {
                        i.mirror_failed.remove(&deck_id);
                    }
                    let Some(e) = i.entries.get_mut(&deck_id) else { return false };
                    e.session = Some(session.clone());
                    e.pos = Some((0, 0));
                    e.closing
                });
                if closing {
                    self.finish_close(deck_id, entry, session);
                } else {
                    self.after_open(&deck_id);
                }
            }
            Err(message) => {
                let first = self.mutate(|i| {
                    let first = i.open_errors.get(&deck_id) != Some(&message);
                    if first {
                        i.open_errors.insert(deck_id.clone(), message.clone());
                    }
                    i.entries.remove(&deck_id);
                    i.notify_gone(&deck_id);
                    i.blocked.insert(deck_id.clone());
                    first
                });
                if first {
                    eprintln!("[slideshow] open failed: {deck_id} {message}");
                }
                if self.live().as_deref() == Some(deck_id.as_str()) {
                    self.fall_back(&deck_id);
                }
                self.schedule_retry();
                self.notify_status();
            }
        }
    }

    fn after_open(&self, deck_id: &str) {
        if self.read(|i| i.disposed) {
            return;
        }
        let snap = self.deps.snapshot();
        let live = live_native(&snap);
        let images = shown_of(&snap.program).is_some_and(|(_, _, _, p)| p == "images");
        let fallen = self.read(|i| i.fallen.contains(deck_id));
        if live.as_deref() == Some(deck_id) && (fallen || images) {
            // Taken before the session was ready, or fell back: native again. Clear the
            // fallback first, the reducer asks `ready`.
            self.mutate(|i| i.fallen.remove(deck_id));
            self.deps
                .dispatch(json!({ "type": "resumeNative", "deckId": deck_id }));
        }
        self.sync();
    }

    fn on_close_done(&self, deck_id: &str, entry: u64) {
        self.mutate(|i| {
            if i.entries.get(deck_id).map(|e| e.id) == Some(entry) {
                i.entries.remove(deck_id);
                i.notify_gone(deck_id);
            }
        });
        self.sync();
    }

    fn schedule_retry(&self) {
        let retry = self.timing.retry;
        self.mutate(|i| {
            if i.retry_at.is_none() && !i.disposed {
                i.retry_at = Some(Instant::now() + retry);
            }
        });
    }

    fn fail_deck(&self, deck_id: &str) {
        let session = self.mutate(|i| {
            i.blocked.insert(deck_id.to_string());
            let e = i.entries.remove(deck_id);
            if e.is_some() {
                i.notify_gone(deck_id);
            }
            e.and_then(|e| e.session)
        });
        if let Some(session) = session {
            // Do not leak the window: a retry opens a fresh session.
            let _ = self.call(move || session.close());
        }
        if self.live().as_deref() == Some(deck_id) {
            self.fall_back(deck_id);
        }
        self.schedule_retry();
        self.notify_status();
    }

    /// Engine hung or died: images take over, restart in the background.
    fn engine_down(&self) {
        let live = self.live();
        let Some((epoch, live_down)) = self.mutate(|i| {
            if i.down || i.disposed {
                return None;
            }
            i.down = true;
            i.epoch += 1;
            i.ping_in_flight = false;
            let gone: Vec<String> = i.entries.keys().cloned().collect();
            i.entries.clear();
            i.mirror_failed.clear();
            for id in &gone {
                i.notify_gone(id);
            }
            Some((i.epoch, live.clone()))
        }) else {
            return;
        };
        if let Some(live) = live_down {
            self.fall_back(&live);
        }
        self.notify_status();
        // A hung shutdown must not keep the engine down forever.
        let engine = self.engine.clone();
        let tx = self.tx.clone();
        let hang = self.timing.hang;
        std::thread::spawn(move || {
            let (done_tx, done_rx) = mpsc::channel();
            std::thread::spawn(move || {
                let _ = done_tx.send(engine.shutdown());
            });
            let _ = done_rx.recv_timeout(hang);
            let _ = tx.send(Msg::ShutdownDone { epoch });
        });
    }

    fn restarted(&self) {
        let empty = self.mutate(|i| {
            if i.disposed {
                return None;
            }
            i.down = false;
            i.last_ok = Some(Instant::now());
            Some(())
        });
        if empty.is_none() {
            return;
        }
        self.sync();
        if self.read(|i| i.entries.is_empty()) {
            self.schedule_retry();
        }
    }

    fn tick(&self) {
        let now = Instant::now();
        let hang = self.timing.hang;
        enum Act {
            Nothing,
            Ping(u64),
        }
        let (ping, down) = self.mutate(|i| {
            if i.down || i.entries.is_empty() {
                i.last_ok = Some(now);
                return (Act::Nothing, false);
            }
            let ping = if i.ping_in_flight {
                Act::Nothing
            } else {
                i.ping_in_flight = true;
                Act::Ping(i.epoch)
            };
            let hung = i.last_ok.is_some_and(|t| now.duration_since(t) >= hang);
            (ping, hung)
        });
        if let Act::Ping(epoch) = ping {
            let engine = self.engine.clone();
            let tx = self.tx.clone();
            std::thread::spawn(move || {
                let (done_tx, done_rx) = mpsc::channel();
                std::thread::spawn(move || {
                    let _ = done_tx.send(engine.ping());
                });
                let ok = done_rx.recv_timeout(hang).is_ok_and(|r| r.is_ok());
                let _ = tx.send(Msg::Pong { epoch, ok });
            });
        }
        if down {
            self.engine_down();
        }
    }

    fn on_pong(&self, epoch: u64, ok: bool) {
        self.mutate(|i| {
            if epoch == i.epoch {
                if ok {
                    i.last_ok = Some(Instant::now());
                }
                i.ping_in_flight = false;
            }
        });
    }

    fn on_position(&self, deck_id: &str, index: i64, step: i64) {
        if self.read(|i| i.disposed) {
            return;
        }
        let settling = self.mutate(|i| {
            i.entries.get_mut(deck_id).map(|e| {
                e.pos = Some((index, step));
                e.settling
            })
        });
        if settling == Some(true) {
            return;
        }
        let snap = self.deps.snapshot();
        if shown_of(&snap.program)
            .is_some_and(|(id, _, _, playback)| id == deck_id && playback == "native")
        {
            self.deps.dispatch(json!({
                "type": "enginePosition", "deckId": deck_id, "index": index, "step": step
            }));
        }
    }

    fn on_engine_event(&self, ev: EngineEvent) {
        match ev {
            EngineEvent::Position(EnginePosition {
                deck_id,
                index,
                step,
                ..
            }) => self.on_position(&deck_id, index, step),
            EngineEvent::Error { deck_id, .. } => {
                if let Some(id) = deck_id {
                    self.fail_deck(&id);
                }
            }
            EngineEvent::Exited => self.engine_down(),
            EngineEvent::MirrorFailed(deck_id) => {
                let changed = self.mutate(|i| {
                    if i.entries.get(&deck_id).is_some_and(|e| !e.closing) {
                        i.mirror_failed.insert(deck_id.clone());
                        true
                    } else {
                        false
                    }
                });
                if changed {
                    self.notify_status();
                }
            }
        }
    }

    fn resume_native(&self, deck_id: &str) {
        if !self.read(|i| {
            self.can_capture
                && i.entries
                    .get(deck_id)
                    .is_some_and(|e| e.session.is_some() && !e.closing)
                && !i.down
        }) {
            return;
        }
        self.mutate(|i| i.fallen.remove(deck_id));
        self.deps
            .dispatch(json!({ "type": "resumeNative", "deckId": deck_id }));
        self.sync();
    }

    fn suspend(&self, deck_id: &str, gone: Sender<()>) {
        self.mutate(|i| i.held.insert(deck_id.to_string()));
        let live = self.live();
        if live.as_deref() == Some(deck_id) && !self.read(|i| i.fallen.contains(deck_id)) {
            self.fall_back(deck_id);
        }
        self.sync();
        self.mutate(|i| {
            if i.entries.contains_key(deck_id) {
                i.gone_waiters
                    .entry(deck_id.to_string())
                    .or_default()
                    .push(gone);
            } else {
                let _ = gone.send(());
            }
        });
    }

    fn resume(&self, deck_id: &str) {
        self.mutate(|i| {
            i.held.remove(deck_id);
            i.blocked.remove(deck_id);
        });
        self.sync();
    }

    fn drive(&self, deck_id: &str) {
        let _ = self.drive_tx.send(DriveJob {
            deck_id: deck_id.to_string(),
            epoch: self.epoch(),
        });
    }

    fn walkable(slides: &Value, from: (i64, i64), want: (i64, i64)) -> Result<Option<i64>, String> {
        let n = walk_rs::port::walk_steps(
            slides.clone(),
            json!({ "index": from.0, "step": from.1 }),
            json!({ "index": want.0, "step": want.1 }),
            MAX_WALK as f64,
        )?;
        let Some(n) = n else { return Ok(None) };
        let n = n as i64;
        if n == 0 {
            return Ok(Some(0));
        }
        Ok((from.0 == want.0 || want.1 > 0 || n.abs() == 1).then_some(n))
    }

    /// Moves the engine to the position of the live slide. Every engine call is bounded; a hung
    /// one is left to the heartbeat and abandoned.
    fn drive_now(&self, deck_id: &str, epoch: u64, walked: bool) -> Result<(), String> {
        crate::press_trace::mark("drive_start", deck_id);
        let snap = self.deps.snapshot();
        let Some((shown_deck, s_index, s_step, playback)) = shown_of(&snap.program) else {
            return Ok(());
        };
        if shown_deck != deck_id || playback != "native" {
            return Ok(());
        }
        let Some((eid, session, pos, settling)) = self.read(|i| {
            let e = i.entries.get(deck_id)?;
            let session = e.session.clone().filter(|_| !e.closing)?;
            let pos = e.pos?;
            i.is_ready(self.can_capture, deck_id)
                .then_some((e.id, session, pos, e.settling))
        }) else {
            return Ok(());
        };
        let slides = deck_slides(&snap.decks, deck_id);
        let clicks = |i: i64| -> i64 {
            usize::try_from(i)
                .ok()
                .and_then(|u| slides.get(u))
                .and_then(|s| s["clicks"].as_i64())
                .unwrap_or(0)
        };
        // The reducer clamps steps to the slide's clicks; an engine that runs more animations
        // than the deck knows about must not be pulled back to the clamp.
        // Step -1 (automatic animations not started yet) is step 0 to the operator.
        let cur = (pos.0, pos.1.min(clicks(pos.0)).max(0));
        let to = (s_index, s_step);
        if cur == to {
            let s = session.clone();
            self.call(move || s.start())?;
            self.set_settling(deck_id, eid, false);
            return Ok(());
        }
        let walk_slides = Value::Array(
            slides
                .iter()
                .enumerate()
                .map(|(i, s)| {
                    json!({ "clicks": clicks(i as i64), "hidden": s["hidden"].as_bool() == Some(true) })
                })
                .collect(),
        );
        let first = if walked {
            None
        } else {
            Self::walkable(&walk_slides, cur, to)?
        };
        // A fresh session (restart, resume) jumps: walking would put every slide before it on screen.
        if let Some(first) = first
            && !(settling && first.abs() > 1)
        {
            // Hold the engine's in-between positions back while walking (each would replace the
            // operator's newer target); the engine position is reported once the walk ends.
            self.set_settling(deck_id, eid, true);
            let mut at: Option<(i64, i64)> = Some(cur);
            let key = |p: (i64, i64)| format!("{}:{}", p.0, p.1.min(clicks(p.0)).max(0));
            // Positions our own moves have left.
            let mut passed: HashSet<String> = HashSet::new();
            let walk = (|| -> Result<bool, String> {
                for _ in 0..MAX_WALK * 2 {
                    let Some(here) = at else { break };
                    if epoch != self.epoch() {
                        return Ok(false);
                    }
                    let snap = self.deps.snapshot();
                    let Some((id, li, ls, pb)) = shown_of(&snap.program) else {
                        return Ok(false);
                    };
                    if id != deck_id || pb != "native" {
                        return Ok(false);
                    }
                    if !self.read(|i| {
                        i.entries
                            .get(deck_id)
                            .is_some_and(|e| e.session.is_some() && !e.closing)
                            && i.is_ready(self.can_capture, deck_id)
                    }) {
                        return Ok(false);
                    }
                    let Some(n) = Self::walkable(&walk_slides, here, (li, ls))? else {
                        return Ok(true); // the target left the operator's path: a jump
                    };
                    if n == 0 {
                        return Ok(false);
                    }
                    let dir = if n > 0 { 1 } else { -1 };
                    let s = session.clone();
                    let mut reached =
                        self.move_call(move || if dir > 0 { s.next() } else { s.prev() })?;
                    let pos = || self.read(|i| i.entries.get(deck_id).and_then(|e| e.pos));
                    // Step -1 on the same slide: PowerPoint only rewound its automatic animation.
                    if dir < 0 && here.1 == 0 && pos().is_some_and(|(i, s)| i == here.0 && s < 0) {
                        // Only rewound: the same Back once more leaves the slide.
                        let s = session.clone();
                        reached = self.move_call(move || s.prev())?;
                        // Only a change is reported: without one of another slide the show stayed.
                        if pos().is_some_and(|(i, _)| i == here.0) {
                            at = None; // still there: the engine position wins
                            break;
                        }
                    }
                    passed.insert(key(here));
                    at = walk_rs::port::step_once(
                        walk_slides.clone(),
                        json!({ "index": here.0, "step": here.1 }),
                        json!(dir),
                    )?
                    // The port answers in JS numbers (floats), which `as_i64` rejects.
                    .and_then(|v| Some((v["index"].as_f64()? as i64, v["step"].as_f64()? as i64)))
                    // The engine stands elsewhere: this Next only ended a running animation, or the
                    // slide has clicks the deck does not know. Its position wins.
                    .filter(|next| reached.is_none_or(|r| key(r) == key(*next)));
                }
                Ok(false)
            })();
            let jump = matches!(walk, Ok(true));
            if !jump && walk.is_ok() {
                let newer = at.is_some_and(|a| {
                    shown_of(&self.deps.snapshot().program).is_some_and(|(id, index, step, pb)| {
                        id == deck_id && pb == "native" && (index, step) != a
                    })
                });
                if newer {
                    self.drive(deck_id);
                    return Ok(());
                }
                let report = self.mutate(|i| {
                    let e = i.entries.get_mut(deck_id).filter(|e| e.id == eid)?;
                    e.settling = false;
                    let p = e.pos;
                    // A report still behind our own moves is not news: keep our count until the
                    // real one arrives.
                    match (at, p) {
                        (Some(a), Some(p)) if passed.contains(&key(p)) => {
                            e.pos = Some(a);
                            None
                        }
                        (Some(a), Some(p)) if (p.0, p.1.min(clicks(p.0)).max(0)) == a => None,
                        (_, Some(p)) => Some(p), // the engine position wins once settled
                        _ => None,
                    }
                });
                if let Some((i, s)) = report {
                    self.on_position(deck_id, i, s);
                }
            }
            walk?;
            // The target left the operator's path (a jump): goto below, still settling.
            if jump {
                return self.drive_now(deck_id, epoch, true);
            }
            return Ok(());
        }
        // Hold the reports while moving: this move's own name its target and would replace a
        // press made meanwhile.
        self.set_settling(deck_id, eid, true);
        let s = session.clone();
        self.move_call(move || s.goto(to.0))?;
        let target_changed = || {
            shown_of(&self.deps.snapshot().program).is_some_and(|(id, index, step, pb)| {
                id == deck_id && pb == "native" && (index, step) != to
            })
        };
        // Build the slide up to the wanted step; the engine position still wins afterwards.
        let mut i = 0;
        while i < to.1 && i < clicks(to.0) {
            if epoch != self.epoch() {
                return Ok(());
            }
            if target_changed() {
                break;
            }
            let s = session.clone();
            self.move_call(move || s.next())?;
            i += 1;
        }
        // A newer target has its own drive job queued, which moves on from here; keep `settling`
        // on so no report from this superseded move overwrites it.
        if target_changed() {
            self.drive(deck_id);
            return Ok(());
        }
        let pos = self.mutate(|inner| {
            let e = inner.entries.get_mut(deck_id).filter(|e| e.id == eid)?;
            e.settling = false;
            e.pos
        });
        // Only correct the reducer when the engine landed somewhere other than `to`; calling
        // `on_position` with `to` is a no-op if nothing changed and clobbers a press made just now.
        if let Some((i, s)) = pos
            && (i, s.min(clicks(i)).max(0)) != to
        {
            self.on_position(deck_id, i, s);
        }
        Ok(())
    }

    fn set_settling(&self, deck_id: &str, eid: u64, on: bool) {
        self.mutate(|i| {
            if let Some(e) = i.entries.get_mut(deck_id).filter(|e| e.id == eid) {
                e.settling = on;
            }
        });
    }
}

/// Cloneable handle on the manager.
#[derive(Clone)]
pub struct SlideShowHandle {
    core: Arc<Core>,
}

impl SlideShowHandle {
    pub fn new(
        engine: Arc<dyn SlideShowEngine>,
        deps: Arc<dyn ManagerDeps>,
        can_capture: bool,
        timing: Timing,
    ) -> Self {
        let (tx, rx) = mpsc::channel();
        let (drive_tx, drive_rx) = mpsc::channel();
        let core = Arc::new(Core {
            engine: engine.clone(),
            deps,
            can_capture,
            timing,
            inner: Mutex::new(Inner {
                last_ok: Some(Instant::now()),
                ..Inner::default()
            }),
            published: Mutex::new(Published::default()),
            tx: tx.clone(),
            drive_tx,
        });
        let sink_tx = Mutex::new(tx);
        engine.subscribe(Box::new(move |ev| {
            let _ = lock(&sink_tx).send(Msg::Engine(ev));
        }));
        let c = core.clone();
        std::thread::spawn(move || run_manager(&c, &rx));
        let c = core.clone();
        std::thread::spawn(move || {
            for job in drive_rx {
                if job.epoch == c.epoch()
                    && c.drive_now(&job.deck_id, job.epoch, false).is_err()
                {
                    // A failed move is retried by the next state change; until then the
                    // engine's reports count again.
                    c.mutate(|i| {
                        if let Some(e) = i.entries.get_mut(&job.deck_id) {
                            e.settling = false;
                        }
                    });
                }
            }
        });
        Self { core }
    }

    /// The app state changed: bring the sessions in line with it.
    pub fn sync(&self) {
        let _ = self.core.tx.send(Msg::Sync);
    }

    /// The deck's slideshow is open, the engine is up and no fallback is pending.
    pub fn ready(&self, deck_id: &str) -> bool {
        lock(&self.core.published).ready.contains(deck_id)
    }

    /// The deck's slide show session is open, whether or not the deck fell back.
    pub fn session_open(&self, deck_id: &str) -> bool {
        lock(&self.core.published).open.contains(deck_id)
    }

    /// The engine failed while the deck was on air and the deck has not been resumed.
    pub fn fell_back(&self, deck_id: &str) -> bool {
        lock(&self.core.published).fallen.contains(deck_id)
    }

    /// The operator's Resume PowerPoint: back to the slide show when its session is open.
    pub fn resume_native(&self, deck_id: &str) {
        let _ = self.core.tx.send(Msg::ResumeNative(deck_id.to_string()));
    }

    pub fn window_id(&self, deck_id: &str) -> Option<String> {
        lock(&self.core.published)
            .windows
            .get(deck_id)
            .map(|w| w.window_id.clone())
    }

    /// Window handle to capture for this deck: the mirror on Windows (`None` if the mirror failed).
    pub fn capture_window_id(&self, deck_id: &str) -> Option<String> {
        let p = lock(&self.core.published);
        let w = p.windows.get(deck_id)?;
        match &w.capture_id {
            Some(c) => c.clone(),
            None => Some(w.window_id.clone()),
        }
    }

    /// The show is still on its way to the slide on air: until then its picture is another slide.
    pub fn moving(&self, deck_id: &str) -> bool {
        lock(&self.core.published).moving.contains(deck_id)
    }

    /// Size the deck's slide show window was opened at.
    pub fn show_size(&self, deck_id: &str) -> Option<Size> {
        lock(&self.core.published).windows.get(deck_id).map(|w| w.show)
    }

    /// Operator warning when both DWM thumbnail and WGC mirror failed for an open deck.
    pub fn mirror_warning(&self) -> Option<&'static str> {
        lock(&self.core.published)
            .mirror_failed
            .then_some(MIRROR_CAPTURE_FAILED)
    }

    /// Places the show windows; false when that failed (they stay where they were).
    pub fn set_placement(&self, x: i64, y: i64, live: Option<Value>) -> bool {
        self.core.engine.set_placement(x, y, live).is_ok()
    }

    pub fn set_mirror_at(&self, x: i64, y: i64) {
        let _ = self.core.engine.set_mirror_at(x, y);
    }

    /// Opens the deck's working copy for editing in a normal window.
    pub fn edit(&self, file: &str) -> Result<(), String> {
        let engine = self.core.engine.clone();
        let file = file.to_string();
        self.core.call(move || engine.edit(&file))
    }

    /// Closes the deck's session and keeps it closed (its files are about to be replaced). A deck
    /// on air falls back to images meanwhile; `resume` brings the slide show back. Never call this
    /// with the app state locked: the manager reads that state to answer.
    pub fn suspend(&self, deck_id: &str) {
        let (gone, wait) = mpsc::channel();
        let _ = self.core.tx.send(Msg::Suspend {
            deck_id: deck_id.to_string(),
            gone,
        });
        // A hung engine is left to the heartbeat; the files are replaced anyway.
        let _ = wait.recv_timeout(self.core.timing.hang);
    }

    /// The deck's files are replaced (or kept): sessions may open for it again.
    pub fn resume(&self, deck_id: &str) {
        let _ = self.core.tx.send(Msg::Resume(deck_id.to_string()));
    }

    /// The slideshow status the operator sees (`SlideshowStatus` in `src/shared/ipc.ts`).
    pub fn status(&self, decks: &[Value], helper_error: Option<String>, engine: &str) -> Value {
        let mut states = serde_json::Map::new();
        let mut resumable = Vec::new();
        for d in decks.iter().filter(|d| is_native(d)) {
            let Some(id) = d["id"].as_str() else { continue };
            let fell = self.fell_back(id);
            let state = if fell {
                "fallback"
            } else if self.ready(id) {
                "ready"
            } else {
                "opening"
            };
            if fell && self.session_open(id) {
                resumable.push(json!(id));
            }
            states.insert(id.to_string(), json!(state));
        }
        json!({
            "decks": states,
            "resumable": resumable,
            "helperError": helper_error,
            "mirrorWarning": self.mirror_warning(),
            "engine": engine
        })
    }

    /// Stops the manager and the engine process (app quit).
    pub fn shutdown(&self) {
        let _ = self.core.tx.send(Msg::Dispose);
        let engine = self.core.engine.clone();
        let _ = self.core.call(move || engine.shutdown());
    }
}

fn run_manager(core: &Arc<Core>, rx: &Receiver<Msg>) {
    let mut next_beat = Instant::now() + core.timing.heartbeat;
    loop {
        let retry_at = core.read(|i| i.retry_at);
        let wake = retry_at.map_or(next_beat, |r| r.min(next_beat));
        let wait = wake.saturating_duration_since(Instant::now());
        match rx.recv_timeout(wait) {
            Ok(Msg::Dispose) => {
                core.mutate(|i| i.disposed = true);
                return;
            }
            Ok(msg) => handle(core, msg),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => return,
        }
        let now = Instant::now();
        if now >= next_beat {
            next_beat = now + core.timing.heartbeat;
            core.tick();
        }
        let fire = core.mutate(|i| match i.retry_at {
            Some(t) if now >= t && !i.disposed => {
                i.retry_at = None;
                i.blocked.clear();
                true
            }
            _ => false,
        });
        if fire {
            core.sync();
        }
    }
}

fn handle(core: &Arc<Core>, msg: Msg) {
    match msg {
        Msg::Sync => core.sync(),
        Msg::Engine(ev) => core.on_engine_event(ev),
        Msg::Drain(done) => {
            let _ = done.send(());
        }
        Msg::OpenDone {
            deck_id,
            entry,
            result,
        } => core.on_open_done(deck_id, entry, result),
        Msg::CloseDone { deck_id, entry } => core.on_close_done(&deck_id, entry),
        Msg::ShutdownDone { epoch } => {
            if core.epoch() == epoch {
                core.restarted();
            }
        }
        Msg::Pong { epoch, ok } => core.on_pong(epoch, ok),
        Msg::ResumeNative(id) => core.resume_native(&id),
        Msg::Suspend { deck_id, gone } => core.suspend(&deck_id, gone),
        Msg::Resume(id) => core.resume(&id),
        Msg::Dispose => {}
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::super::fake::FakeEngine;
    use super::*;
    use std::sync::OnceLock;

    pub(in crate::slideshow) fn deck(id: &str, playback: &str, clicks: &[i64]) -> Value {
        json!({
            "id": id, "name": id,
            "source": if playback == "native" { "pptx" } else { "pdf" },
            "width": 1920, "height": 1080, "playback": playback,
            "slides": clicks.iter().enumerate().map(|(i, c)| json!({
                "file": format!("{id}-{i}.png"), "notes": "", "clicks": c
            })).collect::<Vec<_>>()
        })
    }

    /// A tiny app: the Program reducer with the engine gate, like `AppState.dispatch`.
    pub(in crate::slideshow) struct TestApp {
        program: Mutex<Value>,
        pub(in crate::slideshow) decks: Vec<Value>,
        pub(in crate::slideshow) handle: OnceLock<SlideShowHandle>,
        dispatched: Mutex<Vec<String>>,
        /// Every label Program showed, without repeats.
        pub(in crate::slideshow) seen: Mutex<Vec<String>>,
    }

    impl TestApp {
        pub(in crate::slideshow) fn new(decks: Vec<Value>) -> Self {
            Self {
                program: Mutex::new(crate::state::initial_program_state(false)),
                decks,
                handle: OnceLock::new(),
                dispatched: Mutex::new(Vec::new()),
                seen: Mutex::new(Vec::new()),
            }
        }
        pub(in crate::slideshow) fn go(&self, action: Value) {
            self.dispatch(action);
        }
        fn program(&self) -> Value {
            lock(&self.program).clone()
        }
        pub(in crate::slideshow) fn shown(&self) -> Value {
            self.program()["shown"].clone()
        }
        /// `index:step` on Program.
        pub(in crate::slideshow) fn label(&self) -> String {
            let s = self.shown();
            format!("{}:{}", s["index"], s["step"].as_i64().unwrap_or(0))
        }
    }

    impl ManagerDeps for TestApp {
        fn snapshot(&self) -> Snapshot {
            Snapshot {
                program: self.program(),
                decks: self.decks.clone(),
                canvas: Size {
                    width: 1920,
                    height: 1080,
                },
            }
        }
        fn dispatch(&self, action: Value) {
            let ty = action["type"].as_str().unwrap_or("").to_string();
            lock(&self.dispatched).push(ty.clone());
            let cur = self.program();
            let Ok(mut next) = program_rs::port::reduce(
                cur.clone(),
                action,
                Value::Array(self.decks.clone()),
                json!([]),
                json!(0.0),
            ) else {
                return;
            };
            if program_rs::js::is_undefined(&next) {
                return;
            }
            if let Some(nat) = next.get("shown").filter(|v| v.is_object()).cloned()
                && nat["playback"] == "native"
                && Some(&nat) != cur.get("shown")
                && ty != "enginePosition"
                && !nat["deckId"]
                    .as_str()
                    .is_some_and(|id| self.handle.get().is_some_and(|h| h.ready(id)))
            {
                if ty == "resumeNative" {
                    return;
                }
                program_rs::port::play_as_images(&cur, &mut next);
            }
            *lock(&self.program) = next;
            let label = self.label();
            let mut seen = lock(&self.seen);
            if seen.last() != Some(&label) {
                seen.push(label);
            }
            drop(seen);
            if let Some(h) = self.handle.get() {
                h.sync();
            }
        }
        fn file_of(&self, deck_id: &str) -> String {
            format!("{deck_id}.pptx")
        }
        fn screen_size(&self) -> Size {
            Size {
                width: 1920,
                height: 1080,
            }
        }
        fn status_changed(&self) {}
    }

    fn timing() -> Timing {
        Timing {
            heartbeat: Duration::from_millis(40),
            hang: Duration::from_millis(200),
            retry: Duration::from_millis(150),
        }
    }

    struct Rig {
        app: Arc<TestApp>,
        engine: FakeEngine,
        handle: SlideShowHandle,
    }

    fn rig() -> Rig {
        rig_with(vec![
            deck("a", "native", &[2, 0, 1]),
            deck("b", "native", &[0, 0]),
            deck("img", "images", &[0]),
            deck("c", "native", &[0]),
        ])
    }

    fn rig_with(decks: Vec<Value>) -> Rig {
        let d2 = decks.clone();
        let engine = FakeEngine::new(Arc::new(move || d2.clone()));
        let app = Arc::new(TestApp::new(decks));
        let handle =
            SlideShowHandle::new(Arc::new(engine.clone()), app.clone(), true, timing());
        let _ = app.handle.set(handle.clone());
        handle.sync();
        Rig {
            app,
            engine,
            handle,
        }
    }

    pub(in crate::slideshow) fn wait(what: &str, mut f: impl FnMut() -> bool) {
        let end = Instant::now() + Duration::from_secs(5);
        while Instant::now() < end {
            if f() {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("timed out: {what}");
    }

    fn go_live(r: &Rig, id: &str) {
        r.app.go(json!({ "type": "selectDeck", "deckId": id }));
        wait("session ready", || r.handle.ready(id));
        // The manager resumes a take that was refused as native once the session is open.
        wait("native on air", || r.app.shown()["playback"] == "native");
        // Back to the first slide and step 0 (a slide resumed after a failure is built).
        r.app.go(json!({ "type": "goto", "index": 0 }));
        settle(r);
    }

    /// Waits until the engine has had no call for a while.
    fn settle(r: &Rig) {
        let mut last = (r.engine.calls().len(), Instant::now());
        while last.1.elapsed() < Duration::from_millis(150) {
            std::thread::sleep(Duration::from_millis(15));
            let n = r.engine.calls().len();
            if n != last.0 {
                last = (n, Instant::now());
            }
        }
    }

    #[test]
    fn is_not_ready_until_the_open_resolves_and_pre_opens_the_next_deck() {
        let r = rig();
        r.engine.delay_ready(150);
        r.app.go(json!({ "type": "selectDeck", "deckId": "a" }));
        std::thread::sleep(Duration::from_millis(50));
        assert!(!r.handle.ready("a"));
        // A native slide taken before its session is ready plays as images.
        assert_eq!(r.app.shown()["playback"], "images");
        wait("a ready", || r.handle.ready("a"));
        wait("b pre-opened", || r.handle.ready("b"));
        assert!(!r.handle.ready("c"), "never more than 2 sessions");
        assert!(r.engine.max_open() <= 2);
    }

    #[test]
    fn steps_forward_back_and_jumps_through_the_engine() {
        let r = rig();
        go_live(&r, "a");
        let step = r.app.shown()["step"].as_i64().unwrap_or(0);
        assert!(step < 2, "room to step forward");
        let n0 = r.engine.calls().len();
        r.app.go(json!({ "type": "next" }));
        wait("step forward", || r.app.shown()["step"] == step + 1);
        wait("next call", || r.engine.calls()[n0..].contains(&"next:a".to_string()));
        let n1 = r.engine.calls().len();
        r.app.go(json!({ "type": "prev" }));
        wait("step back", || r.app.shown()["step"] == step);
        wait("prev call", || r.engine.calls()[n1..].contains(&"prev:a".to_string()));
        r.app.go(json!({ "type": "goto", "index": 2 }));
        wait("goto call", || r.engine.calls().contains(&"goto:a:2".to_string()));
        wait("index 2", || r.app.shown()["index"] == 2);
    }

    /// A rig whose deck `a` goes on air at this slide before its session is open.
    fn early_take(index: i64) -> Rig {
        let r = rig();
        r.engine.delay_moves(30);
        r.engine.delay_ready(150);
        r.app.go(json!({ "type": "take", "deckId": "a", "file": format!("a-{index}.png") }));
        assert_eq!(r.app.shown()["playback"], "images");
        r
    }

    fn handed_over(r: &Rig) {
        wait("the slide show took over", || r.app.shown()["playback"] == "native");
        settle(r);
    }

    /// A take before the session is open starts the slide once it is: its animations still play.
    #[test]
    fn an_early_take_starts_the_slide_when_the_show_is_ready() {
        let r = early_take(0);
        handed_over(&r);
        assert_eq!(r.app.label(), "0:0");
        r.app.go(json!({ "type": "next" }));
        settle(&r);
        assert_eq!(r.app.label(), "0:1");

        let later = early_take(2);
        handed_over(&later);
        assert_eq!(later.app.label(), "2:0");
        assert!(!later.engine.calls().contains(&"next:a".to_string()), "nothing was built");
    }

    #[test]
    fn next_during_the_hand_over_plays_the_first_animation() {
        let r = early_take(2);
        wait("the slide show took over", || r.app.shown()["playback"] == "native");
        r.app.go(json!({ "type": "next" }));
        settle(&r);
        assert_eq!(r.app.label(), "2:1");
        assert_eq!(r.engine.calls().iter().filter(|c| *c == "next:a").count(), 1);
    }

    /// Moved, or after a failure: the operator keeps the finished slide they saw.
    #[test]
    fn a_slide_reached_by_a_move_or_kept_through_a_failure_stays_built() {
        let moved = early_take(0);
        moved.app.go(json!({ "type": "next" }));
        moved.app.go(json!({ "type": "prev" }));
        handed_over(&moved);
        assert_eq!(moved.app.label(), "0:2");

        let failed = early_take(0);
        failed.app.go(json!({ "type": "nativeFallback", "deckId": "a" }));
        handed_over(&failed);
        assert_eq!(failed.app.label(), "0:2");
    }

    /// The picture of a show that is not on its slide yet must not go on air (`stream_open`).
    #[test]
    fn the_show_is_moving_until_it_stands_on_the_slide_on_air() {
        let r = rig();
        r.engine.slow_moves(100);
        r.app.go(json!({ "type": "take", "deckId": "a", "file": "a-2.png" }));
        wait("the slide show took over", || r.app.shown()["playback"] == "native");
        assert!(r.handle.moving("a"));
        wait("arrived", || !r.handle.moving("a"));
        assert!(r.engine.calls().contains(&"goto:a:2".to_string()));
    }

    /// A take of an open session walks the clicks first (0:1, 0:2, then 1:0). Moves take time and
    /// their positions arrive on another thread, like the helper's.
    #[test]
    fn next_walks_the_clicks_of_an_open_session() {
        // The library points the program at the first deck of the event (reconcile): the session
        // opens before the operator takes it.
        let open = rig();
        open.engine.delay_moves(30);
        {
            let mut p = lock(&open.app.program);
            p["deckId"] = json!("a");
            p["index"] = json!(0);
        }
        open.handle.sync();
        wait("pre-opened", || open.handle.ready("a"));
        open.app.go(json!({ "type": "selectDeck", "deckId": "a" }));
        assert_eq!(open.app.shown()["playback"], "native");
        assert_eq!(open.app.shown()["step"], 0);
        let mut seen = Vec::new();
        for _ in 0..3 {
            open.app.go(json!({ "type": "next" }));
            settle(&open);
            let sh = open.app.shown();
            seen.push(format!("{}:{}", sh["index"], sh["step"]));
        }
        assert_eq!(seen, ["0:1", "0:2", "1:0"], "engine {:?}", open.engine.calls());
    }

    #[test]
    fn a_crashed_engine_falls_back_then_resumes_after_the_restart() {
        let r = rig();
        go_live(&r, "a");
        r.engine.delay_ready(300);
        r.engine.crash();
        wait("fallback to images", || r.app.shown()["playback"] == "images");
        assert!(!r.handle.ready("a"));
        assert!(r.handle.status(&r.app.decks, None, "powerpoint")["decks"]["a"] != "ready");
        wait("native again", || r.app.shown()["playback"] == "native");
        assert!(r.engine.shutdowns() >= 1);
        wait("ready again", || r.handle.ready("a"));
    }

    #[test]
    fn a_hung_engine_falls_back_after_the_hang_limit_and_restarts() {
        let r = rig();
        go_live(&r, "a");
        r.engine.hang();
        wait("fallback", || lock(&r.app.dispatched).iter().any(|a| a == "nativeFallback"));
        wait("restarted and native again", || {
            r.app.shown()["playback"] == "native" && r.handle.ready("a")
        });
        assert!(r.engine.shutdowns() >= 1);
    }

    #[test]
    fn an_engine_error_closes_the_session_and_a_retry_reopens_it() {
        let r = rig();
        go_live(&r, "a");
        r.engine.emit_error(Some("a".into()), "boom");
        wait("fallback", || r.app.shown()["playback"] == "images");
        wait("native again", || r.app.shown()["playback"] == "native");
        assert!(r.engine.opens().iter().filter(|o| o.0 == "a").count() >= 2);
    }

    fn label(r: &Rig) -> (Value, Value) {
        let s = r.app.shown();
        (s["index"].clone(), s["step"].clone())
    }

    /// The report of the move under way names the target before the press: it must not undo it.
    #[test]
    fn a_press_while_the_engine_is_still_moving_is_not_undone() {
        let r = rig();
        r.engine.slow_moves(60);
        r.engine.delay_ready(100);
        r.app.go(json!({ "type": "selectDeck", "deckId": "a" }));
        r.app.go(json!({ "type": "nativeFallback", "deckId": "a" }));
        // the slide is being built up after the failure (goto, next, next)
        wait("building", || r.engine.calls().contains(&"goto:a:0".to_string()));
        r.app.go(json!({ "type": "goto", "index": 2 }));
        settle(&r);
        assert_eq!(label(&r), (json!(2), json!(0)), "jump during the build-up");

        r.app.go(json!({ "type": "goto", "index": 0 }));
        settle(&r);
        r.app.go(json!({ "type": "goto", "index": 2 }));
        wait("jumping", || r.engine.calls().last().is_some_and(|c| c == "goto:a:2"));
        r.app.go(json!({ "type": "next" }));
        settle(&r);
        assert_eq!(label(&r), (json!(2), json!(1)), "Next during a jump");
        assert_eq!(r.engine.calls().last().map(String::as_str), Some("next:a"));
    }

    #[test]
    fn goto_same_slide_during_a_buildup_resets_to_step_zero_and_keeps_nexts() {
        let r = rig_with(vec![deck("a", "native", &[3, 1, 0])]);
        r.engine.slow_moves(40);
        r.engine.delay_ready(100);
        r.app.go(json!({ "type": "selectDeck", "deckId": "a" }));
        r.app.go(json!({ "type": "nativeFallback", "deckId": "a" }));
        wait("building", || r.engine.calls().contains(&"goto:a:0".to_string()));
        r.app.go(json!({ "type": "goto", "index": 0 }));
        settle(&r);
        assert_eq!(label(&r), (json!(0), json!(0)), "goto 0 during build-up stays at 0:0");
        for expected in [(0, 1), (0, 2), (0, 3), (1, 0)] {
            r.app.go(json!({ "type": "next" }));
            settle(&r);
            assert_eq!(label(&r), (json!(expected.0), json!(expected.1)));
        }
        r.app.go(json!({ "type": "prev" }));
        settle(&r);
        assert_eq!(label(&r), (json!(0), json!(3)));
    }

    #[test]
    fn the_engine_position_wins_over_the_state() {
        let r = rig();
        go_live(&r, "a");
        // The engine counts no click on slide 1; the deck says two.
        r.engine.set_engine_clicks("a", vec![0, 0, 0]);
        r.app.go(json!({ "type": "next" }));
        wait("slide 2 from the engine", || r.app.shown()["index"] == 1);
    }

    /// PowerPoint answers a Next during a running animation by ending it: the label stays too.
    #[test]
    fn a_next_that_only_ends_a_running_animation_leaves_the_label() {
        let r = rig_with(vec![deck("a", "native", &[0, 0])]);
        go_live(&r, "a");
        r.engine.run_animation("a");
        r.app.go(json!({ "type": "next" }));
        settle(&r);
        assert_eq!(r.app.label(), "0:0", "engine {:?}", r.engine.calls());
        r.app.go(json!({ "type": "next" }));
        settle(&r);
        assert_eq!(r.app.label(), "1:0");
        assert_eq!(r.engine.calls().iter().filter(|c| *c == "next:a").count(), 2);
    }

    // Back on a slide with an automatic animation: PowerPoint rewinds it first.

    /// The deck on air at `index`, step 0, with the slide show following.
    fn live_at(index: i64, clicks: &[i64], auto: &[i64], hidden: &[usize]) -> Rig {
        let mut d = deck("a", "native", clicks);
        for i in hidden {
            d["slides"][*i]["hidden"] = json!(true);
        }
        let r = rig_with(vec![d]);
        r.engine.set_automatic("a", auto.to_vec(), false);
        go_live(&r, "a");
        r.app.go(json!({ "type": "goto", "index": index }));
        settle(&r);
        lock(&r.app.seen).clear();
        r
    }

    fn back(r: &Rig) {
        r.app.go(json!({ "type": "prev" }));
        settle(r);
    }

    fn prevs(r: &Rig) -> usize {
        r.engine.calls().iter().filter(|c| c.starts_with("prev:")).count()
    }

    #[test]
    fn one_back_leaves_an_automatic_slide_and_stays_there() {
        let r = live_at(2, &[0, 1, 0], &[2], &[]);
        back(&r);
        assert_eq!(r.app.label(), "1:1", "engine {:?}", r.engine.calls());
        assert_eq!(*lock(&r.app.seen), ["1:1"]);
        back(&r);
        assert_eq!(r.app.label(), "1:0");
        back(&r);
        assert_eq!(r.app.label(), "0:0");
    }

    #[test]
    fn back_from_an_automatic_slide_skips_a_hidden_one() {
        let r = live_at(2, &[0, 0, 0], &[2], &[1]);
        back(&r);
        assert_eq!(r.app.label(), "0:0");
        assert_eq!(*lock(&r.app.seen), ["0:0"]);
    }

    #[test]
    fn a_slide_with_clicks_and_an_automatic_one_goes_back_one_click_then_leaves() {
        let r = live_at(1, &[0, 1], &[1], &[]);
        r.app.go(json!({ "type": "next" }));
        settle(&r);
        let n = prevs(&r);
        back(&r);
        assert_eq!(r.app.label(), "1:0");
        assert_eq!(prevs(&r), n + 1);
        back(&r);
        assert_eq!(r.app.label(), "0:0");
    }

    #[test]
    fn a_slide_without_an_automatic_animation_takes_a_single_prev() {
        let r = live_at(2, &[0, 0, 0], &[], &[]);
        let n = prevs(&r);
        back(&r);
        assert_eq!(r.app.label(), "1:0");
        assert_eq!(prevs(&r), n + 1);
    }

    #[test]
    fn back_on_the_first_slide_does_not_touch_the_show() {
        let r = live_at(0, &[0, 0], &[0], &[]);
        let n = r.engine.calls().len();
        back(&r);
        assert_eq!(r.app.label(), "0:0");
        assert_eq!(r.engine.calls().len(), n);
    }

    #[test]
    fn quick_backs_move_once_each_and_the_label_never_goes_forward() {
        let r = live_at(3, &[0, 0, 0, 0], &[0, 1, 2, 3], &[]);
        r.engine.slow_moves(30);
        for _ in 0..3 {
            r.app.go(json!({ "type": "prev" }));
            std::thread::sleep(Duration::from_millis(10));
        }
        settle(&r);
        assert_eq!(r.app.label(), "0:0", "engine {:?}", r.engine.calls());
        assert_eq!(*lock(&r.app.seen), ["2:0", "1:0", "0:0"]);
    }

    #[test]
    fn a_rewound_step_does_not_restart_the_slide_on_the_next_state_change() {
        let r = live_at(1, &[0, 0], &[1], &[]);
        let n = r.engine.calls().len();
        r.engine.report("a", 1, -1);
        std::thread::sleep(Duration::from_millis(50));
        r.handle.sync();
        settle(&r);
        assert_eq!(r.engine.calls().len(), n, "engine {:?}", r.engine.calls());
        assert_eq!(r.app.label(), "1:0");
    }

    #[test]
    fn a_back_the_show_cannot_follow_returns_the_label() {
        let r = live_at(1, &[0, 0], &[], &[]);
        r.engine.set_automatic("a", vec![1], true);
        let n = prevs(&r);
        back(&r);
        assert_eq!(r.app.label(), "1:0", "engine {:?}", r.engine.calls());
        assert_eq!(prevs(&r), n + 2);
    }

    #[test]
    fn a_slide_change_the_show_makes_by_itself_is_still_followed() {
        let r = live_at(1, &[0, 0, 0], &[1], &[]);
        r.engine.report("a", 2, 0);
        wait("follows", || r.app.label() == "2:0");
    }

    #[test]
    fn resume_native_returns_a_fallen_deck_once_its_session_is_open() {
        let r = rig();
        go_live(&r, "a");
        r.engine.emit_error(Some("a".into()), "boom");
        wait("fallen", || r.handle.fell_back("a") || r.app.shown()["playback"] == "images");
        wait("back by itself", || r.app.shown()["playback"] == "native");
        r.handle.resume_native("a");
    }

    #[test]
    fn nothing_opens_when_the_window_cannot_be_captured() {
        let decks = vec![deck("a", "native", &[1])];
        let d2 = decks.clone();
        let engine = FakeEngine::new(Arc::new(move || d2.clone()));
        let app = Arc::new(TestApp::new(decks));
        let handle = SlideShowHandle::new(Arc::new(engine.clone()), app.clone(), false, timing());
        let _ = app.handle.set(handle.clone());
        app.go(json!({ "type": "selectDeck", "deckId": "a" }));
        std::thread::sleep(Duration::from_millis(120));
        assert!(engine.opens().is_empty());
        assert!(!handle.ready("a"));
        assert_eq!(app.shown()["playback"], "images");
    }

    #[test]
    fn suspend_closes_the_session_and_resume_opens_it_again() {
        let r = rig();
        go_live(&r, "a");
        r.handle.suspend("a");
        assert!(!r.handle.ready("a"));
        r.handle.resume("a");
        wait("ready again", || r.handle.ready("a"));
    }

    #[test]
    fn start_is_called_only_when_a_deck_goes_on_air_and_once_per_session() {
        use std::sync::atomic::{AtomicBool, Ordering};

        struct TrackedSession {
            deck_id: String,
            started: AtomicBool,
            starts: Arc<Mutex<Vec<String>>>,
        }
        impl EngineSession for TrackedSession {
            fn deck_id(&self) -> &str {
                &self.deck_id
            }
            fn window_id(&self) -> Option<&str> {
                None
            }
            fn start(&self) -> Result<(), String> {
                if !self.started.swap(true, Ordering::SeqCst) {
                    self.starts.lock().unwrap().push(self.deck_id.clone());
                }
                Ok(())
            }
            fn next(&self) -> Result<Option<(i64, i64)>, String> {
                Ok(None)
            }
            fn prev(&self) -> Result<Option<(i64, i64)>, String> {
                Ok(None)
            }
            fn goto(&self, _index: i64) -> Result<(), String> {
                Ok(())
            }
            fn close(&self) -> Result<(), String> {
                Ok(())
            }
        }
        struct TrackedEngine {
            starts: Arc<Mutex<Vec<String>>>,
        }
        impl SlideShowEngine for TrackedEngine {
            fn open(
                &self,
                deck_id: &str,
                _file: &str,
                _canvas: Size,
            ) -> Result<Arc<dyn EngineSession>, String> {
                Ok(Arc::new(TrackedSession {
                    deck_id: deck_id.to_string(),
                    started: AtomicBool::new(false),
                    starts: Arc::clone(&self.starts),
                }))
            }
            fn subscribe(&self, _sink: Box<dyn Fn(EngineEvent) + Send + Sync>) {}
            fn ping(&self) -> Result<(), String> {
                Ok(())
            }
            fn edit(&self, _file: &str) -> Result<(), String> {
                Err("unsupported".into())
            }
            fn shutdown(&self) -> Result<(), String> {
                Ok(())
            }
        }

        let starts = Arc::new(Mutex::new(Vec::new()));
        let decks = vec![deck("a", "native", &[0]), deck("b", "native", &[0])];
        let app = Arc::new(TestApp::new(decks));
        let engine = Arc::new(TrackedEngine {
            starts: Arc::clone(&starts),
        });
        let handle = SlideShowHandle::new(engine, app.clone(), true, timing());
        let _ = app.handle.set(handle.clone());

        app.go(json!({ "type": "selectDeck", "deckId": "a" }));
        wait("both decks ready", || handle.ready("a") && handle.ready("b"));
        wait("a started", || starts.lock().unwrap().contains(&"a".to_string()));
        std::thread::sleep(Duration::from_millis(80));
        assert_eq!(
            *starts.lock().unwrap(),
            vec!["a".to_string()],
            "preloaded deck b must stay held while a is on air"
        );

        app.go(json!({ "type": "selectDeck", "deckId": "b" }));
        wait("b started on take", || {
            starts.lock().unwrap().contains(&"b".to_string())
        });
        handle.sync();
        handle.sync();
        std::thread::sleep(Duration::from_millis(80));
        assert_eq!(
            *starts.lock().unwrap(),
            vec!["a".to_string(), "b".to_string()],
            "start must be sent once per session"
        );
    }
}
