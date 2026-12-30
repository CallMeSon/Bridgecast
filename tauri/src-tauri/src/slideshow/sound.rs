//! PowerPoint's sound (port of `SlideSound` and its helpers in `src/main/slideshow/audio-pipe.ts`):
//! the level and mute that go to PowerPoint's own Windows audio session, and the PCM the helper
//! sends over a named pipe, cut into 10 ms blocks and handed to every output window.

use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

/// Frames in one block sent to the output windows: 10 ms at 48 kHz (same as the OMT tap).
pub const PCM_FRAMES: usize = 480;
const BYTES_PER_FRAME: usize = 8; // 2 channels x float32

/// The note when PowerPoint's sound cannot be routed through the app.
pub const DEFAULT_DEVICE_SOUND: &str = "PowerPoint sound plays on this PC's default device only.";

/// What PowerPoint's own audio session is set to: level 0..1 and mute.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SessionSound {
    pub volume: f64,
    pub muted: bool,
}

/// How the engine reports PowerPoint's sound route.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AudioReport {
    /// `pipe`, `fallback`, `device` or `none`.
    pub mode: String,
    pub pipe: Option<String>,
    pub note: Option<String>,
}

impl AudioReport {
    pub fn none() -> Self {
        Self {
            mode: "none".into(),
            pipe: None,
            note: None,
        }
    }
}

/// A native deck's slide is the shown slide (it may be hidden by Black or KV).
pub fn native_live(program: &Value) -> bool {
    audio_pipe_rs::port::native_live(program.clone()).unwrap_or(false)
}

/// PowerPoint's sound is wanted in the outputs while a native slide is on air and not covered by
/// Black or a KV. Freeze does not silence it.
pub fn sound_wanted(program: &Value) -> bool {
    audio_pipe_rs::port::sound_wanted(program.clone()).unwrap_or(false)
}

/// A web page's sound is wanted in the outputs while its page is on air and neither Black nor a
/// KV covers it (`webSoundWanted`, gated against the TS).
pub fn web_sound_wanted(program: &Value) -> bool {
    audio_pipe_rs::port::web_sound_wanted(program.clone()).unwrap_or(false)
}

/// The level a web page plays at: deck volume times master, at most 1 (the volume of
/// `pptSessionSound`). `deck` is a deck's `audio`; without one it is 100 %.
pub fn page_level(deck: &Value, audio: &Value) -> f64 {
    let part = |v: &Value| v.as_f64().unwrap_or(100.0) / 100.0;
    (part(&deck["volume"]) * part(&audio["masterVolume"])).clamp(0.0, 1.0)
}

/// Whether the web page on air must be silent on this PC: covered by Black or a KV, muted by the
/// deck or the master, or at level 0 (`webPageSound` of `audio-pipe.ts`).
pub fn web_page_muted(program: &Value, audio: &Value) -> bool {
    let deck = &program["shown"]["audio"];
    !web_sound_wanted(program)
        || deck["muted"].as_bool() == Some(true)
        || audio["muted"].as_bool() == Some(true)
        || page_level(deck, audio) == 0.0
}

/// Deck level times master (at most 1), muted when either is muted or Black/KV covers the slide.
/// `None` when no native slide is shown: the session goes back to what it was.
/// The rule is `sessionSound` of `audio-pipe.ts` (`audio-pipe-rs`, gated against the TS).
pub fn session_sound(program: &Value, audio: &Value) -> Option<SessionSound> {
    let out = audio_pipe_rs::port::session_sound(program.clone(), audio.clone())
        .ok()
        .flatten()?;
    Some(SessionSound {
        volume: out["volume"].as_f64().unwrap_or(1.0),
        muted: out["muted"].as_bool().unwrap_or(true),
    })
}

/// Turns the bridge's raw PCM (interleaved float32 little-endian, 48 kHz, stereo, no header) into
/// planar 10 ms blocks of bytes (480 left floats, then 480 right floats). Chunks can split a
/// sample anywhere.
pub struct PcmBlocker {
    buf: Vec<u8>,
    filled: usize,
}

impl Default for PcmBlocker {
    fn default() -> Self {
        Self::new()
    }
}

impl PcmBlocker {
    pub fn new() -> Self {
        Self {
            buf: vec![0; PCM_FRAMES * BYTES_PER_FRAME],
            filled: 0,
        }
    }

    pub fn push(&mut self, chunk: &[u8]) -> Vec<Vec<u8>> {
        let mut out = Vec::new();
        let mut at = 0;
        while at < chunk.len() {
            let n = (chunk.len() - at).min(self.buf.len() - self.filled);
            self.buf[self.filled..self.filled + n].copy_from_slice(&chunk[at..at + n]);
            self.filled += n;
            at += n;
            if self.filled == self.buf.len() {
                out.push(self.to_block());
                self.filled = 0;
            }
        }
        out
    }

    /// Forget a half block (a new connection starts on a frame boundary).
    pub fn reset(&mut self) {
        self.filled = 0;
    }

    fn to_block(&self) -> Vec<u8> {
        let mut data = vec![0u8; PCM_FRAMES * 8];
        for i in 0..PCM_FRAMES {
            let src = i * BYTES_PER_FRAME;
            data[i * 4..i * 4 + 4].copy_from_slice(&self.buf[src..src + 4]);
            let r = (PCM_FRAMES + i) * 4;
            data[r..r + 4].copy_from_slice(&self.buf[src + 4..src + 8]);
        }
        data
    }
}

/// What the pipe reader calls for every block.
pub type BlockFn = Arc<dyn Fn(&[u8]) + Send + Sync>;

/// One window's way to receive a block; returns false when the window is gone.
pub type BlockSink = Box<dyn Fn(&[u8]) -> bool + Send + Sync>;

/// The output windows' sinks. Blocks go to all of them while PowerPoint's sound is wanted (a native
/// slide is on air) and are dropped otherwise.
#[derive(Default)]
pub struct PcmFanout {
    sinks: Mutex<Vec<(String, BlockSink)>>,
    wanted: AtomicBool,
    /// Blocks handed to at least one window (tests read it).
    posted: AtomicU64,
}

impl PcmFanout {
    pub fn len(&self) -> usize {
        self.sinks.lock().map_or(0, |s| s.len())
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// A new sink for a window replaces its old one.
    pub fn add(&self, window: &str, sink: BlockSink) {
        if let Ok(mut s) = self.sinks.lock() {
            s.retain(|(w, _)| w != window);
            s.push((window.to_string(), sink));
        }
    }

    /// True when the window had a sink.
    pub fn remove(&self, window: &str) -> bool {
        let Ok(mut s) = self.sinks.lock() else {
            return false;
        };
        let before = s.len();
        s.retain(|(w, _)| w != window);
        s.len() < before
    }

    pub fn set_wanted(&self, wanted: bool) {
        self.wanted.store(wanted, Ordering::Relaxed);
    }

    pub fn post(&self, block: &[u8]) {
        if !self.wanted.load(Ordering::Relaxed) {
            return;
        }
        if let Ok(mut s) = self.sinks.lock() {
            s.retain(|(_, sink)| sink(block));
            if !s.is_empty() {
                self.posted.fetch_add(1, Ordering::Relaxed);
            }
        }
    }

    pub fn posted(&self) -> u64 {
        self.posted.load(Ordering::Relaxed)
    }
}

/// Reads a named pipe and calls `on_block` for every 10 ms. The bridge serves one reader and serves
/// again after a disconnect, so a closed or missing pipe is retried until `open(None)`.
pub struct PcmPipe {
    on_block: BlockFn,
    retry: Duration,
    state: Mutex<PipeState>,
    gen_id: Arc<AtomicU64>,
}

struct PipeState {
    path: Option<String>,
    thread: Option<thread::JoinHandle<()>>,
}

impl PcmPipe {
    pub fn new(on_block: BlockFn, retry: Duration) -> Self {
        Self {
            on_block,
            retry,
            state: Mutex::new(PipeState {
                path: None,
                thread: None,
            }),
            gen_id: Arc::new(AtomicU64::new(0)),
        }
    }

    /// Reads `path` (None = stop). The same path keeps the connection.
    pub fn open(&self, path: Option<&str>) {
        let Ok(mut st) = self.state.lock() else {
            return;
        };
        if st.path.as_deref() == path {
            return;
        }
        let mine = self.gen_id.fetch_add(1, Ordering::SeqCst) + 1;
        if let Some(t) = st.thread.take() {
            cancel_blocked_read(&t);
        }
        st.path = path.map(ToString::to_string);
        let Some(path) = st.path.clone() else { return };
        let gen_id = Arc::clone(&self.gen_id);
        let on_block = Arc::clone(&self.on_block);
        let retry = self.retry;
        st.thread = thread::Builder::new()
            .name("ppt-audio-pipe".into())
            .spawn(move || read_pipe(&path, mine, &gen_id, &*on_block, retry))
            .ok();
    }

    #[cfg(test)]
    fn active_path(&self) -> Option<String> {
        self.state.lock().ok().and_then(|s| s.path.clone())
    }
}

impl Drop for PcmPipe {
    fn drop(&mut self) {
        self.open(None);
    }
}

fn read_pipe(path: &str, mine: u64, gen_id: &AtomicU64, on_block: &dyn Fn(&[u8]), retry: Duration) {
    use std::io::Read;
    let mut blocker = PcmBlocker::new();
    let mut chunk = vec![0u8; 16 * 1024];
    while gen_id.load(Ordering::SeqCst) == mine {
        blocker.reset();
        if let Ok(mut f) = std::fs::File::open(path) {
            while gen_id.load(Ordering::SeqCst) == mine {
                match f.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if gen_id.load(Ordering::SeqCst) != mine {
                            return;
                        }
                        for b in blocker.push(&chunk[..n]) {
                            on_block(&b);
                        }
                    }
                }
            }
        }
        // Connection errors (no server yet, pipe closed) are not fatal; one retry per failure.
        thread::sleep(retry);
    }
}

/// A read on a named pipe blocks until the helper writes; this wakes it so the reader can end.
#[cfg(windows)]
fn cancel_blocked_read(t: &thread::JoinHandle<()>) {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::IO::CancelSynchronousIo;
    // SAFETY: the handle belongs to a thread we own and have not joined yet.
    unsafe {
        let _ = CancelSynchronousIo(HANDLE(t.as_raw_handle()));
    }
}

#[cfg(not(windows))]
fn cancel_blocked_read(_t: &thread::JoinHandle<()>) {}

/// The sound of the native deck on air: session level to the engine, route and note to the
/// operator, PCM to the output windows.
pub struct SlideSound {
    fanout: Arc<PcmFanout>,
    pipe: PcmPipe,
    state: Mutex<SoundState>,
    set_sound: Sender<Option<SessionSound>>,
    on_note: Box<dyn Fn(Option<String>) + Send + Sync>,
    on_route: Box<dyn Fn(&str) + Send + Sync>,
}

struct SoundState {
    route: AudioReport,
    /// Per-deck pipes for `ppt-player-host` (empty for PowerPoint's single shared pipe).
    deck_pipes: HashMap<String, String>,
    last_sound: Option<String>,
    note: Option<String>,
    last: Option<(Value, Value)>,
    /// The helper's pipe for the web deck on air (web-bridge), `None` otherwise.
    web_pipe: Option<String>,
}

impl SoundState {
    fn native_pipe(&self, program: Option<&Value>) -> Option<&str> {
        if self.route.mode != "pipe" {
            return None;
        }
        if !self.deck_pipes.is_empty() {
            let shown_id = program.and_then(|p| p["shown"]["deckId"].as_str())?;
            return self.deck_pipes.get(shown_id).map(String::as_str);
        }
        self.route.pipe.as_deref()
    }
}

impl SlideSound {
    /// `set_sound` applies the level to PowerPoint's session (blocking; called from one worker
    /// thread, in order).
    pub fn new(
        set_sound: Arc<dyn Fn(Option<SessionSound>) -> Result<(), String> + Send + Sync>,
        on_note: Box<dyn Fn(Option<String>) + Send + Sync>,
        on_route: Box<dyn Fn(&str) + Send + Sync>,
    ) -> Arc<Self> {
        let fanout = Arc::new(PcmFanout::default());
        let posted = Arc::clone(&fanout);
        let pipe = PcmPipe::new(
            Arc::new(move |b: &[u8]| posted.post(b)),
            Duration::from_millis(500),
        );
        let (tx, rx) = channel::<Option<SessionSound>>();
        // One worker keeps the requests in order and off the caller's thread (the caller may hold
        // the app state lock; a request takes up to 5 s).
        let _ = thread::Builder::new()
            .name("ppt-session-sound".into())
            .spawn(move || {
                while let Ok(mut want) = rx.recv() {
                    // Only the newest wish matters.
                    while let Ok(newer) = rx.try_recv() {
                        want = newer;
                    }
                    if let Err(e) = set_sound(want) {
                        eprintln!("[slideshow] PowerPoint level could not be set: {e}");
                    }
                }
            });
        Arc::new(Self {
            fanout,
            pipe,
            state: Mutex::new(SoundState {
                route: AudioReport::none(),
                deck_pipes: HashMap::new(),
                last_sound: None,
                note: None,
                last: None,
                web_pipe: None,
            }),
            set_sound: tx,
            on_note,
            on_route,
        })
    }

    pub fn fanout(&self) -> &Arc<PcmFanout> {
        &self.fanout
    }

    /// The route mode the operator's sound controls follow.
    pub fn route_mode(&self) -> String {
        self.state
            .lock()
            .map_or_else(|_| "none".to_string(), |s| s.route.mode.clone())
    }

    pub fn note(&self) -> Option<String> {
        self.state.lock().ok().and_then(|s| s.note.clone())
    }

    /// The engine's sound route changed (a session opened, the helper stopped, a foreign PowerPoint).
    pub fn engine_audio(&self, report: AudioReport) {
        let (changed, last) = {
            let Ok(mut st) = self.state.lock() else {
                return;
            };
            let changed = report.mode != st.route.mode;
            if report.mode == "none" {
                st.deck_pipes.clear();
            }
            st.route = report.clone();
            st.last_sound = None;
            (changed, st.last.clone())
        };
        if changed {
            (self.on_route)(&report.mode);
        }
        match last {
            Some((p, a)) => self.program(&p, &a),
            None => {
                self.apply_route(None);
                self.set_note(None);
            }
        }
    }

    /// Registers or removes one player deck's audio pipe. Opening the next deck in advance does
    /// not disturb the deck currently on air; closing a deck removes its pipe.
    pub fn set_deck_pipe(&self, deck_id: &str, path: Option<String>) {
        let last = {
            let Ok(mut st) = self.state.lock() else {
                return;
            };
            match path {
                Some(p) => {
                    st.deck_pipes.insert(deck_id.to_string(), p);
                }
                None => {
                    if st.deck_pipes.remove(deck_id).is_none() {
                        return;
                    }
                }
            }
            st.last.clone()
        };
        self.apply_route(last.as_ref().map(|(p, _)| p));
    }

    /// The pipe of the web deck that just went on air (`None` when none is). One reader at a time:
    /// a native slide and a web page are never on air together, so switching decks closes the
    /// old connection and opens the new one.
    pub fn set_web_pipe(&self, path: Option<String>) {
        let last = {
            let Ok(mut st) = self.state.lock() else {
                return;
            };
            if st.web_pipe == path {
                return;
            }
            st.web_pipe = path;
            st.last.clone()
        };
        self.apply_route(last.as_ref().map(|(p, _)| p));
    }

    /// The program state or the sound settings changed.
    pub fn program(&self, program: &Value, audio: &Value) {
        let (note, want, send) = {
            let Ok(mut st) = self.state.lock() else {
                return;
            };
            st.last = Some((program.clone(), audio.clone()));
            let live = native_live(program);
            let degraded = st.route.mode == "fallback"
                || st.route.mode == "device"
                || st.route.note.is_some()
                || (st.route.mode == "pipe" && st.route.pipe.is_none() && st.deck_pipes.is_empty());
            let note = if live && degraded {
                Some(
                    st.route
                        .note
                        .clone()
                        .unwrap_or_else(|| DEFAULT_DEVICE_SOUND.to_string()),
                )
            } else {
                None
            };
            let want = session_sound(program, audio);
            let key = want.map_or_else(
                || "restore".to_string(),
                |w| format!("{}:{}", w.volume, w.muted),
            );
            let send = st.last_sound.as_deref() != Some(key.as_str());
            if send {
                st.last_sound = Some(key);
            }
            (note, want, send)
        };
        self.apply_route(Some(program));
        self.set_note(note);
        if send {
            let _ = self.set_sound.send(want);
        }
    }

    /// Reads the pipe of the deck on air: PowerPoint's single pipe, the player deck's own pipe,
    /// or the web-bridge helper's pipe (web page). Black and the KV only stop the forwarding, so
    /// the reading resumes without a reconnect.
    fn apply_route(&self, program: Option<&Value>) {
        let (native_path, web_pipe) = self
            .state
            .lock()
            .map(|s| {
                (
                    s.native_pipe(program).map(ToString::to_string),
                    s.web_pipe.clone(),
                )
            })
            .unwrap_or((None, None));
        let web_on_air = program.is_some_and(|p| !p["shown"]["web"].is_null());
        self.pipe.open(if web_on_air {
            web_pipe.as_deref()
        } else {
            native_path.as_deref()
        });
        let native_want = program.is_some_and(sound_wanted) && native_path.is_some();
        let web_want = program.is_some_and(web_sound_wanted) && web_pipe.is_some();
        self.fanout.set_wanted(native_want || web_want);
    }

    fn set_note(&self, n: Option<String>) {
        {
            let Ok(mut st) = self.state.lock() else {
                return;
            };
            if st.note == n {
                return;
            }
            st.note.clone_from(&n);
        }
        (self.on_note)(n);
    }

    pub fn dispose(&self) {
        self.pipe.open(None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn native(volume: f64, muted: bool) -> Value {
        json!({
            "shown": { "playback": "native", "audio": { "volume": volume, "muted": muted } },
            "black": false, "kv": false
        })
    }

    #[test]
    fn a_web_page_is_muted_off_air_covered_muted_or_at_level_zero() {
        let web = |volume: f64, muted: bool| {
            json!({
                "shown": { "web": { "deckId": "a" },
                           "audio": { "volume": volume, "muted": muted } },
                "black": false, "kv": false, "kvUrl": "k"
            })
        };
        let on = json!({ "masterVolume": 100, "muted": false });
        assert!(!web_page_muted(&web(100.0, false), &on));
        let mut off_air = web(100.0, false);
        off_air["shown"] = Value::Null;
        off_air["kvUrl"] = Value::Null;
        assert!(web_page_muted(&off_air, &on));
        for cover in ["black", "kv"] {
            let mut covered = web(100.0, false);
            covered[cover] = json!(true);
            assert!(web_page_muted(&covered, &on), "{cover}");
        }
        assert!(web_page_muted(&web(100.0, true), &on), "deck Mute");
        assert!(web_page_muted(&web(0.0, false), &on), "deck volume 0");
        let muted = json!({ "masterVolume": 100, "muted": true });
        assert!(web_page_muted(&web(100.0, false), &muted), "master Mute");
        let silent = json!({ "masterVolume": 0, "muted": false });
        assert!(
            web_page_muted(&web(100.0, false), &silent),
            "master volume 0"
        );
    }

    #[test]
    fn a_web_page_plays_at_deck_times_master_at_most_one() {
        let half = json!({ "masterVolume": 50 });
        assert!((page_level(&json!({ "volume": 50 }), &half) - 0.25).abs() < 1e-9);
        assert!((page_level(&json!({ "volume": 400 }), &half) - 1.0).abs() < 1e-9);
        assert!((page_level(&Value::Null, &half) - 0.5).abs() < 1e-9);
    }

    #[test]
    fn session_sound_is_deck_times_master_capped() {
        let a = json!({ "masterVolume": 50, "muted": false });
        let s = session_sound(&native(80.0, false), &a).unwrap();
        assert!((s.volume - 0.4).abs() < 1e-9);
        assert!(!s.muted);
        // A boosted deck never goes above 100%.
        let boost = session_sound(&native(400.0, false), &json!({ "masterVolume": 100 })).unwrap();
        assert!((boost.volume - 1.0).abs() < 1e-9);
    }

    #[test]
    fn session_sound_mutes_on_deck_master_or_black() {
        let a = json!({ "masterVolume": 100, "muted": false });
        assert!(session_sound(&native(100.0, true), &a).unwrap().muted);
        assert!(
            session_sound(
                &native(100.0, false),
                &json!({ "masterVolume": 100, "muted": true })
            )
            .unwrap()
            .muted
        );
        let mut p = native(100.0, false);
        p["black"] = json!(true);
        let s = session_sound(&p, &a).unwrap();
        assert!(s.muted);
        assert!(
            (s.volume - 1.0).abs() < 1e-9,
            "the level is kept while muted"
        );
    }

    #[test]
    fn no_native_slide_restores() {
        let a = json!({ "masterVolume": 100 });
        assert!(session_sound(&json!({ "shown": { "playback": "images" } }), &a).is_none());
        assert!(session_sound(&json!({ "shown": null }), &a).is_none());
        assert!(!sound_wanted(&json!({ "shown": { "playback": "vector" } })));
    }

    #[test]
    fn blocker_makes_planar_blocks_across_split_chunks() {
        let mut bytes = Vec::new();
        for i in 0..PCM_FRAMES {
            bytes.extend_from_slice(&(i as f32).to_le_bytes());
            bytes.extend_from_slice(&(-(i as f32)).to_le_bytes());
        }
        let mut b = PcmBlocker::new();
        assert!(b.push(&bytes[..13]).is_empty());
        let blocks = b.push(&bytes[13..]);
        assert_eq!(blocks.len(), 1);
        let block = &blocks[0];
        assert_eq!(block.len(), PCM_FRAMES * 8);
        let f = |at: usize| f32::from_le_bytes(block[at * 4..at * 4 + 4].try_into().unwrap());
        assert_eq!(f(0), 0.0);
        assert_eq!(f(5), 5.0);
        assert_eq!(f(PCM_FRAMES), -0.0);
        assert_eq!(f(PCM_FRAMES + 7), -7.0);
    }

    #[test]
    fn blocker_reset_drops_a_half_block() {
        let mut b = PcmBlocker::new();
        assert!(b.push(&[1; 100]).is_empty());
        b.reset();
        assert_eq!(b.push(&vec![0; PCM_FRAMES * 8]).len(), 1);
    }

    #[test]
    fn fanout_posts_only_while_wanted_and_drops_dead_sinks() {
        let f = PcmFanout::default();
        let got = Arc::new(Mutex::new(0));
        let g = Arc::clone(&got);
        f.add(
            "a",
            Box::new(move |_| {
                *g.lock().unwrap() += 1;
                true
            }),
        );
        f.add("dead", Box::new(|_| false));
        f.post(&[0]);
        assert_eq!(*got.lock().unwrap(), 0);
        f.set_wanted(true);
        f.post(&[0]);
        assert_eq!(*got.lock().unwrap(), 1);
        assert_eq!(f.len(), 1, "a sink that failed is removed");
        f.add("a", Box::new(|_| true));
        assert_eq!(f.len(), 1, "a new sink replaces the old one of its window");
        assert!(f.remove("a"), "the window had a sink");
        assert!(!f.remove("a"), "and has none now");
    }

    #[test]
    fn slide_sound_sends_the_level_once_per_change_and_restores() {
        use std::sync::mpsc::channel;
        let (tx, rx) = channel();
        let notes = Arc::new(Mutex::new(Vec::new()));
        let n2 = Arc::clone(&notes);
        let sound = SlideSound::new(
            Arc::new(move |s| {
                let _ = tx.send(s);
                Ok(())
            }),
            Box::new(move |n| n2.lock().unwrap().push(n)),
            Box::new(|_| {}),
        );
        let audio = json!({ "masterVolume": 100, "muted": false });
        sound.engine_audio(AudioReport {
            mode: "pipe".into(),
            pipe: Some(r"\\.\pipe\none".into()),
            note: None,
        });
        sound.program(&native(50.0, false), &audio);
        sound.program(&native(50.0, false), &audio);
        let first = rx.recv_timeout(Duration::from_secs(2)).unwrap().unwrap();
        assert!((first.volume - 0.5).abs() < 1e-9);
        assert!(
            rx.recv_timeout(Duration::from_millis(200)).is_err(),
            "same level: no second call"
        );
        sound.program(&json!({ "shown": { "playback": "images" } }), &audio);
        assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), None);
        assert!(
            notes.lock().unwrap().is_empty(),
            "a pipe route needs no note"
        );
        sound.dispose();
    }

    #[test]
    fn a_device_route_shows_the_default_device_note_only_while_native_is_live() {
        let notes = Arc::new(Mutex::new(Vec::new()));
        let n2 = Arc::clone(&notes);
        let sound = SlideSound::new(
            Arc::new(|_| Ok(())),
            Box::new(move |n| n2.lock().unwrap().push(n)),
            Box::new(|_| {}),
        );
        let audio = json!({ "masterVolume": 100 });
        sound.engine_audio(AudioReport {
            mode: "device".into(),
            pipe: None,
            note: Some(DEFAULT_DEVICE_SOUND.into()),
        });
        sound.program(&native(100.0, false), &audio);
        sound.program(&json!({ "shown": null }), &audio);
        assert_eq!(
            *notes.lock().unwrap(),
            vec![Some(DEFAULT_DEVICE_SOUND.to_string()), None]
        );
    }

    #[test]
    fn two_decks_open_sound_follows_the_deck_on_air_and_close_removes_its_pipe() {
        let notes = Arc::new(Mutex::new(Vec::new()));
        let n2 = Arc::clone(&notes);
        let sound = SlideSound::new(
            Arc::new(|_| Ok(())),
            Box::new(move |n| n2.lock().unwrap().push(n)),
            Box::new(|_| {}),
        );
        let audio = json!({ "masterVolume": 100, "muted": false });
        let shown = |deck_id: &str| {
            json!({
                "shown": {
                    "deckId": deck_id,
                    "playback": "native",
                    "audio": { "volume": 100.0, "muted": false }
                },
                "black": false, "kv": false
            })
        };

        sound.set_deck_pipe("d1", Some(r"\\.\pipe\deck-1".into()));
        sound.engine_audio(AudioReport {
            mode: "pipe".into(),
            pipe: None,
            note: None,
        });
        sound.program(&shown("d1"), &audio);
        assert_eq!(sound.pipe.active_path().as_deref(), Some(r"\\.\pipe\deck-1"));

        // Second deck opens in advance while d1 stays on air: sound must not jump to d2.
        sound.set_deck_pipe("d2", Some(r"\\.\pipe\deck-2".into()));
        sound.engine_audio(AudioReport {
            mode: "pipe".into(),
            pipe: None,
            note: None,
        });
        assert_eq!(sound.pipe.active_path().as_deref(), Some(r"\\.\pipe\deck-1"));
        assert!(notes.lock().unwrap().is_empty(), "player pipe route shows no PowerPoint note");

        // Taking d2 switches the active pipe to d2.
        sound.program(&shown("d2"), &audio);
        assert_eq!(sound.pipe.active_path().as_deref(), Some(r"\\.\pipe\deck-2"));

        // Closing d1 removes its pipe while leaving d2 untouched.
        sound.set_deck_pipe("d1", None);
        assert_eq!(sound.pipe.active_path().as_deref(), Some(r"\\.\pipe\deck-2"));

        // Closing d2 stops reading.
        sound.set_deck_pipe("d2", None);
        assert_eq!(sound.pipe.active_path(), None);
        sound.dispose();
    }
}
