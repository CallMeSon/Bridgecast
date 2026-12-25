//! Owns the network worker and the one offscreen window and keeps them following the OMT and NDI
//! settings and the Canvas (`src/main/omt/output.ts`). Rules:
//! - one window and one worker while any target is enabled; the worker's sender gets a target
//!   list, so switching NDI on or off never touches OMT's frames;
//! - a name change restarts only that target (removed, `restart_delay`, added); an fps or Canvas
//!   change restarts the whole sender once (stop, wait, start);
//! - the sender sends the content rect (the whole Canvas, or the slide without Fit bars): frames
//!   are cut from the window's picture, the window stays Canvas-sized, and a change of the rect's
//!   size rebuilds the sender like a Canvas change;
//! - black frames until THIS window sent `output:ready`; a crashed renderer never produces
//!   black (the worker repeats its last good frame);
//! - a target runs once its picture was captured; a capture that fails is its error until a
//!   picture comes, and the worker repeats its last good frame meanwhile;
//! - 3 worker failures within a minute: status error until turned off and on;
//! - the worker is only terminated after it answered `stopped` (or a timeout).
//!
//! The controller is one thread with one event queue; every window, worker and timer event is a
//! message, so no lock is held across any of its work.

use super::clock::Frame;
use super::sender::{AckKind, FakeDebug, WorkerIn, WorkerOut};
use super::types::{
    CREATE_FAILED, NDI_CREATE_FAILED, NetId, NetSettings, NetStatus, Rect, Size, State,
    StatusPatch, TargetSpec, capture_failed,
};
use std::collections::HashMap;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

pub const RESTART_DELAY: Duration = Duration::from_millis(1000);
pub const STOP_WAIT: Duration = Duration::from_millis(1500);
/// The capture runs behind the renderer: at `output:ready` its newest picture can still be the
/// new window's black one, for up to 0.3 s on GitHub's Windows runner.
const REBUILT_SETTLE: Duration = Duration::from_millis(500);
/// Messages posted to the worker and not yet acknowledged, at most.
pub const MAX_VIDEO_IN_FLIGHT: u32 = 2;
/// 0.5 s of 10 ms sound blocks.
pub const MAX_AUDIO_IN_FLIGHT: u32 = 50;

fn failed_copy(id: NetId) -> &'static str {
    if id == NetId::Ndi {
        NDI_CREATE_FAILED
    } else {
        CREATE_FAILED
    }
}

/// What the offscreen window reports.
pub enum WinEvent {
    /// A whole picture of the window, BGRA, `width * height * 4` bytes.
    Paint {
        width: u32,
        height: u32,
        data: Arc<Vec<u8>>,
    },
    /// `output:ready` from this window's own renderer.
    Ready,
    /// The renderer process stopped.
    Gone,
    /// The window could not be captured for `window::NO_PICTURE_LIMIT`; it keeps trying.
    CaptureFailed,
    /// A warning the renderer reports (untrusted payload): only `no-sound` is accepted.
    Warning(String),
    /// One block of 48 kHz planar stereo (left samples, then right samples).
    Audio { data: Vec<f32>, samples: u32 },
}

pub enum WorkerMsg {
    Out(WorkerOut),
    /// The worker thread ended (it crashed or was asked to stop and joined).
    Exited,
}

pub enum Event {
    Apply(NetSettings),
    Start,
    CanvasChanged,
    ContentChanged,
    Shutdown(Sender<()>),
    Window { seq: u64, ev: WinEvent },
    Worker { generation: u64, msg: WorkerMsg },
}

/// The offscreen window the controller drives.
pub trait NetWindow: Send {
    fn resize(&self, width: u32, height: u32);
    fn set_frame_rate(&self, fps: u32);
    /// Forces a new picture (the window only paints on change).
    fn invalidate(&self);
    /// Asks the page to draw its canvases again (a resize can drop what a canvas showed).
    fn repaint(&self);
    fn destroy(&self);
}

/// The worker thread the controller talks to.
pub trait WorkerHandle: Send {
    fn post(&self, m: WorkerIn);
    /// Waits for the worker's `stopped` answer; false on timeout.
    fn wait_stopped(&self, timeout: Duration) -> bool;
    /// Ends the thread (bounded wait: a blocked native call cannot be interrupted).
    fn terminate(&self, timeout: Duration);
}

pub trait NetDeps: Send {
    fn create_worker(
        &mut self,
        generation: u64,
        events: Sender<Event>,
    ) -> Result<Box<dyn WorkerHandle>, String>;
    fn create_window(
        &mut self,
        seq: u64,
        events: Sender<Event>,
        size: Size,
        fps: u32,
    ) -> Box<dyn NetWindow>;
}

#[derive(Clone, Debug, Default)]
pub struct FramesDebug {
    pub count: u64,
    pub sizes: Vec<String>,
    pub extra: Option<FakeDebug>,
}

#[derive(Clone, Debug)]
pub struct OmtDebug {
    pub status: NetStatus,
    pub ndi_status: NetStatus,
    pub window_exists: bool,
    pub ready: bool,
    pub sending: bool,
    pub worker_starts: u64,
    pub window_creates: u64,
    /// The id events from the live window must carry (tests simulate a crash with it).
    pub window_seq: u64,
    pub frames: Option<FramesDebug>,
    pub worker_alive: bool,
}

/// What other threads read without asking the controller.
#[derive(Default)]
struct Shared {
    omt: Option<NetStatus>,
    ndi: Option<NetStatus>,
    debug: Option<OmtDebug>,
}

#[derive(Clone)]
pub struct NetHandle {
    tx: Sender<Event>,
    shared: Arc<Mutex<Shared>>,
}

impl NetHandle {
    pub fn events(&self) -> Sender<Event> {
        self.tx.clone()
    }

    pub fn apply(&self, s: NetSettings) {
        let _ = self.tx.send(Event::Apply(s));
    }

    pub fn start(&self) {
        let _ = self.tx.send(Event::Start);
    }

    pub fn canvas_changed(&self) {
        let _ = self.tx.send(Event::CanvasChanged);
    }

    pub fn content_changed(&self) {
        let _ = self.tx.send(Event::ContentChanged);
    }

    pub fn window_event(&self, seq: u64, ev: WinEvent) {
        let _ = self.tx.send(Event::Window { seq, ev });
    }

    pub fn status(&self, id: NetId) -> NetStatus {
        let g = self.shared.lock().ok();
        let s = g.as_ref().and_then(|g| match id {
            NetId::Omt => g.omt.clone(),
            NetId::Ndi => g.ndi.clone(),
        });
        s.unwrap_or_else(NetStatus::off)
    }

    pub fn debug(&self) -> Option<OmtDebug> {
        self.shared.lock().ok().and_then(|g| g.debug.clone())
    }

    /// The network output window exists, so it shows the program.
    pub fn window_active(&self) -> bool {
        self.debug().is_some_and(|d| d.window_exists)
    }

    /// Quit: stops the sender, waits for the worker's `stopped`, then ends the thread.
    pub fn shutdown(&self) {
        let (tx, rx) = channel();
        if self.tx.send(Event::Shutdown(tx)).is_ok() {
            let _ = rx.recv_timeout(Duration::from_secs(8));
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum TimerKind {
    Start,
    WinRestart,
    /// A rebuilt window said `output:ready`; its capture has to catch up.
    Settle,
    Wait(NetId),
    DebugPoll,
}

struct Timer {
    id: u64,
    due: Instant,
    kind: TimerKind,
}

/// The captured picture as one target knows it.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Picture {
    Waiting,
    Live,
    NeverStarted,
    Stopped,
}

struct Held {
    width: u32,
    height: u32,
    data: Arc<Vec<u8>>,
}

pub struct NetController {
    cfg: NetSettings,
    canvas: Box<dyn Fn() -> Size + Send>,
    send_rect: Option<Box<dyn Fn() -> Rect + Send>>,
    on_status: Box<dyn FnMut(NetId, &NetStatus) + Send>,
    deps: Box<dyn NetDeps>,
    debug_enabled: bool,
    events: Sender<Event>,
    shared: Arc<Mutex<Shared>>,
    restart_delay: Duration,

    worker: Option<(u64, Box<dyn WorkerHandle>)>,
    worker_gen: u64,
    win: Option<Box<dyn NetWindow>>,
    win_seq: u64,
    ready: bool,
    sending: bool,
    active: bool,
    gave_up: bool,
    quitting: bool,
    failures: Vec<f64>,
    /// What the sender of each target says.
    raw: HashMap<NetId, NetStatus>,
    picture: HashMap<NetId, Picture>,
    /// What the operator sees: `raw` with the picture and the sound of the window (`refresh`).
    st: HashMap<NetId, NetStatus>,
    /// Targets the worker's sender currently has.
    cur: HashMap<NetId, String>,
    /// Targets taken out for a name change, with the timer that adds them back.
    waiting: HashMap<NetId, u64>,
    /// The window's sound tap failed to load. Sticky while that window lives, so every status
    /// emission carries it. `no-sound` wins over the sender's `drops` and `no-receivers`.
    sound_lost: bool,
    win_size: Size,
    rect: Rect,
    /// This window has posted a frame since `enable`; after that no black frame is sent (`kick`).
    painted: bool,
    /// A resize waits for its first frame at the new size, which then asks for a repaint.
    repaint_after_resize: bool,
    start_timer: Option<u64>,
    win_timer: Option<u64>,
    debug_poll: Option<u64>,
    in_flight_video: u32,
    in_flight_audio: u32,
    held: Option<Held>,
    warned_slow: bool,
    worker_starts: u64,
    window_creates: u64,
    dbg: Option<FramesDebug>,
    timers: Vec<Timer>,
    next_timer: u64,
}

impl NetController {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        cfg: NetSettings,
        canvas: Box<dyn Fn() -> Size + Send>,
        send_rect: Option<Box<dyn Fn() -> Rect + Send>>,
        on_status: Box<dyn FnMut(NetId, &NetStatus) + Send>,
        deps: Box<dyn NetDeps>,
        debug_enabled: bool,
        restart_delay: Duration,
    ) -> (Self, NetHandle, Receiver<Event>) {
        let (tx, rx) = channel();
        let shared = Arc::new(Mutex::new(Shared::default()));
        let handle = NetHandle {
            tx: tx.clone(),
            shared: Arc::clone(&shared),
        };
        let mut st = HashMap::new();
        st.insert(NetId::Omt, NetStatus::off());
        st.insert(NetId::Ndi, NetStatus::off());
        let picture = NetId::ALL.map(|id| (id, Picture::Waiting)).into();
        let c = Self {
            cfg,
            canvas,
            send_rect,
            on_status,
            deps,
            debug_enabled,
            events: tx,
            shared,
            restart_delay,
            worker: None,
            worker_gen: 0,
            win: None,
            win_seq: 0,
            ready: false,
            sending: false,
            active: false,
            gave_up: false,
            quitting: false,
            failures: Vec::new(),
            raw: st.clone(),
            picture,
            st,
            cur: HashMap::new(),
            waiting: HashMap::new(),
            sound_lost: false,
            win_size: Size {
                width: 0,
                height: 0,
            },
            rect: Rect {
                x: 0,
                y: 0,
                width: 0,
                height: 0,
            },
            painted: false,
            repaint_after_resize: false,
            start_timer: None,
            win_timer: None,
            debug_poll: None,
            in_flight_video: 0,
            in_flight_audio: 0,
            held: None,
            warned_slow: false,
            worker_starts: 0,
            window_creates: 0,
            dbg: None,
            timers: Vec::new(),
            next_timer: 1,
        };
        (c, handle, rx)
    }

    /// Runs the controller until `Shutdown`.
    pub fn run(mut self, rx: Receiver<Event>) {
        self.publish();
        loop {
            let wait = self
                .timers
                .iter()
                .map(|t| t.due)
                .min()
                .map_or(Duration::from_secs(3600), |d| {
                    d.saturating_duration_since(Instant::now())
                });
            match rx.recv_timeout(wait) {
                Ok(Event::Shutdown(done)) => {
                    self.shutdown();
                    self.publish();
                    let _ = done.send(());
                    return;
                }
                Ok(ev) => self.handle(ev),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
            self.fire_due_timers();
            self.publish();
        }
    }

    fn handle(&mut self, ev: Event) {
        match ev {
            Event::Apply(s) => self.apply(s),
            Event::Start => {
                if self.cfg.any_on() && !self.active && !self.quitting {
                    self.enable();
                }
            }
            Event::CanvasChanged => self.canvas_changed(),
            Event::ContentChanged => self.content_changed(),
            Event::Window { seq, ev } => self.on_window(seq, ev),
            Event::Worker { generation, msg } => match msg {
                WorkerMsg::Out(m) => self.on_worker_message(generation, m),
                WorkerMsg::Exited => self.on_worker_down(generation),
            },
            Event::Shutdown(_) => {}
        }
    }

    fn publish(&self) {
        let Ok(mut g) = self.shared.lock() else {
            return;
        };
        g.omt = self.st.get(&NetId::Omt).cloned();
        g.ndi = self.st.get(&NetId::Ndi).cloned();
        g.debug = Some(OmtDebug {
            status: self.st[&NetId::Omt].clone(),
            ndi_status: self.st[&NetId::Ndi].clone(),
            window_exists: self.win.is_some(),
            ready: self.ready,
            sending: self.sending,
            worker_starts: self.worker_starts,
            window_creates: self.window_creates,
            window_seq: self.win_seq,
            frames: self.dbg.clone(),
            worker_alive: self.worker.is_some(),
        });
    }

    // ---- timers ----

    fn set_timer(&mut self, kind: TimerKind, after: Duration) -> u64 {
        let id = self.next_timer;
        self.next_timer += 1;
        self.timers.push(Timer {
            id,
            due: Instant::now() + after,
            kind,
        });
        id
    }

    fn clear_timer(&mut self, id: Option<u64>) {
        if let Some(id) = id {
            self.timers.retain(|t| t.id != id);
        }
    }

    fn fire_due_timers(&mut self) {
        loop {
            let now = Instant::now();
            let Some(pos) = self.timers.iter().position(|t| t.due <= now) else {
                return;
            };
            let t = self.timers.remove(pos);
            match t.kind {
                TimerKind::Start => {
                    self.start_timer = None;
                    if self.quitting || !self.active {
                        continue;
                    }
                    if self.worker.is_some() || self.spawn_worker() {
                        self.begin_sender();
                    }
                }
                TimerKind::WinRestart => {
                    self.win_timer = None;
                    self.create_window();
                }
                TimerKind::Settle => {
                    self.win_timer = None;
                    self.now_ready();
                }
                TimerKind::Wait(id) => {
                    self.waiting.remove(&id);
                    self.sync_targets();
                }
                TimerKind::DebugPoll => {
                    self.debug_poll = None;
                    if self.quitting || !self.active {
                        continue;
                    }
                    if let Some((_, w)) = &self.worker {
                        w.post(WorkerIn::DebugGet);
                    }
                    self.debug_poll =
                        Some(self.set_timer(TimerKind::DebugPoll, Duration::from_millis(500)));
                }
            }
        }
    }

    // ---- settings and canvas ----

    fn apply(&mut self, next: NetSettings) {
        let prev = std::mem::replace(&mut self.cfg, next.clone());
        if self.quitting {
            return;
        }
        if !next.any_on() {
            if self.active {
                self.disable();
            }
            return;
        }
        if !self.active {
            self.enable();
            return;
        }
        let live = self.picture.values().any(|p| *p == Picture::Live);
        let others = if live {
            Picture::Live
        } else {
            Picture::Waiting
        };
        let mut switched_on = false;
        for id in NetId::ALL {
            if !next.target(id).enabled {
                self.set_status(id, NetStatus::off());
                self.cancel_wait(id);
            } else if !prev.target(id).enabled {
                self.picture.insert(id, others);
                self.set_status(id, NetStatus::starting());
                switched_on = true;
            }
        }
        if self.gave_up {
            // After give-up, switching a protocol on is the operator's retry: start fresh.
            if switched_on {
                self.disable();
                self.enable();
            }
            return;
        }
        if switched_on && self.capture_failing() {
            self.destroy_window(); // the operator's retry; `sync_window` creates a new one
        }
        if prev.fps != next.fps {
            if let Some(w) = &self.win {
                w.set_frame_rate(next.fps);
            }
            self.restart_sender();
            return;
        }
        self.sync_targets();
    }

    /// The Canvas may have changed: resize the window and rebuild the sender when the size differs.
    fn canvas_changed(&mut self) {
        if !self.active || self.gave_up || self.quitting {
            return;
        }
        let c = (self.canvas)();
        let sized = c != self.win_size;
        if sized {
            self.win_size = c;
            self.repaint_after_resize = true;
            if let Some(w) = &self.win {
                w.resize(c.width, c.height);
            }
        }
        // The content rect lies inside the Canvas, so it follows a Canvas change too.
        let resized = self.sync_rect();
        if sized || resized {
            self.restart_sender();
        }
    }

    /// What is on air may have changed (a Fit slide, KV, Black, a web page...): re-read the content
    /// rect. Only a change of its size rebuilds the sender; the window is not resized.
    fn content_changed(&mut self) {
        if !self.active || self.gave_up || self.quitting {
            return;
        }
        if self.sync_rect() {
            self.restart_sender();
        }
    }

    /// Re-reads the rect to send: the injected one when it lies inside the Canvas, else the whole
    /// Canvas. Returns true when its size changed.
    fn sync_rect(&mut self) -> bool {
        let whole = Rect {
            x: 0,
            y: 0,
            width: i64::from(self.win_size.width),
            height: i64::from(self.win_size.height),
        };
        let want = self.send_rect.as_ref().map(|f| f());
        let next = match want {
            Some(r) if r.inside(self.win_size) => r,
            _ => whole,
        };
        let prev = std::mem::replace(&mut self.rect, next);
        prev.width != next.width || prev.height != next.height
    }

    // ---- lifecycle ----

    fn enable(&mut self) {
        self.active = true;
        self.gave_up = false;
        self.failures.clear();
        for id in NetId::ALL {
            self.picture.insert(id, Picture::Waiting);
            let s = if self.cfg.target(id).enabled {
                NetStatus::starting()
            } else {
                NetStatus::off()
            };
            self.set_status(id, s);
        }
        self.win_size = (self.canvas)();
        self.sync_rect();
        self.painted = false;
        if !self.spawn_worker() {
            return;
        }
        self.create_window();
        self.begin_sender();
    }

    fn disable(&mut self) {
        self.active = false;
        self.gave_up = false;
        self.clear_timers();
        self.destroy_window();
        let w = self.worker.take();
        self.sending = false;
        self.cur.clear();
        if let Some((_, w)) = w {
            std::thread::spawn(move || retire(w.as_ref()));
        }
        for id in NetId::ALL {
            self.set_status(id, NetStatus::off());
        }
    }

    fn shutdown(&mut self) {
        self.quitting = true;
        self.active = false;
        self.clear_timers();
        self.destroy_window();
        let w = self.worker.take();
        self.sending = false;
        self.cur.clear();
        if let Some((_, w)) = w {
            retire(w.as_ref());
        }
        for id in NetId::ALL {
            self.set_status(id, NetStatus::off());
        }
    }

    fn enabled_ids(&self) -> Vec<NetId> {
        NetId::ALL
            .into_iter()
            .filter(|id| self.cfg.target(*id).enabled)
            .collect()
    }

    fn error_all(&mut self) {
        for id in self.enabled_ids() {
            self.set_status(id, NetStatus::error(failed_copy(id)));
        }
        self.sync_window();
    }

    /// The offscreen window paints only while some enabled target can still send.
    fn sync_window(&mut self) {
        if !self.active || self.quitting {
            return;
        }
        if self
            .enabled_ids()
            .iter()
            .all(|id| self.raw[id].state == State::Error)
        {
            self.destroy_window();
        } else if self.worker.is_some() && self.win_timer.is_none() {
            // A pending renderer restart creates it itself, after its delay.
            self.create_window();
        }
    }

    fn spawn_worker(&mut self) -> bool {
        self.worker_gen += 1;
        let generation = self.worker_gen;
        match self.deps.create_worker(generation, self.events.clone()) {
            Ok(w) => {
                self.worker = Some((generation, w));
            }
            Err(e) => {
                eprintln!("[net] worker could not be created: {e}");
                self.gave_up = true;
                self.error_all();
                return false;
            }
        }
        self.in_flight_video = 0;
        self.in_flight_audio = 0;
        self.held = None;
        self.worker_starts += 1;
        if self.debug_enabled && self.debug_poll.is_none() {
            self.debug_poll =
                Some(self.set_timer(TimerKind::DebugPoll, Duration::from_millis(500)));
        }
        true
    }

    fn create_window(&mut self) {
        if self.win.is_some() || self.quitting || !self.active {
            return;
        }
        self.win_seq += 1;
        self.ready = false;
        self.window_creates += 1;
        let w = self.deps.create_window(
            self.win_seq,
            self.events.clone(),
            self.win_size,
            self.cfg.fps,
        );
        self.win = Some(w);
        self.publish();
    }

    fn destroy_window(&mut self) {
        let w = self.win.take();
        self.win_seq += 1;
        self.ready = false;
        self.publish();
        if self.sound_lost {
            self.sound_lost = false;
            self.refresh_all();
        }
        let t = self.win_timer.take();
        self.clear_timer(t);
        if let Some(w) = w {
            w.destroy();
        }
    }

    fn wanted(&self) -> Vec<TargetSpec> {
        self.enabled_ids()
            .into_iter()
            .map(|id| TargetSpec {
                id,
                name: self.cfg.target(id).name.clone(),
            })
            .collect()
    }

    /// A new clock has no frame yet; get one (the renderer's, or black until it is ready). After
    /// this window's first frame, a rebuild never sends black: it waits for the next real one.
    fn kick(&mut self) {
        if self.ready {
            if let Some(w) = &self.win {
                w.invalidate();
            }
            return;
        }
        if self.painted {
            return;
        }
        let Rect { width, height, .. } = self.rect;
        let mut data = vec![0u8; (width * height * 4).max(0) as usize];
        for px in data.chunks_exact_mut(4) {
            px[3] = 255;
        }
        self.post_frame(width as u32, height as u32, Arc::new(data));
    }

    /// A worker stuck in a native send must not make frames pile up (8 MB each at 1080p).
    fn post_frame(&mut self, width: u32, height: u32, data: Arc<Vec<u8>>) {
        if self.worker.is_none() {
            return;
        }
        if self.in_flight_video >= MAX_VIDEO_IN_FLIGHT {
            self.held = Some(Held {
                width,
                height,
                data,
            });
            self.warn_slow();
            return;
        }
        self.in_flight_video += 1;
        if let Some((_, w)) = &self.worker {
            w.post(WorkerIn::Frame(Frame {
                width,
                height,
                data,
            }));
        }
    }

    fn warn_slow(&mut self) {
        if self.warned_slow {
            return;
        }
        self.warned_slow = true;
        eprintln!("[net] sending is too slow; dropping frames or sound");
    }

    /// Tells the worker to start the sender at the current Canvas size with every enabled target.
    fn begin_sender(&mut self) {
        let targets = self.wanted();
        self.cancel_all_waits();
        let Some((_, w)) = &self.worker else { return };
        self.cur = targets.iter().map(|t| (t.id, t.name.clone())).collect();
        self.held = None; // it may have the size of the sender before
        w.post(WorkerIn::Start {
            targets,
            fps: self.cfg.fps,
        });
        self.sending = true;
        self.sync_window();
        self.kick();
    }

    /// Makes the worker's target list follow the settings without touching targets that did not
    /// change (their frame clock keeps running). A renamed target is taken out now and added back
    /// after `restart_delay`.
    fn sync_targets(&mut self) {
        if self.worker.is_none() || !self.sending || self.gave_up {
            return;
        }
        let mut list = Vec::new();
        for t in self.wanted() {
            if self.waiting.contains_key(&t.id) {
                continue;
            }
            if let Some(had) = self.cur.get(&t.id)
                && *had != t.name
            {
                self.set_status(t.id, NetStatus::starting());
                let timer = self.set_timer(TimerKind::Wait(t.id), self.restart_delay);
                self.waiting.insert(t.id, timer);
                continue;
            }
            list.push(t);
        }
        self.sync_window();
        let same = list.len() == self.cur.len()
            && list.iter().all(|t| self.cur.get(&t.id) == Some(&t.name));
        if same {
            return;
        }
        let was_empty = self.cur.is_empty();
        self.cur = list.iter().map(|t| (t.id, t.name.clone())).collect();
        let has = !list.is_empty();
        if let Some((_, w)) = &self.worker {
            w.post(WorkerIn::Targets(list));
        }
        if was_empty && has {
            self.kick();
        }
    }

    fn cancel_wait(&mut self, id: NetId) {
        let t = self.waiting.remove(&id);
        self.clear_timer(t);
    }

    fn cancel_all_waits(&mut self) {
        for id in self.waiting.keys().copied().collect::<Vec<_>>() {
            self.cancel_wait(id);
        }
    }

    /// stop, wait, start: back-to-back same-name restarts can be undiscoverable for ~20 s.
    fn restart_sender(&mut self) {
        if self.worker.is_none() || self.gave_up {
            return;
        }
        let t = self.start_timer.take();
        self.clear_timer(t);
        self.cancel_all_waits();
        if self.sending {
            if let Some((_, w)) = &self.worker {
                w.post(WorkerIn::Stop);
            }
            self.sending = false;
        }
        self.cur.clear();
        self.held = None;
        for id in NetId::ALL {
            let s = if self.cfg.target(id).enabled {
                NetStatus::starting()
            } else {
                NetStatus::off()
            };
            self.set_status(id, s);
        }
        self.start_timer = Some(self.set_timer(TimerKind::Start, self.restart_delay));
    }

    // ---- events from the window ----

    fn on_window(&mut self, seq: u64, ev: WinEvent) {
        if seq != self.win_seq {
            return; // an older window
        }
        match ev {
            WinEvent::Paint {
                width,
                height,
                data,
            } => self.on_paint(width, height, data),
            WinEvent::Ready => {
                if self.painted {
                    // Not black over the last good picture, which goes on repeating meanwhile.
                    self.win_timer = Some(self.set_timer(TimerKind::Settle, REBUILT_SETTLE));
                } else {
                    self.now_ready();
                }
            }
            WinEvent::Gone => {
                eprintln!("[net] output renderer stopped; recreating it");
                self.destroy_window();
                self.win_timer = Some(self.set_timer(TimerKind::WinRestart, self.restart_delay));
            }
            WinEvent::CaptureFailed => {
                for p in self.picture.values_mut() {
                    *p = match *p {
                        Picture::Waiting => Picture::NeverStarted,
                        Picture::Live => Picture::Stopped,
                        failed => failed,
                    };
                }
                self.refresh_all();
            }
            WinEvent::Warning(w) => {
                if w != "no-sound" || !self.active {
                    return;
                }
                self.sound_lost = true;
                self.refresh_all();
            }
            WinEvent::Audio { data, samples } => {
                crate::slideshow::sound::PROBE_WIN
                    .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                if !self.sending || self.worker.is_none() {
                    return;
                }
                if samples == 0 || data.len() != (samples as usize) * 2 {
                    return;
                }
                if self.in_flight_audio >= MAX_AUDIO_IN_FLIGHT {
                    self.warn_slow();
                    return;
                }
                self.in_flight_audio += 1;
                if let Some((_, w)) = &self.worker {
                    crate::slideshow::sound::PROBE_SENT
                        .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    w.post(WorkerIn::Audio { data, samples });
                }
            }
        }
    }

    fn now_ready(&mut self) {
        self.ready = true;
        if let Some(w) = &self.win {
            w.invalidate();
        }
    }

    fn on_paint(&mut self, width: u32, height: u32, data: Arc<Vec<u8>>) {
        // The frame sink of the new size is live: canvases drawn during the resize come back.
        if self.repaint_after_resize
            && width == self.win_size.width
            && height == self.win_size.height
        {
            self.repaint_after_resize = false;
            if let Some(w) = &self.win {
                w.repaint();
            }
        }
        if !self.ready || !self.sending || self.worker.is_none() {
            return;
        }
        // A clamped or scaled frame would break the sender's fixed size.
        if width != self.win_size.width || height != self.win_size.height {
            return;
        }
        let r = self.rect;
        if !r.inside(Size { width, height }) {
            return;
        }
        // Only the slide (or the whole Canvas): the sender is built for this size.
        let out = crop(&data, width, r);
        if out.len() != (r.width * r.height * 4) as usize {
            return;
        }
        self.painted = true;
        if self.picture.values().any(|p| *p != Picture::Live) {
            self.picture.values_mut().for_each(|p| *p = Picture::Live);
            self.refresh_all();
        }
        self.post_frame(r.width as u32, r.height as u32, out);
    }

    // ---- events from the worker ----

    fn on_worker_down(&mut self, generation: u64) {
        if self.worker.as_ref().map(|(g, _)| *g) != Some(generation) {
            return;
        }
        if let Some((_, w)) = self.worker.take() {
            std::thread::spawn(move || w.terminate(STOP_WAIT));
        }
        self.sending = false;
        self.cur.clear();
        self.cancel_all_waits();
        let t = self.start_timer.take();
        self.clear_timer(t);
        if !self.active || self.quitting {
            return;
        }
        let now = epoch_ms();
        self.failures.push(now);
        if !omt_rs::port::restart_allowed(self.failures.clone(), now).unwrap_or(false) {
            self.gave_up = true;
            self.error_all();
            return;
        }
        for id in self.enabled_ids() {
            self.set_status(id, NetStatus::starting());
        }
        self.start_timer = Some(self.set_timer(TimerKind::Start, self.restart_delay));
    }

    fn on_worker_message(&mut self, generation: u64, m: WorkerOut) {
        if self.worker.as_ref().map(|(g, _)| *g) != Some(generation) {
            return;
        }
        match m {
            WorkerOut::Stopped => {}
            WorkerOut::Ack(kind) => {
                match kind {
                    AckKind::Video => {
                        self.in_flight_video = self.in_flight_video.saturating_sub(1);
                    }
                    AckKind::Audio => {
                        crate::slideshow::sound::PROBE_ACK
                            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                        self.in_flight_audio = self.in_flight_audio.saturating_sub(1);
                    }
                }
                if kind == AckKind::Video
                    && self.sending
                    && let Some(h) = self.held.take()
                {
                    self.post_frame(h.width, h.height, h.data);
                }
            }
            WorkerOut::Debug {
                count,
                sizes,
                extra,
            } => {
                self.dbg = Some(FramesDebug {
                    count,
                    sizes,
                    extra,
                });
            }
            WorkerOut::Status(id, p) => self.on_worker_status(id, p),
        }
    }

    fn on_worker_status(&mut self, id: NetId, p: StatusPatch) {
        // Reports of a target the sender no longer has are stale (it was just removed or restarted).
        if !self.cur.contains_key(&id) {
            return;
        }
        // The sender reports `off` on every removal; this controller owns off and starting.
        if p.state == Some(State::Off) {
            return;
        }
        let next = p.apply_to(&self.raw[&id]);
        self.set_status(id, next);
        self.sync_window();
    }

    fn clear_timers(&mut self) {
        self.timers.clear();
        self.start_timer = None;
        self.debug_poll = None;
        self.win_timer = None;
        self.waiting.clear();
    }

    fn capture_failing(&self) -> bool {
        self.picture
            .values()
            .any(|p| matches!(p, Picture::NeverStarted | Picture::Stopped))
    }

    fn set_status(&mut self, id: NetId, raw: NetStatus) {
        self.raw.insert(id, raw);
        self.refresh(id);
    }

    fn refresh_all(&mut self) {
        for id in NetId::ALL {
            self.refresh(id);
        }
    }

    fn refresh(&mut self, id: NetId) {
        let raw = self.raw[&id].clone();
        let mut s = match (raw.state, self.picture[&id]) {
            (State::Starting | State::Running, Picture::NeverStarted) => {
                NetStatus::error(&capture_failed(id, "could not start"))
            }
            (State::Starting | State::Running, Picture::Stopped) => {
                NetStatus::error(&capture_failed(id, "stopped"))
            }
            (State::Running, Picture::Waiting) => NetStatus {
                state: State::Starting,
                ..raw
            },
            _ => raw,
        };
        if self.sound_lost && s.state != State::Off {
            s.warning = Some("no-sound".into());
        }
        if self.st[&id] == s {
            return;
        }
        self.st.insert(id, s.clone());
        self.publish();
        (self.on_status)(id, &s);
    }
}

/// Sends stop, waits for `stopped` (or the timeout), then ends the thread. Never ends it while
/// sending.
fn retire(w: &dyn WorkerHandle) {
    w.post(WorkerIn::Stop);
    w.wait_stopped(STOP_WAIT);
    w.terminate(STOP_WAIT);
}

fn epoch_ms() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

/// The `r` part of a BGRA picture `width` pixels wide. The whole picture is shared, not copied.
fn crop(data: &Arc<Vec<u8>>, width: u32, r: Rect) -> Arc<Vec<u8>> {
    let w = width as usize;
    if r.x == 0 && r.y == 0 && r.width as usize == w && data.len() == w * (r.height as usize) * 4 {
        return Arc::clone(data);
    }
    let (rx, ry, rw, rh) = (
        r.x as usize,
        r.y as usize,
        r.width as usize,
        r.height as usize,
    );
    let mut out = Vec::with_capacity(rw * rh * 4);
    for row in ry..ry + rh {
        let start = (row * w + rx) * 4;
        match data.get(start..start + rw * 4) {
            Some(s) => out.extend_from_slice(s),
            None => return Arc::new(Vec::new()),
        }
    }
    Arc::new(out)
}

/// The worker thread plus the forwarder that turns its output into controller events.
pub struct ThreadWorker {
    tx: Mutex<Option<Sender<WorkerIn>>>,
    stopped: Arc<(Mutex<bool>, Condvar)>,
    join: Mutex<Option<std::thread::JoinHandle<()>>>,
}

impl ThreadWorker {
    pub fn spawn(cfg: super::sender::WorkerConfig, generation: u64, events: Sender<Event>) -> Self {
        let (tx, rx) = channel::<WorkerIn>();
        let (otx, orx) = channel::<WorkerOut>();
        let stopped = Arc::new((Mutex::new(false), Condvar::new()));
        let join = std::thread::Builder::new()
            .name("net-worker".into())
            .spawn(move || super::sender::run_worker(cfg, rx, otx))
            .ok();
        let flag = Arc::clone(&stopped);
        std::thread::spawn(move || {
            while let Ok(m) = orx.recv() {
                if matches!(m, WorkerOut::Stopped) {
                    let (l, c) = &*flag;
                    if let Ok(mut g) = l.lock() {
                        *g = true;
                        c.notify_all();
                    }
                }
                let _ = events.send(Event::Worker {
                    generation,
                    msg: WorkerMsg::Out(m),
                });
            }
            let _ = events.send(Event::Worker {
                generation,
                msg: WorkerMsg::Exited,
            });
        });
        Self {
            tx: Mutex::new(Some(tx)),
            stopped,
            join: Mutex::new(join),
        }
    }
}

impl WorkerHandle for ThreadWorker {
    fn post(&self, m: WorkerIn) {
        if matches!(m, WorkerIn::Stop)
            && let Ok(mut g) = self.stopped.0.lock()
        {
            *g = false;
        }
        if let Ok(g) = self.tx.lock()
            && let Some(tx) = g.as_ref()
        {
            let _ = tx.send(m);
        }
    }

    fn wait_stopped(&self, timeout: Duration) -> bool {
        let (l, c) = &*self.stopped;
        let Ok(g) = l.lock() else { return false };
        c.wait_timeout_while(g, timeout, |done| !*done)
            .map(|(g, _)| *g)
            .unwrap_or(false)
    }

    fn terminate(&self, timeout: Duration) {
        // Dropping the sender ends the worker loop; a thread blocked in a native call is waited
        // for only so long (it cannot be interrupted).
        if let Ok(mut g) = self.tx.lock() {
            g.take();
        }
        let handle = self.join.lock().ok().and_then(|mut j| j.take());
        if let Some(h) = handle {
            let end = Instant::now() + timeout;
            while !h.is_finished() && Instant::now() < end {
                std::thread::sleep(Duration::from_millis(20));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    #[derive(Default)]
    struct Log {
        posts: Mutex<Vec<String>>,
        windows: AtomicU32,
        destroyed: AtomicU32,
        invalidates: AtomicU32,
    }

    struct MockWorker(Arc<Log>);
    impl WorkerHandle for MockWorker {
        fn post(&self, m: WorkerIn) {
            let s = match m {
                WorkerIn::Start { targets, fps } => format!("start:{}:{fps}", targets.len()),
                WorkerIn::Targets(t) => format!("targets:{}", t.len()),
                WorkerIn::Frame(f) => format!("frame:{}x{}", f.width, f.height),
                WorkerIn::Audio { samples, .. } => format!("audio:{samples}"),
                WorkerIn::Stop => "stop".into(),
                WorkerIn::DebugGet => "debug".into(),
            };
            self.0.posts.lock().unwrap().push(s);
        }
        fn wait_stopped(&self, _t: Duration) -> bool {
            true
        }
        fn terminate(&self, _t: Duration) {}
    }

    struct MockWindow(Arc<Log>);
    impl NetWindow for MockWindow {
        fn resize(&self, _w: u32, _h: u32) {}
        fn set_frame_rate(&self, _f: u32) {}
        fn invalidate(&self) {
            self.0.invalidates.fetch_add(1, Ordering::SeqCst);
        }
        fn repaint(&self) {}
        fn destroy(&self) {
            self.0.destroyed.fetch_add(1, Ordering::SeqCst);
        }
    }

    struct MockDeps(Arc<Log>);
    impl NetDeps for MockDeps {
        fn create_worker(
            &mut self,
            _gen: u64,
            _e: Sender<Event>,
        ) -> Result<Box<dyn WorkerHandle>, String> {
            Ok(Box::new(MockWorker(Arc::clone(&self.0))))
        }
        fn create_window(
            &mut self,
            _seq: u64,
            _e: Sender<Event>,
            _s: Size,
            _f: u32,
        ) -> Box<dyn NetWindow> {
            self.0.windows.fetch_add(1, Ordering::SeqCst);
            Box::new(MockWindow(Arc::clone(&self.0)))
        }
    }

    fn settings(omt: bool, ndi: bool) -> NetSettings {
        NetSettings {
            omt: super::super::types::TargetSettings {
                enabled: omt,
                name: "A".into(),
            },
            fps: 30,
            ndi: super::super::types::TargetSettings {
                enabled: ndi,
                name: "N".into(),
            },
        }
    }

    fn ctrl(s: NetSettings, log: &Arc<Log>) -> NetController {
        let (c, _h, _rx) = NetController::new(
            s,
            Box::new(|| Size {
                width: 4,
                height: 2,
            }),
            None,
            Box::new(|_, _| {}),
            Box::new(MockDeps(Arc::clone(log))),
            false,
            Duration::from_millis(1),
        );
        c
    }

    fn posts(log: &Arc<Log>) -> Vec<String> {
        log.posts.lock().unwrap().clone()
    }

    #[test]
    fn enabling_starts_one_worker_and_one_window_and_sends_black_until_ready() {
        let log = Arc::new(Log::default());
        let mut c = ctrl(settings(true, true), &log);
        c.apply(settings(true, true));
        assert_eq!(log.windows.load(Ordering::SeqCst), 1);
        assert_eq!(posts(&log), vec!["start:2:30", "frame:4x2"]);
        assert_eq!(c.worker_starts, 1);
    }

    #[test]
    fn no_frame_is_sent_before_this_window_is_ready_and_none_after_a_wrong_size() {
        let log = Arc::new(Log::default());
        let mut c = ctrl(settings(true, false), &log);
        c.apply(settings(true, false));
        let before = posts(&log).len();
        let full = Arc::new(vec![9u8; 4 * 2 * 4]);
        let seq = c.win_seq;
        c.on_window(
            seq,
            WinEvent::Paint {
                width: 4,
                height: 2,
                data: Arc::clone(&full),
            },
        );
        assert_eq!(posts(&log).len(), before, "not ready: nothing sent");
        c.on_window(seq, WinEvent::Ready);
        c.on_window(
            seq,
            WinEvent::Paint {
                width: 5,
                height: 2,
                data: Arc::new(vec![0; 5 * 2 * 4]),
            },
        );
        assert_eq!(posts(&log).len(), before, "wrong size: dropped");
        c.on_window(
            seq,
            WinEvent::Paint {
                width: 4,
                height: 2,
                data: full,
            },
        );
        assert_eq!(posts(&log).last().map(String::as_str), Some("frame:4x2"));
    }

    #[test]
    fn a_stale_window_cannot_make_the_new_one_ready() {
        let log = Arc::new(Log::default());
        let mut c = ctrl(settings(true, false), &log);
        c.apply(settings(true, false));
        let old = c.win_seq;
        c.on_window(old, WinEvent::Gone);
        assert!(c.win.is_none());
        c.on_window(old, WinEvent::Ready);
        assert!(!c.ready);
    }

    #[test]
    fn turning_both_off_destroys_window_and_worker() {
        let log = Arc::new(Log::default());
        let mut c = ctrl(settings(true, false), &log);
        c.apply(settings(true, false));
        c.apply(settings(false, false));
        assert!(c.win.is_none());
        assert!(c.worker.is_none());
        assert_eq!(log.destroyed.load(Ordering::SeqCst), 1);
        assert_eq!(c.st[&NetId::Omt].state, State::Off);
    }

    #[test]
    fn switching_ndi_on_changes_targets_without_a_restart() {
        let log = Arc::new(Log::default());
        let mut c = ctrl(settings(true, false), &log);
        c.apply(settings(true, false));
        c.apply(settings(true, true));
        assert_eq!(posts(&log).last().map(String::as_str), Some("targets:2"));
        assert_eq!(c.worker_starts, 1);
    }

    #[test]
    fn the_crop_shares_the_whole_picture_and_cuts_a_rect() {
        let data: Arc<Vec<u8>> = Arc::new((0..(4 * 2 * 4) as u8).collect());
        let whole = crop(
            &data,
            4,
            Rect {
                x: 0,
                y: 0,
                width: 4,
                height: 2,
            },
        );
        assert!(Arc::ptr_eq(&whole, &data));
        let part = crop(
            &data,
            4,
            Rect {
                x: 1,
                y: 1,
                width: 2,
                height: 1,
            },
        );
        assert_eq!(part.len(), 8);
        assert_eq!(part[0], 20); // row 1, column 1: (1*4+1)*4
    }

    #[test]
    fn no_sound_warning_wins_and_clears_with_the_window() {
        let log = Arc::new(Log::default());
        let mut c = ctrl(settings(true, false), &log);
        c.apply(settings(true, false));
        c.cur.insert(NetId::Omt, "A".into());
        c.on_worker_status(
            NetId::Omt,
            StatusPatch {
                state: Some(State::Running),
                ..Default::default()
            },
        );
        let seq = c.win_seq;
        c.on_window(seq, WinEvent::Warning("no-sound".into()));
        assert_eq!(c.st[&NetId::Omt].warning.as_deref(), Some("no-sound"));
        c.destroy_window();
        assert_eq!(c.st[&NetId::Omt].warning, None);
    }

    /// A controller with its outputs on, whose worker says that every sender runs.
    fn sending(s: NetSettings, log: &Arc<Log>) -> NetController {
        let mut c = ctrl(s.clone(), log);
        c.apply(s);
        worker_runs(&mut c);
        c
    }

    fn worker_runs(c: &mut NetController) {
        let generation = c.worker_gen;
        for id in c.enabled_ids() {
            c.on_worker_message(
                generation,
                WorkerOut::Status(
                    id,
                    StatusPatch {
                        state: Some(State::Running),
                        ..Default::default()
                    },
                ),
            );
        }
    }

    fn picture(c: &mut NetController, level: u8) {
        let seq = c.win_seq;
        c.on_window(seq, WinEvent::Ready);
        // A rebuilt window counts only after its settle time.
        for t in &mut c.timers {
            if matches!(t.kind, TimerKind::Settle) {
                t.due = Instant::now();
            }
        }
        c.fire_due_timers();
        c.on_window(
            seq,
            WinEvent::Paint {
                width: 4,
                height: 2,
                data: Arc::new(vec![level; 4 * 2 * 4]),
            },
        );
    }

    fn fire_timers(c: &mut NetController) {
        for t in &mut c.timers {
            t.due = Instant::now();
        }
        c.fire_due_timers();
    }

    #[test]
    fn a_rebuilt_window_sends_no_black_while_its_capture_catches_up() {
        let log = Arc::new(Log::default());
        let mut c = sending(settings(true, false), &log);
        picture(&mut c, 9);
        c.on_window(c.win_seq, WinEvent::Gone);
        fire_timers(&mut c);
        assert_eq!(log.windows.load(Ordering::SeqCst), 2);
        // The worker has taken every frame so far: a new one would go out at once.
        c.in_flight_video = 0;
        let before = posts(&log).len();
        // At `output:ready` the newest captured picture is still the new window's black one.
        // Not through `picture`, which also lets the settle time pass.
        let seq = c.win_seq;
        c.on_window(seq, WinEvent::Ready);
        c.on_window(
            seq,
            WinEvent::Paint {
                width: 4,
                height: 2,
                data: Arc::new(vec![0; 4 * 2 * 4]),
            },
        );
        assert_eq!(posts(&log).len(), before, "the last good picture stays");
        fire_timers(&mut c);
        picture(&mut c, 9);
        assert_eq!(posts(&log).last().map(String::as_str), Some("frame:4x2"));
    }

    fn capture_fails(c: &mut NetController) {
        let seq = c.win_seq;
        c.on_window(seq, WinEvent::CaptureFailed);
    }

    fn shown(c: &NetController, id: NetId) -> (State, Option<&str>) {
        (c.st[&id].state, c.st[&id].message.as_deref())
    }

    #[test]
    fn an_output_runs_only_once_a_picture_was_captured() {
        let log = Arc::new(Log::default());
        let mut c = sending(settings(true, true), &log);
        for id in NetId::ALL {
            assert_eq!(shown(&c, id), (State::Starting, None));
        }
        picture(&mut c, 0); // Black on air is a picture too
        for id in NetId::ALL {
            assert_eq!(shown(&c, id), (State::Running, None));
        }
    }

    #[test]
    fn a_capture_that_never_starts_is_an_error_of_both_outputs() {
        let log = Arc::new(Log::default());
        let mut c = sending(settings(true, true), &log);
        capture_fails(&mut c);
        let omt =
            "OMT could not start: Windows refused to capture the output. Turn OMT off and on.";
        let ndi =
            "NDI could not start: Windows refused to capture the output. Turn NDI off and on.";
        assert_eq!(shown(&c, NetId::Omt), (State::Error, Some(omt)));
        assert_eq!(shown(&c, NetId::Ndi), (State::Error, Some(ndi)));
        assert!(c.win.is_some(), "the window stays and keeps trying");
        picture(&mut c, 9);
        assert_eq!(shown(&c, NetId::Omt), (State::Running, None));
    }

    #[test]
    fn a_capture_that_ends_in_the_show_is_an_error_and_sends_no_black() {
        let log = Arc::new(Log::default());
        let mut c = sending(settings(true, false), &log);
        picture(&mut c, 9);
        let before = posts(&log);
        capture_fails(&mut c);
        let text = "OMT stopped: Windows refused to capture the output. Turn OMT off and on.";
        assert_eq!(shown(&c, NetId::Omt), (State::Error, Some(text)));
        assert_eq!(shown(&c, NetId::Ndi), (State::Off, None));
        assert_eq!(posts(&log), before, "the worker repeats its last frame");
        picture(&mut c, 9);
        assert_eq!(shown(&c, NetId::Omt), (State::Running, None));
    }

    #[test]
    fn turning_an_output_off_and_on_clears_its_capture_error() {
        let log = Arc::new(Log::default());
        let mut c = sending(settings(true, false), &log);
        capture_fails(&mut c);
        c.apply(settings(false, false));
        c.apply(settings(true, false));
        worker_runs(&mut c);
        assert_eq!(shown(&c, NetId::Omt), (State::Starting, None));
    }

    #[test]
    fn turning_one_output_off_and_on_tries_a_new_window_and_sends_no_black() {
        let log = Arc::new(Log::default());
        let mut c = sending(settings(true, true), &log);
        picture(&mut c, 9);
        capture_fails(&mut c);
        c.apply(settings(true, false));
        let before = posts(&log);
        c.apply(settings(true, true));
        worker_runs(&mut c);
        assert_eq!(log.windows.load(Ordering::SeqCst), 2);
        assert_eq!(shown(&c, NetId::Omt).0, State::Error);
        assert_eq!(shown(&c, NetId::Ndi), (State::Starting, None));
        let sent = posts(&log)[before.len()..].to_vec();
        assert_eq!(sent, vec!["targets:2"]);
        picture(&mut c, 9);
        assert_eq!(shown(&c, NetId::Omt).0, State::Running);
        assert_eq!(shown(&c, NetId::Ndi).0, State::Running);
    }
}
