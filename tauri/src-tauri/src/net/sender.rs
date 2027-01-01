//! Sends frames and sound to every target and runs inside the output worker thread
//! (`src/main/omt/sender.ts`, `worker.ts`).
//!
//! One `FrameClock` paces video; the real `omt_send` blocks about 1/fps per call, so cadence
//! equals fps and nothing else paces it. Audio blocks arrive between sends and go out back to
//! back. A target without receivers gets nothing (no encoding for nobody); the count is asked at
//! every send, so a receiver that connects gets the last frame on the next tick.

use super::binding::{
    AudioBlock, FakeBinding, FakeStats, KEPT_FRAMES, LoadError, SenderBinding, VideoFrame,
};
use super::clock::{Frame, FrameClock};
use super::ndi::{NdiBinding, ndi_search_dirs};
use super::omt_lib::OmtBinding;
use super::types::{
    CREATE_FAILED, LIBRARY_MISSING, NDI_CREATE_FAILED, NDI_MISSING, NDI_TOO_OLD, NetId, State,
    StatusPatch, TargetSpec,
};
use serde_json::json;
use std::collections::{HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const POLL: Duration = Duration::from_millis(1000);
const SAMPLE_KEEP_MS: f64 = 10_000.0;
const SAMPLE_RATE: u32 = 48_000;

/// Where bindings come from and where statuses go (the worker's environment).
pub trait SenderEnv: Send {
    fn binding(&mut self, id: NetId) -> Result<Box<dyn SenderBinding>, LoadError>;
    fn report(&mut self, id: NetId, patch: StatusPatch);
}

fn load_message(id: NetId, e: &LoadError) -> &'static str {
    match (id, e) {
        (NetId::Ndi, LoadError::NdiOld(_)) => NDI_TOO_OLD,
        (NetId::Ndi, LoadError::NdiMissing(_)) => NDI_MISSING,
        (NetId::Ndi, _) => NDI_CREATE_FAILED,
        (NetId::Omt, LoadError::OmtMissing(_)) => LIBRARY_MISSING,
        (NetId::Omt, _) => CREATE_FAILED,
    }
}

fn create_message(id: NetId) -> &'static str {
    if id == NetId::Ndi {
        NDI_CREATE_FAILED
    } else {
        CREATE_FAILED
    }
}

struct Live {
    id: NetId,
    binding: Box<dyn SenderBinding>,
    handle: u64,
}

struct Sample {
    sent: u64,
    dropped: u64,
    at: f64,
}

fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

pub struct NetSender {
    env: Box<dyn SenderEnv>,
    clock: Option<FrameClock>,
    poll_due: Option<Instant>,
    live: Vec<Live>,
    /// Targets that could not start; left alone until they are unlisted.
    failed: HashSet<NetId>,
    fps: u32,
    prev: (u64, u64),
    samples: VecDeque<Sample>,
}

impl NetSender {
    pub fn new(env: Box<dyn SenderEnv>) -> Self {
        Self {
            env,
            clock: None,
            poll_due: None,
            live: Vec::new(),
            failed: HashSet::new(),
            fps: 30,
            prev: (0, 0),
            samples: VecDeque::new(),
        }
    }

    /// Starts from scratch (a stop first) with a new frame rate and target list.
    pub fn start(&mut self, targets: &[TargetSpec], fps: u32) {
        self.stop();
        self.fps = fps;
        self.set_targets(targets);
    }

    /// Makes the sender follow `targets`. A target whose id is new is created and reports; an id
    /// no longer listed is destroyed; the others (also failed ones) are untouched and the frame
    /// clock keeps its cadence. An empty list stops the clock (before anything is destroyed); a
    /// clock needed again is a new one.
    pub fn set_targets(&mut self, targets: &[TargetSpec]) {
        let ids: HashSet<NetId> = targets.iter().map(|t| t.id).collect();
        self.failed.retain(|id| ids.contains(id));
        let (keep, gone): (Vec<Live>, Vec<Live>) = std::mem::take(&mut self.live)
            .into_iter()
            .partition(|l| ids.contains(&l.id));
        if keep.is_empty() {
            self.stop_clock();
        }
        self.live = keep;
        for l in gone {
            self.release(l);
        }
        for t in targets {
            if self.failed.contains(&t.id) || self.live.iter().any(|l| l.id == t.id) {
                continue;
            }
            match self.open(t) {
                Some(l) => self.live.push(l),
                None => {
                    self.failed.insert(t.id);
                }
            }
        }
        if !self.live.is_empty() && self.clock.is_none() {
            self.start_clock();
        }
    }

    fn open(&mut self, t: &TargetSpec) -> Option<Live> {
        self.env.report(
            t.id,
            StatusPatch {
                state: Some(State::Starting),
                connections: Some(0),
                address: Some(None),
                ..Default::default()
            },
        );
        let mut binding = match self.env.binding(t.id) {
            Ok(b) => b,
            Err(e) => {
                self.env.report(
                    t.id,
                    StatusPatch {
                        state: Some(State::Error),
                        message: Some(load_message(t.id, &e).to_string()),
                        ..Default::default()
                    },
                );
                return None;
            }
        };
        let handle = binding.create(&t.name).unwrap_or(0);
        if handle == 0 {
            self.env.report(
                t.id,
                StatusPatch {
                    state: Some(State::Error),
                    message: Some(create_message(t.id).to_string()),
                    ..Default::default()
                },
            );
            return None;
        }
        let address = binding.address(handle);
        self.env.report(
            t.id,
            StatusPatch {
                state: Some(State::Running),
                connections: Some(0),
                address: Some(Some(address)),
                ..Default::default()
            },
        );
        Some(Live {
            id: t.id,
            binding,
            handle,
        })
    }

    fn release(&mut self, mut l: Live) {
        l.binding.destroy(l.handle);
        self.env.report(
            l.id,
            StatusPatch {
                state: Some(State::Off),
                connections: Some(0),
                address: Some(None),
                warning: Some(None),
                ..Default::default()
            },
        );
    }

    fn start_clock(&mut self) {
        // A new clock every time: a stopped clock keeps its last frame (stale slide).
        let mut c = FrameClock::new(self.fps);
        let now = Instant::now();
        c.start(now);
        self.clock = Some(c);
        self.prev = (0, 0);
        self.samples.clear();
        self.poll_due = Some(now + POLL);
    }

    fn stop_clock(&mut self) {
        if let Some(c) = self.clock.as_mut() {
            c.stop();
        }
        self.clock = None;
        self.poll_due = None;
    }

    pub fn frame(&mut self, f: Frame) {
        if let Some(c) = self.clock.as_mut() {
            c.push(f);
        }
    }

    /// `a` must be 48 kHz planar stereo with `a.len() == 2 * samples`.
    pub fn audio(&mut self, a: &[f32], samples: u32) {
        for l in &mut self.live {
            if connections_or_one(l) <= 0 {
                continue;
            }
            let _ = l.binding.send_audio(
                l.handle,
                &AudioBlock {
                    sample_rate: SAMPLE_RATE,
                    channels: 2,
                    samples,
                    data: a,
                },
            );
        }
    }

    /// Stops the clock first so nothing is sent after destroy.
    pub fn stop(&mut self) {
        self.stop_clock();
        let live = std::mem::take(&mut self.live);
        self.failed.clear();
        for l in live {
            self.release(l);
        }
    }

    /// The next moment `run` has work: a video tick or the status poll.
    pub fn next_deadline(&self) -> Option<Instant> {
        match (
            self.clock.as_ref().and_then(FrameClock::next_due),
            self.poll_due,
        ) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        }
    }

    /// Sends the video tick and polls the status when due.
    pub fn run(&mut self) {
        if let Some(mut clock) = self.clock.take() {
            let fps = self.fps;
            let live = &mut self.live;
            clock.run_due(&Instant::now, &mut |f| {
                for l in live.iter_mut() {
                    if connections_or_one(l) <= 0 {
                        continue;
                    }
                    let _ = l.binding.send_video(
                        l.handle,
                        &VideoFrame {
                            width: f.width,
                            height: f.height,
                            fps,
                            data: &f.data,
                        },
                    );
                }
            });
            self.clock = Some(clock);
        }
        if self.poll_due.is_some_and(|d| Instant::now() >= d) {
            self.poll();
            self.poll_due = Some(Instant::now() + POLL);
        }
    }

    fn poll(&mut self) {
        let now = now_ms();
        let st = self.clock.as_ref().map_or(self.prev, FrameClock::stats);
        self.samples.push_back(Sample {
            sent: st.0 - self.prev.0,
            dropped: st.1 - self.prev.1,
            at: now,
        });
        self.prev = st;
        while self
            .samples
            .front()
            .is_some_and(|s| now - s.at > SAMPLE_KEEP_MS)
        {
            self.samples.pop_front();
        }
        let samples: Vec<_> = self
            .samples
            .iter()
            .map(|s| json!({ "sent": s.sent, "dropped": s.dropped, "at": s.at }))
            .collect();
        let drops =
            omt_rs::port::drop_warning(json!(samples), json!(self.fps), now).unwrap_or(false);
        for l in &mut self.live {
            let mut patch = StatusPatch {
                connections: Some(i64::from(l.binding.connections(l.handle).unwrap_or(0))),
                ..Default::default()
            };
            // Frame drops only matter to OMT (NDI buffers inside its runtime).
            if l.id == NetId::Omt {
                patch.warning = Some(drops.then(|| "drops".to_string()));
            }
            self.env.report(l.id, patch);
        }
    }
}

/// True when the count cannot be read: sending to nobody is better than a silent receiver.
fn connections_or_one(l: &mut Live) -> i32 {
    l.binding.connections(l.handle).unwrap_or(1)
}

// ---- the worker thread ----------------------------------------------------------------------

pub enum WorkerIn {
    Start { targets: Vec<TargetSpec>, fps: u32 },
    Targets(Vec<TargetSpec>),
    Frame(Frame),
    Audio { data: Vec<f32>, samples: u32 },
    Stop,
    DebugGet,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AckKind {
    Video,
    Audio,
}

#[derive(Clone, Debug, Default)]
pub struct FakeTargetDebug {
    pub id: Option<NetId>,
    pub count: u64,
    pub formats: Vec<String>,
    pub last: Option<(u32, u32, u32)>,
    pub last_px: Option<[[u8; 3]; 3]>,
}

#[derive(Clone, Debug, Default)]
pub struct FakeDebug {
    pub first_px: Option<[[u8; 3]; 3]>,
    pub last_px: Option<[[u8; 3]; 3]>,
    pub black_after_content: u64,
    pub audio_blocks: u64,
    /// Peak of the last second, and of each block kept (`KEPT_PEAKS`), oldest first.
    pub audio_peak: f32,
    pub audio_peaks: Vec<f32>,
    pub last_audio_len: usize,
    pub targets: Vec<FakeTargetDebug>,
}

pub enum WorkerOut {
    Status(NetId, StatusPatch),
    Stopped,
    Ack(AckKind),
    Debug {
        count: u64,
        sizes: Vec<String>,
        extra: Option<FakeDebug>,
    },
}

/// How a worker gets its bindings.
#[derive(Clone, Debug)]
pub struct WorkerConfig {
    /// `libomt` replaced by the recording fake.
    pub fake: bool,
    /// `None`: the real runtime; `Some(false)`... see `FakeNdi`.
    pub fake_ndi: FakeNdi,
    pub lib_dir: Option<PathBuf>,
    /// Receivers the fake senders report (soak idle mode: 0).
    pub receivers: i32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FakeNdi {
    Real,
    Fake,
    Missing,
}

struct WorkerEnv {
    cfg: WorkerConfig,
    out: Sender<WorkerOut>,
    fake_omt: Option<Arc<Mutex<FakeStats>>>,
    fake_ndi: Option<Arc<Mutex<FakeStats>>>,
}

impl SenderEnv for WorkerEnv {
    fn binding(&mut self, id: NetId) -> Result<Box<dyn SenderBinding>, LoadError> {
        match id {
            NetId::Omt => {
                if self.cfg.fake {
                    let b = FakeBinding::new(NetId::Omt, self.cfg.receivers);
                    self.fake_omt = Some(Arc::clone(&b.stats));
                    return Ok(Box::new(b));
                }
                let dir =
                    self.cfg.lib_dir.clone().ok_or_else(|| {
                        LoadError::OmtMissing("libomt directory not found".into())
                    })?;
                Ok(Box::new(OmtBinding::load(&dir)?))
            }
            NetId::Ndi => match self.cfg.fake_ndi {
                FakeNdi::Missing => Err(LoadError::NdiMissing("simulated missing runtime".into())),
                FakeNdi::Fake => {
                    let b = FakeBinding::new(NetId::Ndi, self.cfg.receivers);
                    self.fake_ndi = Some(Arc::clone(&b.stats));
                    Ok(Box::new(b))
                }
                FakeNdi::Real => {
                    let pf = std::env::var("ProgramFiles").unwrap_or_default();
                    let dirs = ndi_search_dirs(&|k| std::env::var(k).ok(), &pf);
                    Ok(Box::new(NdiBinding::load(&dirs)?))
                }
            },
        }
    }

    fn report(&mut self, id: NetId, patch: StatusPatch) {
        let _ = self.out.send(WorkerOut::Status(id, patch));
    }
}

fn fake_target(id: NetId, s: &Option<Arc<Mutex<FakeStats>>>) -> FakeTargetDebug {
    let mut t = FakeTargetDebug {
        id: Some(id),
        ..Default::default()
    };
    if let Some(Ok(s)) = s.as_ref().map(|s| s.lock()) {
        t.count = s.count;
        t.formats = s.format_order.clone();
        t.last = s.frames.last().map(|f| (f.width, f.height, f.fps));
        t.last_px = s.last_px;
    }
    t
}

/// Runs the worker until `rx` closes. Every message is answered like the TS worker does.
pub fn run_worker(cfg: WorkerConfig, rx: Receiver<WorkerIn>, out: Sender<WorkerOut>) {
    let env = WorkerEnv {
        cfg,
        out: out.clone(),
        fake_omt: None,
        fake_ndi: None,
    };
    // The sender owns the env; debug reads go through shared stats handles taken from it.
    let handles = Arc::new(Mutex::new((
        None::<Arc<Mutex<FakeStats>>>,
        None::<Arc<Mutex<FakeStats>>>,
    )));
    let mut sender = NetSender::new(Box::new(TrackedEnv {
        inner: env,
        handles: Arc::clone(&handles),
    }));
    loop {
        let wait = sender
            .next_deadline()
            .map_or(Duration::from_secs(3600), |d| {
                d.saturating_duration_since(Instant::now())
            });
        match rx.recv_timeout(wait) {
            Ok(WorkerIn::Start { targets, fps }) => sender.start(&targets, fps),
            Ok(WorkerIn::Targets(t)) => sender.set_targets(&t),
            Ok(WorkerIn::Frame(f)) => {
                sender.frame(f);
                let _ = out.send(WorkerOut::Ack(AckKind::Video));
            }
            Ok(WorkerIn::Audio { data, samples }) => {
                sender.audio(&data, samples);
                let _ = out.send(WorkerOut::Ack(AckKind::Audio));
            }
            Ok(WorkerIn::Stop) => {
                sender.stop();
                let _ = out.send(WorkerOut::Stopped);
            }
            Ok(WorkerIn::DebugGet) => {
                let (omt, ndi) = handles.lock().map(|h| h.clone()).unwrap_or((None, None));
                let (count, sizes) = match omt.as_ref().and_then(|s| s.lock().ok()) {
                    Some(s) => {
                        let mut sizes: Vec<String> = Vec::new();
                        for f in &s.format_order {
                            let size = f.split('@').next().unwrap_or("").to_string();
                            if !sizes.contains(&size) {
                                sizes.push(size);
                            }
                        }
                        (s.count, sizes)
                    }
                    None => (0, Vec::new()),
                };
                let extra = omt.as_ref().map(|s| {
                    let s = s.lock().ok();
                    FakeDebug {
                        first_px: s.as_ref().and_then(|s| s.first_px),
                        last_px: s.as_ref().and_then(|s| s.last_px),
                        black_after_content: s.as_ref().map_or(0, |s| s.black_after_content),
                        audio_blocks: s.as_ref().map_or(0, |s| s.audio),
                        audio_peak: s.as_ref().map_or(0.0, |s| {
                            let last_second = s.peaks.iter().rev().take(KEPT_FRAMES);
                            last_second.copied().fold(0.0, f32::max)
                        }),
                        audio_peaks: s.as_ref().map_or_else(Vec::new, |s| s.peaks.clone()),
                        last_audio_len: s.as_ref().map_or(0, |s| s.last_audio_len),
                        targets: Vec::new(),
                    }
                });
                let extra = if omt.is_some() || ndi.is_some() {
                    let mut e = extra.unwrap_or_default();
                    e.targets = vec![fake_target(NetId::Omt, &omt), fake_target(NetId::Ndi, &ndi)];
                    Some(e)
                } else {
                    None
                };
                let _ = out.send(WorkerOut::Debug {
                    count,
                    sizes,
                    extra,
                });
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        sender.run();
    }
    sender.stop();
}

/// Remembers the latest fake stats handles so `DebugGet` can read them after the sender took the env.
struct TrackedEnv {
    inner: WorkerEnv,
    handles: Arc<Mutex<(Option<Arc<Mutex<FakeStats>>>, Option<Arc<Mutex<FakeStats>>>)>>,
}

impl SenderEnv for TrackedEnv {
    fn binding(&mut self, id: NetId) -> Result<Box<dyn SenderBinding>, LoadError> {
        let b = self.inner.binding(id)?;
        if let Ok(mut h) = self.handles.lock() {
            h.0.clone_from(&self.inner.fake_omt);
            h.1.clone_from(&self.inner.fake_ndi);
        }
        Ok(b)
    }

    fn report(&mut self, id: NetId, patch: StatusPatch) {
        self.inner.report(id, patch);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::channel;

    fn cfg() -> WorkerConfig {
        WorkerConfig {
            fake: true,
            fake_ndi: FakeNdi::Fake,
            lib_dir: None,
            receivers: 1,
        }
    }

    fn spec(id: NetId, name: &str) -> TargetSpec {
        TargetSpec {
            id,
            name: name.into(),
        }
    }

    fn drain(rx: &Receiver<WorkerOut>) -> Vec<WorkerOut> {
        std::iter::from_fn(|| rx.recv_timeout(Duration::from_millis(300)).ok()).collect()
    }

    #[test]
    fn start_reports_starting_then_running_and_sends_frames() {
        let (tx, rx) = channel();
        let (otx, orx) = channel();
        let t = std::thread::spawn(move || run_worker(cfg(), rx, otx));
        tx.send(WorkerIn::Start {
            targets: vec![spec(NetId::Omt, "A")],
            fps: 60,
        })
        .unwrap();
        tx.send(WorkerIn::Frame(Frame {
            width: 2,
            height: 2,
            data: Arc::new(vec![255; 16]),
        }))
        .unwrap();
        std::thread::sleep(Duration::from_millis(200));
        tx.send(WorkerIn::DebugGet).unwrap();
        tx.send(WorkerIn::Stop).unwrap();
        let out = drain(&orx);
        drop(tx);
        t.join().unwrap();
        let states: Vec<State> = out
            .iter()
            .filter_map(|m| match m {
                WorkerOut::Status(NetId::Omt, p) => p.state,
                _ => None,
            })
            .collect();
        assert_eq!(&states[..2], &[State::Starting, State::Running]);
        assert!(states.contains(&State::Off));
        let dbg = out.iter().find_map(|m| match m {
            WorkerOut::Debug { count, sizes, .. } => Some((*count, sizes.clone())),
            _ => None,
        });
        let (count, sizes) = dbg.unwrap();
        assert!(
            count >= 5,
            "60 fps for 0.2 s sends several frames, got {count}"
        );
        assert_eq!(sizes, vec!["2x2".to_string()]);
        assert!(out.iter().any(|m| matches!(m, WorkerOut::Stopped)));
    }

    #[test]
    fn missing_ndi_runtime_is_an_error_not_a_crash() {
        let mut c = cfg();
        c.fake_ndi = FakeNdi::Missing;
        let (tx, rx) = channel();
        let (otx, orx) = channel();
        let t = std::thread::spawn(move || run_worker(c, rx, otx));
        tx.send(WorkerIn::Start {
            targets: vec![spec(NetId::Ndi, "N")],
            fps: 30,
        })
        .unwrap();
        tx.send(WorkerIn::Stop).unwrap();
        let out = drain(&orx);
        drop(tx);
        t.join().unwrap();
        let msg = out.iter().find_map(|m| match m {
            WorkerOut::Status(NetId::Ndi, p) if p.state == Some(State::Error) => p.message.clone(),
            _ => None,
        });
        assert_eq!(msg.as_deref(), Some(NDI_MISSING));
    }
}
