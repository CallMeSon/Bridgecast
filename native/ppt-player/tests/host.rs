//! Integration tests and cross-platform measurements for `ppt-player-host`.

use std::collections::VecDeque;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering, fence};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, RwLock};
use std::thread;
use std::time::{Duration, Instant};

use deckcraft_model::anim::Transition;
use deckcraft_model::{
    AnimClass, AnimStart, Animation, ColorRef, Fill, MediaClip, Presentation, Rgba, Shape, ShapeId,
    ShapeKind, Slide, SlideId, TextBody, Xfrm,
};
use memmap2::Mmap;
use ppt_player::Player;
use serde_json::{Value, json};

static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);
/// Functional tests run in parallel (`read`); the latency/CPU benchmark runs alone (`write`)
/// so other tests' video decoders do not skew the 50 ms press-latency measurement on 4-core CI.
static BENCH_LOCK: RwLock<()> = RwLock::new(());
/// The player leaves out sound that is more than 100 ms late. Without that, a test runner that
/// stands still for a moment does not count as a gap.
const KEEP_LATE_SOUND: (&str, &str) = ("PPT_PLAYER_HOST_TEST_SOUND_LATE_MS", "60000");

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../fixtures")
        .join(name)
}

fn temp_file(name: &str, bytes: &[u8]) -> PathBuf {
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let path = std::env::temp_dir().join(format!(
        "ppt-host-test-{}-{seq}-{name}",
        std::process::id()
    ));
    std::fs::write(&path, bytes).expect("write temp test file");
    path
}

struct HostProc {
    child: Child,
    stdin: Option<ChildStdin>,
    rx: Receiver<Value>,
    pending_events: VecDeque<Value>,
    next_id: i64,
}

impl HostProc {
    fn spawn(extra_env: &[(&str, &str)]) -> Self {
        let bin = env!("CARGO_BIN_EXE_ppt-player-host");
        let mut cmd = Command::new(bin);
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit());
        for &(k, v) in extra_env {
            cmd.env(k, v);
        }
        let mut child = cmd.spawn().expect("spawn ppt-player-host");
        let stdin = child.stdin.take().expect("child stdin");
        let stdout = child.stdout.take().expect("child stdout");
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines() {
                let Ok(line) = line else { break };
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                if let Ok(v) = serde_json::from_str::<Value>(trimmed)
                    && tx.send(v).is_err()
                {
                    break;
                }
            }
        });
        Self {
            child,
            stdin: Some(stdin),
            rx,
            pending_events: VecDeque::new(),
            next_id: 1,
        }
    }

    fn pid(&self) -> u32 {
        self.child.id()
    }

    fn send_raw(&mut self, mut obj: Value) -> i64 {
        let id = self.next_id;
        self.next_id += 1;
        obj.as_object_mut().expect("object").insert("id".into(), json!(id));
        let line = serde_json::to_string(&obj).expect("serialize request");
        let stdin = self.stdin.as_mut().expect("stdin open");
        writeln!(stdin, "{line}").expect("write stdin");
        stdin.flush().expect("flush stdin");
        id
    }

    fn request(&mut self, cmd: &str, mut args: Value, timeout: Duration) -> Value {
        args.as_object_mut()
            .expect("args object")
            .insert("cmd".into(), json!(cmd));
        let id = self.send_raw(args);
        let deadline = Instant::now() + timeout;
        loop {
            let rem = deadline.saturating_duration_since(Instant::now());
            assert!(!rem.is_zero(), "timed out waiting for reply to {cmd} (id={id})");
            let msg = self
                .rx
                .recv_timeout(rem)
                .unwrap_or_else(|e| panic!("channel closed/timed out waiting for {cmd}: {e}"));
            if msg.get("id").and_then(Value::as_i64) == Some(id) {
                return msg;
            }
            if msg.get("event").is_some() {
                self.pending_events.push_back(msg);
            }
        }
    }

    fn next_event(
        &mut self,
        timeout: Duration,
        mut pred: impl FnMut(&Value) -> bool,
    ) -> Option<Value> {
        let mut idx = 0;
        while idx < self.pending_events.len() {
            if pred(&self.pending_events[idx]) {
                return self.pending_events.remove(idx);
            }
            idx += 1;
        }
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            let rem = deadline.saturating_duration_since(Instant::now());
            match self.rx.recv_timeout(rem) {
                Ok(msg) if msg.get("event").is_some() => {
                    if pred(&msg) {
                        return Some(msg);
                    }
                    self.pending_events.push_back(msg);
                }
                Ok(_) => {}
                Err(_) => return None,
            }
        }
        None
    }

    fn drain_events(&mut self) -> Vec<Value> {
        while let Ok(msg) = self.rx.try_recv() {
            if msg.get("event").is_some() {
                self.pending_events.push_back(msg);
            }
        }
        self.pending_events.drain(..).collect()
    }

    fn close_stdin_and_wait(&mut self, timeout: Duration) -> std::process::ExitStatus {
        self.stdin.take();
        let deadline = Instant::now() + timeout;
        loop {
            if let Some(status) = self.child.try_wait().expect("try_wait") {
                return status;
            }
            assert!(
                Instant::now() < deadline,
                "ppt-player-host did not exit within {timeout:?} after stdin closed"
            );
            thread::sleep(Duration::from_millis(20));
        }
    }
}

impl Drop for HostProc {
    fn drop(&mut self) {
        self.stdin.take();
        if self.child.try_wait().ok().flatten().is_none() {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

struct ShmReader {
    mmap: Mmap,
    _file: File,
    width: u32,
    height: u32,
    places: u32,
    slot_bytes: usize,
}

impl ShmReader {
    fn open(path: &str) -> Self {
        let file = File::open(path).unwrap_or_else(|e| panic!("open shm {path}: {e}"));
        // SAFETY: The host keeps the backing file open and fixed-size while the deck is open.
        let mmap = unsafe { Mmap::map(&file).expect("mmap shm") };
        assert!(mmap.len() >= 64, "shm too small");
        let u32_at = |off: usize| u32::from_le_bytes(mmap[off..off + 4].try_into().unwrap());
        let version = u32_at(0);
        let width = u32_at(4);
        let height = u32_at(8);
        let places = u32_at(12);
        assert_eq!(version, 1, "unexpected shm version");
        assert_eq!(places, 3, "unexpected places count");
        let slot_bytes = width as usize * height as usize * 4;
        assert_eq!(mmap.len(), 64 + slot_bytes * places as usize);
        Self { mmap, _file: file, width, height, places, slot_bytes }
    }

    fn number(&self) -> u32 {
        // SAFETY: `mmap` is page-aligned and >= 64 bytes, so offset 16 is 4-byte aligned.
        let atom = unsafe { &*(self.mmap.as_ptr().add(16) as *const AtomicU32) };
        u32::from_le(atom.load(Ordering::Acquire))
    }

    /// Reads the newest picture using the documented reader rule: returns `None` if a copy was
    /// discarded because `number` moved on by 2 or more while copying.
    fn try_read_frame(&self) -> Option<(u32, Vec<u8>)> {
        let base = self.mmap.as_ptr();
        // SAFETY: `mmap` is page-aligned and >= 64 bytes, so offsets 16 and 20 are 4-byte aligned.
        let (num_atom, place_atom) = unsafe {
            (
                &*(base.add(16) as *const AtomicU32),
                &*(base.add(20) as *const AtomicU32),
            )
        };
        let n1 = u32::from_le(num_atom.load(Ordering::Acquire));
        if n1 == 0 {
            return None;
        }
        let place = u32::from_le(place_atom.load(Ordering::Acquire));
        if place >= self.places {
            return None;
        }
        let start = 64 + place as usize * self.slot_bytes;
        let copy = self.mmap[start..start + self.slot_bytes].to_vec();
        fence(Ordering::SeqCst);
        let n2 = u32::from_le(num_atom.load(Ordering::Acquire));
        if n2.wrapping_sub(n1) >= 2 {
            return None;
        }
        Some((n1, copy))
    }

    fn read_frame(&self) -> (u32, Vec<u8>) {
        for _ in 0..32 {
            if let Some(frame) = self.try_read_frame() {
                return frame;
            }
        }
        panic!("could not read a stable frame from shm after 32 tries");
    }
}

/// Minimal valid OLE2 Compound Binary File holding `EncryptionInfo` and `EncryptedPackage`
/// streams (how PowerPoint marks a password-protected `.pptx`).
fn encrypted_pptx_bytes() -> Vec<u8> {
    const SIGNATURE: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    const END_OF_CHAIN: u32 = 0xFFFF_FFFE;
    let mut b = vec![0u8; 512 * 3];
    b[..8].copy_from_slice(&SIGNATURE);
    b[24..26].copy_from_slice(&0x3Eu16.to_le_bytes());
    b[26..28].copy_from_slice(&3u16.to_le_bytes());
    b[28..30].copy_from_slice(&0xFFFEu16.to_le_bytes());
    b[30..32].copy_from_slice(&9u16.to_le_bytes());
    b[32..34].copy_from_slice(&6u16.to_le_bytes());
    b[44..48].copy_from_slice(&1u32.to_le_bytes());
    b[48..52].copy_from_slice(&1u32.to_le_bytes());
    b[60..64].copy_from_slice(&END_OF_CHAIN.to_le_bytes());
    b[68..72].copy_from_slice(&END_OF_CHAIN.to_le_bytes());
    for i in 0..109 {
        b[76 + i * 4..80 + i * 4].copy_from_slice(&0xFFFF_FFFFu32.to_le_bytes());
    }
    b[76..80].copy_from_slice(&0u32.to_le_bytes());
    for i in 0..128 {
        b[512 + i * 4..516 + i * 4].copy_from_slice(&0xFFFF_FFFFu32.to_le_bytes());
    }
    b[512..516].copy_from_slice(&0xFFFF_FFFDu32.to_le_bytes());
    b[516..520].copy_from_slice(&END_OF_CHAIN.to_le_bytes());
    for (k, name) in ["Root Entry", "EncryptionInfo", "EncryptedPackage"].iter().enumerate() {
        let e = 1024 + k * 128;
        let units: Vec<u16> = name.encode_utf16().collect();
        for (i, u) in units.iter().enumerate() {
            b[e + i * 2..e + i * 2 + 2].copy_from_slice(&u.to_le_bytes());
        }
        b[e + 64..e + 66].copy_from_slice(&((units.len() as u16 + 1) * 2).to_le_bytes());
        b[e + 66] = if k == 0 { 5 } else { 2 };
    }
    b
}

/// 48 kHz mono 16-bit WAV with a 440 Hz sine wave.
fn sine_wav(seconds: u32) -> Vec<u8> {
    const RATE: u32 = 48_000;
    let samples = seconds * RATE;
    let data = samples * 2;
    let mut wav = Vec::with_capacity(data as usize + 44);
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(36 + data).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16u32.to_le_bytes());
    wav.extend_from_slice(&[1, 0, 1, 0]);
    wav.extend_from_slice(&RATE.to_le_bytes());
    wav.extend_from_slice(&(RATE * 2).to_le_bytes());
    wav.extend_from_slice(&[2, 0, 16, 0]);
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data.to_le_bytes());
    for i in 0..samples {
        let t = i as f64 / RATE as f64;
        let v = ((2.0 * std::f64::consts::PI * 440.0 * t).sin() * 16000.0).round() as i16;
        wav.extend_from_slice(&v.to_le_bytes());
    }
    wav
}

/// 48 kHz mono 16-bit WAV with a non-periodic linear chirp (200 Hz -> 2000 Hz) so cross-correlation
/// has a single sharp time peak without sine-period ambiguity.
fn chirp_wav(seconds: u32) -> Vec<u8> {
    const RATE: u32 = 48_000;
    let samples = seconds * RATE;
    let data = samples * 2;
    let f0 = 200.0;
    let rate_hz_per_s = 1800.0 / f64::from(seconds);
    let mut wav = Vec::with_capacity(data as usize + 44);
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(36 + data).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16u32.to_le_bytes());
    wav.extend_from_slice(&[1, 0, 1, 0]);
    wav.extend_from_slice(&RATE.to_le_bytes());
    wav.extend_from_slice(&(RATE * 2).to_le_bytes());
    wav.extend_from_slice(&[2, 0, 16, 0]);
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data.to_le_bytes());
    for i in 0..samples {
        let t = i as f64 / f64::from(RATE);
        let phase = 2.0 * std::f64::consts::PI * (f0 * t + 0.5 * rate_hz_per_s * t * t);
        let v = (phase.sin() * 16000.0).round() as i16;
        wav.extend_from_slice(&v.to_le_bytes());
    }
    wav
}

fn build_chirp_audio_deck() -> Vec<u8> {
    let mut pres = Presentation::default();
    let layout = pres.slides[0].layout;
    let media = pres
        .add_media("chirp.wav", "audio/wav", chirp_wav(4))
        .expect("add chirp wav");
    let mut s1 = Slide { id: SlideId(205), layout, ..Default::default() };
    s1.shapes.push(Shape {
        id: ShapeId(51),
        name: "Chirp".into(),
        xfrm: Some(Xfrm::new(20.0, 20.0, 60.0, 60.0)),
        kind: ShapeKind::Media(MediaClip {
            media,
            video: false,
            autoplay: true,
            loop_play: false,
            volume: 1.0,
            duration_ms: 4000,
            ..Default::default()
        }),
        ..Default::default()
    });
    pres.slides.push(Arc::new(s1));
    pres.fix_next_id();
    deckcraft_pptx::export(&pres).expect("export chirp deck")
}

fn build_chirp_slide1_deck() -> Vec<u8> {
    let mut pres = Presentation::default();
    let media = pres
        .add_media("chirp.wav", "audio/wav", chirp_wav(4))
        .expect("add chirp wav");
    let s0 = Arc::make_mut(&mut pres.slides[0]);
    s0.shapes.push(Shape {
        id: ShapeId(52),
        name: "Chirp".into(),
        xfrm: Some(Xfrm::new(20.0, 20.0, 60.0, 60.0)),
        kind: ShapeKind::Media(MediaClip {
            media,
            video: false,
            autoplay: true,
            loop_play: false,
            volume: 1.0,
            duration_ms: 4000,
            ..Default::default()
        }),
        ..Default::default()
    });
    pres.fix_next_id();
    deckcraft_pptx::export(&pres).expect("export chirp slide 1 deck")
}

fn build_video_slide1_deck() -> Vec<u8> {
    let raw = std::fs::read(fixture("sample-anim.pptx")).expect("read sample-anim.pptx");
    let (mut pres, _, _) = deckcraft_pptx::import_report(&raw).expect("import sample-anim.pptx");
    let video_slide = pres.slides[4].clone();
    pres.slides = vec![video_slide];
    pres.fix_next_id();
    deckcraft_pptx::export(&pres).expect("export video slide 1 deck")
}

fn build_auto_advance_deck(after_ms: u32) -> Vec<u8> {
    let mut pres = Presentation::default();
    let layout = pres.slides[0].layout;
    pres.slides.push(Arc::new(Slide { id: SlideId(206), layout, ..Default::default() }));
    Arc::make_mut(&mut pres.slides[0]).transition = Some(Transition {
        kind: "none".into(),
        option: String::new(),
        duration_ms: 0,
        advance_on_click: true,
        advance_after_ms: Some(after_ms),
        ..Default::default()
    });
    pres.fix_next_id();
    deckcraft_pptx::export(&pres).expect("export auto-advance deck")
}

fn build_fade_transition_deck() -> Vec<u8> {
    let mut pres = Presentation::default();
    let layout = pres.slides[0].layout;
    let (w, h) = (pres.slide_size.width, pres.slide_size.height);
    pres.slides.push(Arc::new(Slide { id: SlideId(201), layout, ..Default::default() }));
    for (i, [r, g, b]) in [[220u8, 40, 40], [40, 90, 220]].into_iter().enumerate() {
        Arc::make_mut(&mut pres.slides[i]).shapes.push(Shape {
            id: ShapeId(10 + i as u32),
            name: format!("Fill {i}"),
            xfrm: Some(Xfrm::new(0.0, 0.0, w, h)),
            fill: Some(Fill::solid(ColorRef::rgb(Rgba::rgb(r, g, b)))),
            ..Default::default()
        });
    }
    Arc::make_mut(&mut pres.slides[1]).transition = Some(Transition {
        kind: "fade".into(),
        option: "smoothly".into(),
        duration_ms: 1200,
        advance_on_click: true,
        ..Default::default()
    });
    pres.fix_next_id();
    deckcraft_pptx::export(&pres).expect("export fade deck")
}

fn build_pausable_audio_deck() -> Vec<u8> {
    let mut pres = Presentation::default();
    let media = pres
        .add_media("tone.wav", "audio/wav", sine_wav(5))
        .expect("add wav");
    let s0 = Arc::make_mut(&mut pres.slides[0]);
    s0.shapes.push(Shape {
        id: ShapeId(50),
        name: "Tone".into(),
        xfrm: Some(Xfrm::new(20.0, 20.0, 60.0, 60.0)),
        kind: ShapeKind::Media(MediaClip {
            media,
            video: false,
            autoplay: true,
            loop_play: true,
            volume: 1.0,
            duration_ms: 5000,
            ..Default::default()
        }),
        ..Default::default()
    });
    // Click 1 pauses the tone.
    s0.animations.push(Animation {
        shape: ShapeId(50),
        class: AnimClass::Media,
        effect: "pause".into(),
        start: AnimStart::OnClick,
        duration_ms: 1,
        ..Default::default()
    });
    pres.fix_next_id();
    deckcraft_pptx::export(&pres).expect("export pausable audio deck")
}

/// A moving slide with the sound `wav`: pictures are drawn for as long as it plays. One click
/// fades a shape in and leaves the sound alone. `silent_around` puts a still, silent slide before
/// and after it.
fn build_moving_sound_deck(wav: Vec<u8>, seconds: u32, loops: bool, silent_around: bool) -> Vec<u8> {
    let raw = std::fs::read(fixture("sample-anim.pptx")).expect("read sample-anim.pptx");
    let (mut pres, _, _) = deckcraft_pptx::import_report(&raw).expect("import sample-anim.pptx");
    let media = pres.add_media("sound.wav", "audio/wav", wav).expect("add wav");
    let mut slide = pres.slides[4].clone();
    let layout = slide.layout;
    let s = Arc::make_mut(&mut slide);
    for shape in &mut s.shapes {
        if let ShapeKind::Media(clip) = &mut shape.kind {
            clip.volume = 0.0;
            clip.loop_play = true;
        }
    }
    s.shapes.push(Shape {
        id: ShapeId(60),
        name: "Sound".into(),
        xfrm: Some(Xfrm::new(20.0, 20.0, 60.0, 60.0)),
        kind: ShapeKind::Media(MediaClip {
            media,
            video: false,
            autoplay: true,
            loop_play: loops,
            volume: 1.0,
            duration_ms: seconds * 1000,
            ..Default::default()
        }),
        ..Default::default()
    });
    if !silent_around {
        s.shapes.push(Shape {
            id: ShapeId(61),
            name: "Box".into(),
            xfrm: Some(Xfrm::new(100.0, 20.0, 60.0, 60.0)),
            fill: Some(Fill::solid(ColorRef::rgb(Rgba::rgb(220, 40, 40)))),
            ..Default::default()
        });
        s.animations.push(Animation {
            shape: ShapeId(61),
            class: AnimClass::Entrance,
            effect: "fade".into(),
            start: AnimStart::OnClick,
            duration_ms: 300,
            ..Default::default()
        });
    }
    let silent = |id| Arc::new(Slide { id: SlideId(id), layout, ..Default::default() });
    pres.slides = if silent_around { vec![silent(301), slide, silent(302)] } else { vec![slide] };
    pres.fix_next_id();
    deckcraft_pptx::export(&pres).expect("export moving sound deck")
}

#[cfg(unix)]
fn connect_audio_pipe(path: &str) -> Box<dyn Read + Send> {
    use std::os::unix::net::UnixStream;
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match UnixStream::connect(path) {
            Ok(s) => {
                s.set_read_timeout(Some(Duration::from_secs(3))).ok();
                return Box::new(s);
            }
            Err(_) if Instant::now() < deadline => thread::sleep(Duration::from_millis(15)),
            Err(e) => panic!("connect Unix audio socket {path}: {e}"),
        }
    }
}

#[cfg(windows)]
fn connect_audio_pipe(path: &str) -> Box<dyn Read + Send> {
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match std::fs::OpenOptions::new().read(true).open(path) {
            Ok(f) => return Box::new(f),
            Err(_) if Instant::now() < deadline => thread::sleep(Duration::from_millis(15)),
            Err(e) => panic!("open Windows audio pipe {path}: {e}"),
        }
    }
}

fn read_f32_samples(pipe: &mut dyn Read, stereo_frames: usize) -> Vec<f32> {
    let mut raw = vec![0u8; stereo_frames * 8];
    pipe.read_exact(&mut raw).expect("read PCM from audio pipe");
    raw.chunks_exact(4)
        .map(|b| f32::from_le_bytes(b.try_into().unwrap()))
        .collect()
}

fn rms(samples: &[f32]) -> f64 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum: f64 = samples.iter().map(|&s| f64::from(s) * f64::from(s)).sum();
    (sum / samples.len() as f64).sqrt()
}

#[test]
fn protocol_open_nav_errors_two_decks_close_and_stdin_exit() {
    let _guard = BENCH_LOCK.read().unwrap_or_else(|e| e.into_inner());
    let mut host = HostProc::spawn(&[]);
    let t = Duration::from_secs(10);

    // Ping & no-op / unsupported commands.
    let ping = host.request("ping", json!({}), t);
    assert_eq!(ping["ok"], json!(true));
    assert_eq!(ping["busy"], json!(false));

    assert_eq!(host.request("move", json!({"x": 0, "y": 0}), t)["ok"], json!(true));
    assert_eq!(
        host.request("moveMirror", json!({"mirrorX": -100, "mirrorY": 0}), t)["ok"],
        json!(true)
    );
    let vol = host.request("setVolume", json!({"volume": 0.5, "muted": false}), t);
    assert_eq!(vol["ok"], json!(true));
    assert_eq!(vol["applied"], json!("samples"));
    let restored = host.request("restoreVolume", json!({}), t);
    assert_eq!(restored["ok"], json!(true));
    assert_eq!(restored["applied"], json!("samples"));

    let edit = host.request("edit", json!({"file": "x.pptx"}), t);
    assert_eq!(edit["ok"], json!(false));
    assert_eq!(edit["code"], json!("unknown"));

    let bogus = host.request("noSuchCmd", json!({}), t);
    assert_eq!(bogus["ok"], json!(false));
    assert_eq!(bogus["code"], json!("unknown"));

    // Error codes: args, notfound, open (damaged), password, nosession.
    assert_eq!(host.request("open", json!({}), t)["code"], json!("args"));
    assert_eq!(
        host.request(
            "open",
            json!({"deckId": "missing", "file": "/no/such/file/deck.pptx", "width": 320, "height": 180}),
            t
        )["code"],
        json!("notfound")
    );
    let damaged = temp_file("damaged.pptx", b"not a zip file at all");
    let damaged_reply = host.request(
        "open",
        json!({"deckId": "bad", "file": damaged.to_string_lossy(), "width": 320, "height": 180}),
        t,
    );
    assert_eq!(damaged_reply["ok"], json!(false));
    assert_eq!(damaged_reply["code"], json!("open"));
    let _ = std::fs::remove_file(&damaged);

    let encrypted = temp_file("encrypted.pptx", &encrypted_pptx_bytes());
    let enc_reply = host.request(
        "open",
        json!({"deckId": "enc", "file": encrypted.to_string_lossy(), "width": 320, "height": 180}),
        t,
    );
    assert_eq!(enc_reply["ok"], json!(false));
    assert_eq!(enc_reply["code"], json!("password"));
    let _ = std::fs::remove_file(&encrypted);

    assert_eq!(
        host.request("next", json!({"deckId": "nope"}), t)["code"],
        json!("nosession")
    );

    // Open sample-anim.pptx with extra ppt-bridge layout fields ignored.
    let open1 = host.request(
        "open",
        json!({
            "deckId": "d1",
            "file": fixture("sample-anim.pptx").to_string_lossy(),
            "width": 640,
            "height": 360,
            "dpi": 96,
            "x": 0,
            "y": 0,
            "behind": true,
            "mirrorX": -2000,
            "mirrorY": 0
        }),
        t,
    );
    assert_eq!(open1["ok"], json!(true), "open1 failed: {open1}");
    assert_eq!(open1["slides"], json!(6));
    assert_eq!(open1["audio"], json!("pipe"));
    assert!(open1["audioPipe"].as_str().is_some_and(|s| !s.is_empty()));
    assert!(open1["report"].is_array(), "open report must be an operator notice array: {open1}");
    let shm1_path = open1["pictures"].as_str().expect("pictures path").to_string();

    #[cfg(target_os = "linux")]
    assert!(
        shm1_path.starts_with("/dev/shm/"),
        "Linux shm must live in /dev/shm, got {shm1_path}"
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&shm1_path).expect("shm metadata").permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "shm file must be owner-only, got {mode:o}");
    }

    // First picture is already written before `open` answers.
    let shm1 = ShmReader::open(&shm1_path);
    assert_eq!((shm1.width, shm1.height), (640, 360));
    assert!(shm1.number() >= 1, "first picture must be published before open replies");

    let pos0 = host
        .next_event(t, |e| e["event"] == "position" && e["deckId"] == "d1")
        .expect("initial position event");
    assert_eq!((pos0["index"].as_i64(), pos0["step"].as_i64(), pos0["clicks"].as_i64()), (Some(0), Some(0), Some(3)));

    // Prev on first slide at step 0 changes nothing.
    let num_before_prev = shm1.number();
    assert_eq!(host.request("prev", json!({"deckId": "d1"}), t)["ok"], json!(true));
    assert_eq!(shm1.number(), num_before_prev);

    // Next steps through Slide 1 clicks (1, 2, 3) then Slide 2.
    for expected_step in 1..=3 {
        assert_eq!(host.request("next", json!({"deckId": "d1"}), t)["ok"], json!(true));
        let ev = host
            .next_event(t, |e| e["event"] == "position" && e["deckId"] == "d1")
            .expect("position after click");
        assert_eq!((ev["index"].as_i64(), ev["step"].as_i64()), (Some(0), Some(expected_step)));
    }
    assert_eq!(host.request("next", json!({"deckId": "d1"}), t)["ok"], json!(true));
    let ev_s2 = host
        .next_event(t, |e| e["event"] == "position" && e["deckId"] == "d1")
        .expect("position on slide 2");
    assert_eq!((ev_s2["index"].as_i64(), ev_s2["step"].as_i64(), ev_s2["clicks"].as_i64()), (Some(1), Some(0), Some(1)));

    // Prev goes back to slide 1 as it was left (step 3).
    assert_eq!(host.request("prev", json!({"deckId": "d1"}), t)["ok"], json!(true));
    let ev_back = host
        .next_event(t, |e| e["event"] == "position" && e["deckId"] == "d1")
        .expect("position after prev");
    assert_eq!((ev_back["index"].as_i64(), ev_back["step"].as_i64()), (Some(0), Some(3)));

    // Goto a visited slide resets it to step 0 (matching PowerPoint's GotoSlide), so Next plays
    // its first click rather than skipping straight to slide 2.
    assert_eq!(host.request("goto", json!({"deckId": "d1", "index": 2}), t)["ok"], json!(true));
    let ev_s3 = host
        .next_event(t, |e| e["event"] == "position" && e["deckId"] == "d1")
        .expect("position on slide 3");
    assert_eq!((ev_s3["index"].as_i64(), ev_s3["step"].as_i64()), (Some(2), Some(0)));
    assert_eq!(host.request("goto", json!({"deckId": "d1", "index": 0}), t)["ok"], json!(true));
    let ev_reset = host
        .next_event(t, |e| e["event"] == "position" && e["deckId"] == "d1")
        .expect("position after goto visited slide 1");
    assert_eq!(
        (ev_reset["index"].as_i64(), ev_reset["step"].as_i64(), ev_reset["clicks"].as_i64()),
        (Some(0), Some(0), Some(3))
    );
    assert_eq!(host.request("next", json!({"deckId": "d1"}), t)["ok"], json!(true));
    let ev_after_reset = host
        .next_event(t, |e| e["event"] == "position" && e["deckId"] == "d1")
        .expect("position after next from reset slide 1");
    assert_eq!(
        (ev_after_reset["index"].as_i64(), ev_after_reset["step"].as_i64()),
        (Some(0), Some(1))
    );
    assert_eq!(host.request("goto", json!({"deckId": "d1", "index": 0}), t)["ok"], json!(true));
    let ev_same_reset = host
        .next_event(t, |e| e["event"] == "position" && e["deckId"] == "d1")
        .expect("position after goto same slide 1");
    assert_eq!(
        (ev_same_reset["index"].as_i64(), ev_same_reset["step"].as_i64()),
        (Some(0), Some(0))
    );

    // Wrong goto index -> range error.
    assert_eq!(host.request("goto", json!({"deckId": "d1", "index": -1}), t)["code"], json!("range"));
    assert_eq!(host.request("goto", json!({"deckId": "d1", "index": 6}), t)["code"], json!("range"));

    // Goto last slide (index 5) and verify next after last slide changes nothing.
    assert_eq!(host.request("goto", json!({"deckId": "d1", "index": 5}), t)["ok"], json!(true));
    let ev_last = host
        .next_event(t, |e| e["event"] == "position" && e["deckId"] == "d1")
        .expect("position on last slide");
    assert_eq!((ev_last["index"].as_i64(), ev_last["step"].as_i64(), ev_last["clicks"].as_i64()), (Some(5), Some(0), Some(0)));
    let (num_last, px_last) = shm1.read_frame();
    assert_eq!(host.request("next", json!({"deckId": "d1"}), t)["ok"], json!(true));
    let (num_after, px_after) = shm1.read_frame();
    assert_eq!(num_after, num_last, "next past last slide must not change picture");
    assert_eq!(px_after, px_last);

    // Second deck open at the same time.
    let open2 = host.request(
        "open",
        json!({
            "deckId": "d2",
            "file": fixture("sample-12.pptx").to_string_lossy(),
            "width": 640,
            "height": 360
        }),
        t,
    );
    assert_eq!(open2["ok"], json!(true));
    assert_eq!(open2["slides"], json!(12));
    let shm2_path = open2["pictures"].as_str().expect("d2 pictures").to_string();
    assert_ne!(shm2_path, shm1_path);
    assert_ne!(open2["audioPipe"], open1["audioPipe"]);
    assert_eq!(host.request("goto", json!({"deckId": "d2", "index": 3}), t)["ok"], json!(true));
    let ev_d2 = host
        .next_event(t, |e| e["event"] == "position" && e["deckId"] == "d2" && e["index"] == 3)
        .expect("d2 goto position");
    assert_eq!(ev_d2["index"], json!(3));

    // Close d1: drop reader mapping first (required on Windows for file removal check).
    drop(shm1);
    assert_eq!(host.request("close", json!({"deckId": "d1"}), t)["ok"], json!(true));
    assert!(!Path::new(&shm1_path).exists(), "shm1 must be deleted on close");
    assert_eq!(host.request("next", json!({"deckId": "d1"}), t)["code"], json!("nosession"));

    // d2 still works, then stdin closed ends everything within 2 seconds and removes shm2.
    assert!(Path::new(&shm2_path).exists());
    assert_eq!(host.request("next", json!({"deckId": "d2"}), t)["ok"], json!(true));
    let exit_start = Instant::now();
    let status = host.close_stdin_and_wait(Duration::from_secs(2));
    assert!(status.success(), "clean exit expected, got {status}");
    assert!(exit_start.elapsed() < Duration::from_secs(2));
    assert!(!Path::new(&shm2_path).exists(), "shm2 must be deleted on exit");
}

#[test]
fn shm_picture_matches_render_frame_byte_for_byte_and_never_tears() {
    let _guard = BENCH_LOCK.read().unwrap_or_else(|e| e.into_inner());
    let mut host = HostProc::spawn(&[]);
    let t = Duration::from_secs(10);

    // 1. Byte-for-byte BGRA parity against Player::render_frame on still slides.
    let path = fixture("sample-anim.pptx");
    let open = host.request(
        "open",
        json!({"deckId": "parity", "file": path.to_string_lossy(), "width": 640, "height": 360}),
        t,
    );
    assert_eq!(open["ok"], json!(true));
    let shm = ShmReader::open(open["pictures"].as_str().unwrap());

    let mut direct = Player::open(&path).expect("direct open");
    let (_, got0) = shm.read_frame();
    let exp0 = direct.render_frame(0.0, 640, 360).to_straight_bgra();
    assert_eq!(got0, exp0, "slide 1 step 0 BGRA mismatch");

    for idx in [2usize, 5] {
        assert_eq!(host.request("goto", json!({"deckId": "parity", "index": idx}), t)["ok"], json!(true));
        direct.goto(idx);
        let (_, got) = shm.read_frame();
        let exp = direct.render_frame(0.0, 640, 360).to_straight_bgra();
        assert_eq!(got, exp, "slide {} step 0 BGRA mismatch", idx + 1);
    }
    drop(shm);
    assert_eq!(host.request("close", json!({"deckId": "parity"}), t)["ok"], json!(true));

    // 2. Zero torn frames during a running 1.2 s full-slide fade transition at 1280x720.
    // Every pixel in a single frame of a solid-to-solid fade has the exact same BGRA value, so
    // any torn copy spanning two frames would show differing pixels within the same buffer.
    let fade_file = temp_file("fade.pptx", &build_fade_transition_deck());
    let open_fade = host.request(
        "open",
        json!({"deckId": "fade", "file": fade_file.to_string_lossy(), "width": 1280, "height": 720}),
        t,
    );
    assert_eq!(open_fade["ok"], json!(true));
    let fade_shm = ShmReader::open(open_fade["pictures"].as_str().unwrap());

    assert_eq!(host.request("next", json!({"deckId": "fade"}), t)["ok"], json!(true));

    let end = Instant::now() + Duration::from_millis(1300);
    let mut accepted = 0usize;
    let mut distinct_colors = Vec::<[u8; 4]>::new();
    while Instant::now() < end {
        if let Some((_, bytes)) = fade_shm.try_read_frame() {
            let first: [u8; 4] = bytes[0..4].try_into().unwrap();
            let torn = bytes.chunks_exact(4).any(|px| px != first);
            assert!(!torn, "accepted a torn frame during running transition!");
            accepted += 1;
            if distinct_colors.last() != Some(&first) {
                distinct_colors.push(first);
            }
        }
    }
    assert!(accepted >= 10, "expected many accepted frames, got {accepted}");
    assert!(
        distinct_colors.len() >= 5,
        "expected multiple animation frames during transition, got {}",
        distinct_colors.len()
    );

    drop(fade_shm);
    let _ = host.close_stdin_and_wait(Duration::from_secs(2));
    let _ = std::fs::remove_file(&fade_file);
}

#[test]
fn audio_pipe_matches_fixture_silent_when_paused_and_slow_reader_does_not_block_pictures() {
    let _guard = BENCH_LOCK.read().unwrap_or_else(|e| e.into_inner());
    let mut host = HostProc::spawn(&[KEEP_LATE_SOUND]);
    let t = Duration::from_secs(10);

    // 1. Fixture sound match within 20 ms + silence on a silent slide.
    let anim_path = fixture("sample-anim.pptx");
    let open = host.request(
        "open",
        json!({"deckId": "aud", "file": anim_path.to_string_lossy(), "width": 320, "height": 180}),
        t,
    );
    assert_eq!(open["ok"], json!(true));
    let pipe_path = open["audioPipe"].as_str().unwrap().to_string();

    // Slide 1 has no audio -> pipe produces silence.
    let mut pipe = connect_audio_pipe(&pipe_path);
    let silent = read_f32_samples(&mut *pipe, 4800); // 100 ms
    assert!(
        silent.iter().all(|&s| s == 0.0),
        "expected silence on slide 1, max={}",
        silent.iter().fold(0.0f32, |m, s| m.max(s.abs()))
    );
    drop(pipe);

    // Enter Slide 5 (autoplay MP4 with audio), let background decoder warm up for 200 ms, then
    // connect and capture 1.0 s of stereo PCM from the pipe.
    assert_eq!(host.request("goto", json!({"deckId": "aud", "index": 4}), t)["ok"], json!(true));
    let slide5_start = Instant::now();
    thread::sleep(Duration::from_millis(200));
    let mut pipe = connect_audio_pipe(&pipe_path);
    let connect_t = slide5_start.elapsed().as_secs_f64();
    let captured = read_f32_samples(&mut *pipe, 48_000); // 1.0 s stereo
    drop(pipe);
    assert!(rms(&captured) > 0.01, "expected audible fixture PCM, rms={}", rms(&captured));

    // Decode reference PCM directly from Player on Slide 5.
    let mut direct = Player::open(&anim_path).expect("direct open");
    direct.goto(4);
    direct.audio_at(0.0, 3.0, 48_000);
    thread::sleep(Duration::from_millis(400));
    let reference = direct.audio_at(0.0, 3.0, 48_000).samples;

    // Cross-correlate a 0.5 s mono-mixed window (offset 0.1 s into capture) against reference over
    // +/- 250 ms around `connect_t + 0.1 s`.
    let (best_corr, fixture_offset_ms) = best_correlation(&captured, &reference, connect_t + 0.1);
    let (cap_sil_n, cap_sil_idx) = silent_blocks_10ms(&captured);
    let (ref_sil_n, ref_sil_idx) = silent_blocks_10ms(&reference);
    eprintln!(
        "HOST_AUDIO_FIXTURE os={} corr={best_corr:.4} offset_ms={fixture_offset_ms:.2} cap_rms={:.4} ref_rms={:.4} cap_silent={cap_sil_n}/{}@{} ref_silent={ref_sil_n}/{}@{} (sample-anim slide 5, 440 Hz AAC)",
        std::env::consts::OS,
        rms(&captured),
        rms(&reference),
        captured.len() / 960,
        fmt_indices(&cap_sil_idx),
        reference.len() / 960,
        fmt_indices(&ref_sil_idx),
    );
    assert_eq!(host.request("close", json!({"deckId": "aud"}), t)["ok"], json!(true));

    // 1b. Exact <= 20 ms clock alignment against a non-periodic 200->2000 Hz linear chirp
    // (sample-anim.pptx's media1.mp4 is a constant 440 Hz sine wave, which aliases every 2.27 ms).
    // Always run and print even if fixture correlation above failed so we see sync on all OSes.
    let chirp_file = temp_file("chirp-audio.pptx", &build_chirp_audio_deck());
    let open_c = host.request(
        "open",
        json!({"deckId": "chirp", "file": chirp_file.to_string_lossy(), "width": 320, "height": 180}),
        t,
    );
    assert_eq!(open_c["ok"], json!(true));
    let chirp_pipe_path = open_c["audioPipe"].as_str().unwrap().to_string();
    assert_eq!(host.request("goto", json!({"deckId": "chirp", "index": 1}), t)["ok"], json!(true));
    let chirp_start = Instant::now();
    thread::sleep(Duration::from_millis(200));
    let mut chirp_pipe = connect_audio_pipe(&chirp_pipe_path);
    let chirp_connect_t = chirp_start.elapsed().as_secs_f64();
    let chirp_captured = read_f32_samples(&mut *chirp_pipe, 48_000); // 1.0 s stereo
    drop(chirp_pipe);

    let mut direct_chirp = Player::open(&chirp_file).expect("direct open chirp");
    direct_chirp.goto(1);
    direct_chirp.audio_at(0.0, 3.0, 48_000);
    thread::sleep(Duration::from_millis(300));
    let chirp_ref = direct_chirp.audio_at(0.0, 3.0, 48_000).samples;

    let (chirp_corr, chirp_offset_ms) =
        best_correlation(&chirp_captured, &chirp_ref, chirp_connect_t + 0.1);
    let (cc_sil_n, cc_sil_idx) = silent_blocks_10ms(&chirp_captured);
    let (cr_sil_n, cr_sil_idx) = silent_blocks_10ms(&chirp_ref);
    eprintln!(
        "HOST_AUDIO_SYNC os={} corr={chirp_corr:.4} offset_ms={chirp_offset_ms:.2} connect_ms={:.1} cap_silent={cc_sil_n}/{}@{} ref_silent={cr_sil_n}/{}@{}",
        std::env::consts::OS,
        chirp_connect_t * 1000.0,
        chirp_captured.len() / 960,
        fmt_indices(&cc_sil_idx),
        chirp_ref.len() / 960,
        fmt_indices(&cr_sil_idx),
    );
    assert_eq!(host.request("close", json!({"deckId": "chirp"}), t)["ok"], json!(true));
    let _ = std::fs::remove_file(&chirp_file);

    assert!(best_corr > 0.98, "fixture audio waveform mismatch: corr={best_corr:.4}");
    assert!(chirp_corr > 0.95, "chirp audio waveform mismatch: corr={chirp_corr:.4}");
    assert!(
        chirp_offset_ms.abs() <= 20.0,
        "audio sync offset {chirp_offset_ms:.2} ms exceeded 20 ms limit"
    );

    // 2. Silent while paused (click-to-pause media cue).
    let pause_file = temp_file("pause-audio.pptx", &build_pausable_audio_deck());
    let open_p = host.request(
        "open",
        json!({"deckId": "pause", "file": pause_file.to_string_lossy(), "width": 320, "height": 180}),
        t,
    );
    assert_eq!(open_p["ok"], json!(true));
    let mut pause_pipe = connect_audio_pipe(open_p["audioPipe"].as_str().unwrap());
    thread::sleep(Duration::from_millis(120));
    let playing = read_f32_samples(&mut *pause_pipe, 9_600); // 200 ms
    assert!(rms(&playing) > 0.05, "tone should be audible before pause, rms={}", rms(&playing));

    // Press next -> pauses the tone; drain at most 150 ms of in-flight pipe audio, then verify silence.
    assert_eq!(host.request("next", json!({"deckId": "pause"}), t)["ok"], json!(true));
    let _drain = read_f32_samples(&mut *pause_pipe, 7_200); // 150 ms
    let paused = read_f32_samples(&mut *pause_pipe, 9_600); // 200 ms
    assert!(
        paused.iter().all(|&s| s == 0.0),
        "audio must be silent while paused, max={}",
        paused.iter().fold(0.0f32, |m, s| m.max(s.abs()))
    );
    drop(pause_pipe);
    assert_eq!(host.request("close", json!({"deckId": "pause"}), t)["ok"], json!(true));
    let _ = std::fs::remove_file(&pause_file);

    // 3. A reader that stops reading never blocks the pictures.
    let moving_file = temp_file("stalled-reader.pptx", &build_moving_sound_deck(sine_wav(5), 5, true, true));
    let open_s = host.request(
        "open",
        json!({"deckId": "slow", "file": moving_file.to_string_lossy(), "width": 640, "height": 360}),
        t,
    );
    assert_eq!(open_s["ok"], json!(true));
    let _stalled_reader = connect_audio_pipe(open_s["audioPipe"].as_str().unwrap());
    assert_eq!(host.request("goto", json!({"deckId": "slow", "index": 1}), t)["ok"], json!(true));
    // There are at most 60 pictures in a second, so 90 take 1.5 s or more. The pipe holds about half
    // a second of sound: it is full long before the last of them.
    for n in 1..=90 {
        host.next_event(t, |e| e["event"] == "picture" && e["deckId"] == "slow")
            .unwrap_or_else(|| panic!("the stalled reader stopped the pictures after {n}"));
    }
    drop(_stalled_reader);
    let _ = std::fs::remove_file(&moving_file);

    let _ = host.close_stdin_and_wait(Duration::from_secs(2));
}

#[test]
fn hold_waits_until_start_then_plays_from_zero() {
    let _guard = BENCH_LOCK.read().unwrap_or_else(|e| e.into_inner());
    let mut host = HostProc::spawn(&[KEEP_LATE_SOUND]);
    let t = Duration::from_secs(10);

    // 1. A held deck with a video on slide 1 gives no second picture and only silence until `start`.
    let video_file = temp_file("hold-video.pptx", &build_video_slide1_deck());
    let open = host.request(
        "open",
        json!({
            "deckId": "held-vid",
            "file": video_file.to_string_lossy(),
            "width": 320,
            "height": 180,
            "hold": true
        }),
        t,
    );
    assert_eq!(open["ok"], json!(true), "open held video failed: {open}");
    let shm = ShmReader::open(open["pictures"].as_str().unwrap());
    let pic0 = shm.number();
    assert!(pic0 >= 1, "first picture must exist before open answers");
    let mut pipe = connect_audio_pipe(open["audioPipe"].as_str().unwrap());
    // The event of the first picture follows the answer to `open`.
    host.next_event(t, |e| e["event"] == "picture").expect("event of the first picture");

    let held_audio = read_f32_samples(&mut *pipe, 14_400); // 300 ms while held
    let max_held = held_audio.iter().fold(0.0f32, |m, s| m.max(s.abs()));
    assert_eq!(max_held, 0.0, "held deck must output only silence, got max={max_held}");
    thread::sleep(Duration::from_millis(150));
    assert_eq!(shm.number(), pic0, "held video deck must not publish a second picture");
    let extra_pics = host
        .drain_events()
        .into_iter()
        .filter(|e| e["event"] == "picture" && e["deckId"] == "held-vid")
        .count();
    assert_eq!(extra_pics, 0, "held deck must not emit picture events");

    // Start the held deck: video pictures advance and audio becomes audible.
    assert_eq!(host.request("start", json!({"deckId": "held-vid"}), t)["ok"], json!(true));
    assert_eq!(
        host.request("start", json!({"deckId": "held-vid"}), t)["ok"],
        json!(true),
        "repeated start must be idempotent"
    );
    let _drain = read_f32_samples(&mut *pipe, 7_200); // 150 ms transition drain
    let playing = read_f32_samples(&mut *pipe, 14_400); // 300 ms
    assert!(
        rms(&playing) > 0.01,
        "video audio should play after start, rms={}",
        rms(&playing)
    );
    let deadline = Instant::now() + Duration::from_secs(1);
    while shm.number() == pic0 && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(20));
    }
    assert!(shm.number() > pic0, "video pictures should advance after start");
    drop(pipe);
    drop(shm);
    assert_eq!(host.request("close", json!({"deckId": "held-vid"}), t)["ok"], json!(true));
    let _ = std::fs::remove_file(&video_file);

    // 2. Verify that `start` begins at time 0 (not at open time 400 ms earlier) using a chirp.
    let chirp_file = temp_file("hold-chirp.pptx", &build_chirp_slide1_deck());
    let open_c = host.request(
        "open",
        json!({
            "deckId": "held-chirp",
            "file": chirp_file.to_string_lossy(),
            "width": 320,
            "height": 180,
            "hold": true
        }),
        t,
    );
    assert_eq!(open_c["ok"], json!(true));
    let chirp_pipe_path = open_c["audioPipe"].as_str().unwrap().to_string();
    let mut p_held = connect_audio_pipe(&chirp_pipe_path);
    let sil = read_f32_samples(&mut *p_held, 14_400); // 300 ms silence while held
    assert!(sil.iter().all(|&s| s == 0.0), "held chirp must be silent");
    drop(p_held);
    thread::sleep(Duration::from_millis(150));

    assert_eq!(host.request("start", json!({"deckId": "held-chirp"}), t)["ok"], json!(true));
    let start_at = Instant::now();
    thread::sleep(Duration::from_millis(150));
    let mut p_play = connect_audio_pipe(&chirp_pipe_path);
    let connect_t = start_at.elapsed().as_secs_f64();
    let captured = read_f32_samples(&mut *p_play, 48_000); // 1.0 s
    drop(p_play);

    let mut direct = Player::open(&chirp_file).expect("direct open held chirp");
    direct.audio_at(0.0, 3.0, 48_000);
    let ref_deadline = Instant::now() + Duration::from_secs(2);
    let reference = loop {
        thread::sleep(Duration::from_millis(100));
        let samples = direct.audio_at(0.0, 3.0, 48_000).samples;
        if silent_blocks_10ms(&samples).0 == 0 || Instant::now() >= ref_deadline {
            break samples;
        }
    };

    let (corr, offset_ms) = best_correlation(&captured, &reference, connect_t + 0.1);
    let (cap_sil_n, cap_sil_idx) = silent_blocks_10ms(&captured);
    let (ref_sil_n, ref_sil_idx) = silent_blocks_10ms(&reference);
    eprintln!(
        "HOST_HOLD_START os={} corr={corr:.4} offset_ms={offset_ms:.2} connect_ms={:.1} cap_silent={cap_sil_n}/{}@{} ref_silent={ref_sil_n}/{}@{}",
        std::env::consts::OS,
        connect_t * 1000.0,
        captured.len() / 960,
        fmt_indices(&cap_sil_idx),
        reference.len() / 960,
        fmt_indices(&ref_sil_idx),
    );
    assert!(corr > 0.95, "held chirp after start mismatch: corr={corr:.4}");
    assert!(
        offset_ms.abs() <= 20.0,
        "held chirp did not start at time 0: offset_ms={offset_ms:.2}"
    );
    assert_eq!(host.request("close", json!({"deckId": "held-chirp"}), t)["ok"], json!(true));

    // 3. First `goto` on a held deck also starts playback even when staying on slide 0.
    let open_g = host.request(
        "open",
        json!({
            "deckId": "held-goto",
            "file": chirp_file.to_string_lossy(),
            "width": 320,
            "height": 180,
            "hold": true
        }),
        t,
    );
    assert_eq!(open_g["ok"], json!(true));
    let mut p_g = connect_audio_pipe(open_g["audioPipe"].as_str().unwrap());
    let sil_g = read_f32_samples(&mut *p_g, 9_600);
    assert!(sil_g.iter().all(|&s| s == 0.0));
    assert_eq!(host.request("goto", json!({"deckId": "held-goto", "index": 0}), t)["ok"], json!(true));
    let _drain_g = read_f32_samples(&mut *p_g, 7_200);
    let play_g = read_f32_samples(&mut *p_g, 9_600);
    assert!(rms(&play_g) > 0.05, "goto 0 on held deck should start audio, rms={}", rms(&play_g));
    drop(p_g);
    assert_eq!(host.request("close", json!({"deckId": "held-goto"}), t)["ok"], json!(true));

    // 4. Held deck with 200 ms auto-advance stays on slide 0 while held, then advances after `start`.
    let auto_file = temp_file("hold-auto.pptx", &build_auto_advance_deck(200));
    let open_a = host.request(
        "open",
        json!({
            "deckId": "held-auto",
            "file": auto_file.to_string_lossy(),
            "width": 320,
            "height": 180,
            "hold": true
        }),
        t,
    );
    assert_eq!(open_a["ok"], json!(true));
    let _ = host.next_event(t, |e| e["event"] == "position" && e["deckId"] == "held-auto");
    let moved_while_held = host.next_event(Duration::from_millis(450), |e| {
        e["event"] == "position" && e["deckId"] == "held-auto" && e["index"] == 1
    });
    assert!(moved_while_held.is_none(), "held deck must not auto-advance before start");
    assert_eq!(host.request("start", json!({"deckId": "held-auto"}), t)["ok"], json!(true));
    let moved_after_start = host.next_event(Duration::from_secs(2), |e| {
        e["event"] == "position" && e["deckId"] == "held-auto" && e["index"] == 1
    });
    assert!(
        moved_after_start.is_some(),
        "deck must auto-advance to slide 1 after start"
    );

    let _ = host.close_stdin_and_wait(Duration::from_secs(2));
    let _ = std::fs::remove_file(&chirp_file);
    let _ = std::fs::remove_file(&auto_file);
}

#[test]
fn set_volume_scales_mutes_and_restores_smoothly() {
    let _guard = BENCH_LOCK.read().unwrap_or_else(|e| e.into_inner());
    let mut host = HostProc::spawn(&[]);
    let t = Duration::from_secs(10);

    let tone_file = temp_file("vol-tone.pptx", &build_pausable_audio_deck());
    let open1 = host.request(
        "open",
        json!({"deckId": "v1", "file": tone_file.to_string_lossy(), "width": 320, "height": 180}),
        t,
    );
    assert_eq!(open1["ok"], json!(true));
    let open2 = host.request(
        "open",
        json!({"deckId": "v2", "file": tone_file.to_string_lossy(), "width": 320, "height": 180}),
        t,
    );
    assert_eq!(open2["ok"], json!(true));

    let mut pipe1 = connect_audio_pipe(open1["audioPipe"].as_str().unwrap());
    thread::sleep(Duration::from_millis(120));
    let full = read_f32_samples(&mut *pipe1, 9_600); // 200 ms
    let rms_full = rms(&full);
    assert!(rms_full > 0.05, "full volume should be audible, rms={rms_full}");

    // Half volume: check applied="samples", click-free ramp, and steady-state 0.5x RMS.
    let half_reply = host.request("setVolume", json!({"volume": 0.5, "muted": false}), t);
    assert_eq!(half_reply["ok"], json!(true));
    assert_eq!(half_reply["applied"], json!("samples"));
    let transition = read_f32_samples(&mut *pipe1, 16_800); // 350 ms across ramp + steady state
    let mut max_step = 0.0f32;
    for pair in transition.chunks_exact(2).collect::<Vec<_>>().windows(2) {
        max_step = max_step.max((pair[1][0] - pair[0][0]).abs());
    }
    assert!(
        max_step < 0.06,
        "volume change must ramp over 10 ms without a click, max_step={max_step}"
    );
    let steady_half = &transition[9_600 * 2..]; // last 150 ms
    let ratio_half = rms(steady_half) / rms_full;
    assert!(
        (0.45..=0.55).contains(&ratio_half),
        "expected ~0.5x RMS at volume 0.5, got ratio={ratio_half:.3}"
    );

    // Muted: silence after transition (pipe1 stays actively read with no stale backlog).
    let mute_reply = host.request("setVolume", json!({"volume": 0.5, "muted": true}), t);
    assert_eq!(mute_reply["ok"], json!(true));
    assert_eq!(mute_reply["applied"], json!("samples"));
    let _drain_mute = read_f32_samples(&mut *pipe1, 7_200); // 150 ms
    let muted = read_f32_samples(&mut *pipe1, 9_600); // 200 ms
    let max_muted = muted.iter().fold(0.0f32, |m, s| m.max(s.abs()));
    assert!(max_muted < 1e-6, "muted audio must be silent, max={max_muted}");

    // Restore volume: back to 1.0x RMS.
    let restore_reply = host.request("restoreVolume", json!({}), t);
    assert_eq!(restore_reply["ok"], json!(true));
    assert_eq!(restore_reply["applied"], json!("samples"));
    let _drain_restore = read_f32_samples(&mut *pipe1, 7_200); // 150 ms
    let restored = read_f32_samples(&mut *pipe1, 9_600); // 200 ms
    let ratio_restored = rms(&restored) / rms_full;
    assert!(
        (0.95..=1.05).contains(&ratio_restored),
        "restoreVolume must return to 1.0x RMS, got ratio={ratio_restored:.3}"
    );
    drop(pipe1);

    // Second open deck also follows the shared volume level.
    assert_eq!(
        host.request("setVolume", json!({"volume": 0.5, "muted": false}), t)["applied"],
        json!("samples")
    );
    let mut pipe2 = connect_audio_pipe(open2["audioPipe"].as_str().unwrap());
    let d2_samples = read_f32_samples(&mut *pipe2, 9_600);
    let ratio_d2 = rms(&d2_samples) / rms_full;
    assert!(
        (0.45..=0.55).contains(&ratio_d2),
        "second deck must also play at 0.5x RMS, got ratio={ratio_d2:.3}"
    );
    drop(pipe2);
    let status = host.close_stdin_and_wait(Duration::from_secs(2));
    assert!(status.success());
    let _ = std::fs::remove_file(&tone_file);
}

/// #270: the sound waited for each picture, and what was late by then was left out.
#[test]
fn slow_pictures_leave_no_gap_in_the_sound() {
    let _guard = BENCH_LOCK.read().unwrap_or_else(|e| e.into_inner());
    const PICTURE_MS: u32 = 160;
    const BLOCK: usize = 480;
    let wav = chirp_wav(4);
    let clip: Vec<f32> =
        wav[44..].chunks_exact(2).map(|b| f32::from(i16::from_le_bytes([b[0], b[1]])) / 32768.0).collect();
    let file = temp_file("slow-pictures.pptx", &build_moving_sound_deck(wav, 4, false, false));
    let t = Duration::from_secs(10);

    for press in [false, true] {
        let mut host = HostProc::spawn(&[
            ("PPT_PLAYER_HOST_TEST_SLOW_PICTURE_MS", &PICTURE_MS.to_string()),
            KEEP_LATE_SOUND,
        ]);
        let open = host.request(
            "open",
            json!({"deckId": "d", "file": file.to_string_lossy(), "width": 320, "height": 180, "hold": true}),
            t,
        );
        assert_eq!(open["ok"], json!(true), "{open}");
        let shm = ShmReader::open(open["pictures"].as_str().unwrap());
        let mut pipe = connect_audio_pipe(open["audioPipe"].as_str().unwrap());
        // The sound is decoded meanwhile.
        let held = read_f32_samples(&mut *pipe, 24_000);
        assert!(held.iter().all(|s| *s == 0.0), "a deck opened in advance is silent");

        let first_picture = shm.number();
        assert_eq!(host.request("start", json!({"deckId": "d"}), t)["ok"], json!(true));
        let mut got = read_f32_samples(&mut *pipe, 48_000);
        if press {
            host.send_raw(json!({"cmd": "next", "deckId": "d"}));
        }
        got.extend(read_f32_samples(&mut *pipe, 4 * 48_000));
        let pictures = shm.number().wrapping_sub(first_picture);
        let got: Vec<f32> = got.chunks_exact(2).map(|f| f[0]).collect();

        // One place in the clip for the first sample, then every block must follow on from there.
        let first = got.iter().position(|s| s.abs() > 1e-4).expect("the clip is heard");
        let score = |at: usize, from: usize| -> f64 {
            let (Some(a), Some(b)) = (got.get(at..at + BLOCK), clip.get(from..from + BLOCK)) else { return 0.0 };
            let dot = |x: &[f32], y: &[f32]| -> f64 {
                x.iter().zip(y).map(|(p, q)| f64::from(*p) * f64::from(*q)).sum()
            };
            dot(a, b) / (dot(a, a) * dot(b, b)).sqrt().max(1e-9)
        };
        let skipped = (0..2 * BLOCK)
            .max_by(|a, b| score(first + BLOCK, a + BLOCK).total_cmp(&score(first + BLOCK, b + BLOCK)))
            .unwrap();
        let blocks = (clip.len() - skipped) / BLOCK;
        let good = (0..blocks).filter(|i| score(first + i * BLOCK, skipped + i * BLOCK) > 0.98).count();
        let heard = got.chunks(BLOCK).filter(|b| b.iter().any(|s| s.abs() > 1e-4)).count();
        let share = 100.0 * (good * BLOCK) as f64 / clip.len() as f64;
        eprintln!(
            "HOST_SLOW_PICTURES os={} press={press} picture_ms={PICTURE_MS} in_order={share:.1}% heard_ms={} clip_ms=4000 pictures={pictures}",
            std::env::consts::OS,
            heard * 10,
        );
        assert!(share >= 99.0, "only {share:.1} % of the clip was sent in order, press={press}");
        assert!(heard <= 402, "sound was sent twice: {} ms of a clip of 4000 ms", heard * 10);
        // The slow pictures were there, and the sound did not wait for them.
        assert!((5..=2 * 5000 / PICTURE_MS).contains(&pictures), "{pictures} pictures in 5 s of sound");
        host.close_stdin_and_wait(Duration::from_secs(2));
    }
    let _ = std::fs::remove_file(&file);
}

/// The sound goes on while a picture is drawn, so a press must end it before the player gets to it.
#[test]
fn a_press_ends_the_sound_while_a_picture_is_drawn() {
    // Alone: it draws 60 pictures per second, and other tests here measure time as well.
    let _guard = BENCH_LOCK.write().unwrap_or_else(|e| e.into_inner());
    const ROUNDS: usize = 3;
    let file = temp_file("press-sound.pptx", &build_moving_sound_deck(sine_wav(5), 5, true, true));
    let t = Duration::from_secs(10);

    for picture_ms in ["0", "400"] {
        let mut host = HostProc::spawn(&[("PPT_PLAYER_HOST_TEST_SLOW_PICTURE_MS", picture_ms)]);
        let open = host.request(
            "open",
            json!({"deckId": "d", "file": file.to_string_lossy(), "width": 320, "height": 180}),
            t,
        );
        assert_eq!(open["ok"], json!(true), "{open}");
        let mut pipe = connect_audio_pipe(open["audioPipe"].as_str().unwrap());
        let (tx, blocks) = mpsc::channel();
        thread::spawn(move || {
            let mut raw = [0u8; 3840];
            while pipe.read_exact(&mut raw).is_ok() {
                let samples: Vec<f32> =
                    raw.chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect();
                if tx.send((Instant::now(), rms(&samples))).is_err() {
                    break;
                }
            }
        });

        for (name, command) in [
            ("jump", json!({"cmd": "goto", "deckId": "d", "index": 0})),
            ("next", json!({"cmd": "next", "deckId": "d"})),
            ("back", json!({"cmd": "prev", "deckId": "d"})),
            ("mute", json!({"cmd": "setVolume", "volume": 1.0, "muted": true})),
            ("volume", json!({"cmd": "setVolume", "volume": 0.25, "muted": false})),
        ] {
            let (mut last, mut sent) = (Vec::new(), Vec::new());
            for _ in 0..ROUNDS {
                host.request("restoreVolume", json!({}), t);
                assert_eq!(host.request("goto", json!({"deckId": "d", "index": 1}), t)["ok"], json!(true));
                // The tone is there at full level: 0.35.
                let mut loud = 0;
                while loud < 10 {
                    let (_, level) = blocks.recv_timeout(t).expect("sound of the slide");
                    loud = if level > 0.3 { loud + 1 } else { 0 };
                }
                // A picture is out, so the next one is being drawn.
                host.drain_events();
                host.next_event(t, |e| e["event"] == "picture").expect("the slide moves");
                while blocks.try_recv().is_ok() {}
                let pressed = Instant::now();
                host.send_raw(command.clone());
                let (mut until, mut old) = (0.0f64, 0);
                while let Some(left) = Duration::from_millis(600).checked_sub(pressed.elapsed()) {
                    let Ok((at, level)) = blocks.recv_timeout(left) else { break };
                    if level > 0.12 {
                        until = (at - pressed).as_secs_f64() * 1000.0;
                        old += 10;
                    }
                }
                last.push(until);
                sent.push(f64::from(old));
            }
            let (_, median, _, max) = summarize_ms(&mut last);
            let (_, sent_median, _, sent_max) = summarize_ms(&mut sent);
            eprintln!(
                "HOST_PRESS_SOUND os={} picture_ms={picture_ms} press={name} old_sound_until_ms median={median:.0} max={max:.0} old_sound_sent_ms median={sent_median:.0} max={sent_max:.0}",
                std::env::consts::OS,
            );
            assert!(median < 200.0, "{name}: the old sound went on for {median:.0} ms with pictures of {picture_ms} ms");
        }
        host.close_stdin_and_wait(Duration::from_secs(2));
    }
    let _ = std::fs::remove_file(&file);
}

#[test]
fn closing_or_a_crash_leaves_no_sound_behind() {
    let _guard = BENCH_LOCK.read().unwrap_or_else(|e| e.into_inner());
    let mut host = HostProc::spawn(&[("PPT_PLAYER_HOST_TEST_PANIC_DECK", "bad")]);
    let t = Duration::from_secs(10);
    for (deck, command) in [("bad", "next"), ("good", "close")] {
        let open = host.request(
            "open",
            json!({"deckId": deck, "file": fixture("sample-anim.pptx").to_string_lossy(), "width": 320, "height": 180}),
            t,
        );
        assert_eq!(open["ok"], json!(true), "{open}");
        let mut pipe = connect_audio_pipe(open["audioPipe"].as_str().unwrap());
        assert_eq!(host.request("goto", json!({"deckId": deck, "index": 4}), t)["ok"], json!(true));
        let (tx, ended) = mpsc::channel();
        thread::spawn(move || {
            let mut raw = [0u8; 3840];
            while pipe.read_exact(&mut raw).is_ok() {}
            let _ = tx.send(());
        });
        host.request(command, json!({"deckId": deck}), t);
        ended.recv_timeout(Duration::from_secs(3)).unwrap_or_else(|_| panic!("{deck}: the sound goes on"));
        #[cfg(target_os = "linux")]
        {
            let deadline = Instant::now() + Duration::from_secs(3);
            loop {
                // Linux keeps 15 letters of a thread name.
                let left: Vec<String> = std::fs::read_dir(format!("/proc/{}/task", host.pid()))
                    .expect("threads of the host")
                    .filter_map(|task| std::fs::read_to_string(task.ok()?.path().join("comm")).ok())
                    .filter(|name| name.starts_with("ppt-host-audio") || name.starts_with("ppt-player-audi"))
                    .collect();
                if left.is_empty() {
                    break;
                }
                assert!(Instant::now() < deadline, "{deck}: threads left behind: {left:?}");
                thread::sleep(Duration::from_millis(20));
            }
        }
    }
    host.close_stdin_and_wait(Duration::from_secs(2));
}

/// The app takes a missing `ping` answer for a dead player and ends it, with the deck on air.
#[test]
fn a_deck_that_opens_for_long_leaves_ping_and_the_deck_on_air_alone() {
    let _guard = BENCH_LOCK.read().unwrap_or_else(|e| e.into_inner());
    let mut host = HostProc::spawn(&[("PPT_PLAYER_HOST_TEST_SLOW_OPEN_DECK", "next-deck")]);
    let t = Duration::from_secs(10);
    let args = |deck: &str| json!({"deckId": deck, "file": fixture("sample-12.pptx").to_string_lossy(), "width": 320, "height": 180});

    assert_eq!(host.request("open", args("on-air"), t)["ok"], json!(true));
    let mut slow = args("next-deck");
    slow["cmd"] = json!("open");
    host.send_raw(slow);
    // Longer than a deck on air may hang (5 s), shorter than this open takes (8 s).
    thread::sleep(Duration::from_secs(6));

    assert_eq!(host.request("ping", json!({}), Duration::from_secs(1))["ok"], json!(true));
    assert_eq!(host.request("next", json!({"deckId": "on-air"}), t)["ok"], json!(true));
    host.next_event(t, |e| e["event"] == "position" && e["deckId"] == "next-deck")
        .expect("the slow deck opens in the end");
}

#[test]
fn panic_in_one_deck_leaves_other_deck_playing_and_keeps_last_picture() {
    let _guard = BENCH_LOCK.read().unwrap_or_else(|e| e.into_inner());
    let mut host = HostProc::spawn(&[("PPT_PLAYER_HOST_TEST_PANIC_DECK", "bad")]);
    let t = Duration::from_secs(10);

    let open_bad = host.request(
        "open",
        json!({"deckId": "bad", "file": fixture("sample-anim.pptx").to_string_lossy(), "width": 320, "height": 180}),
        t,
    );
    assert_eq!(open_bad["ok"], json!(true));
    let bad_shm_path = open_bad["pictures"].as_str().unwrap().to_string();
    let bad_shm = ShmReader::open(&bad_shm_path);
    let (_, bad_before) = bad_shm.read_frame();

    let open_good = host.request(
        "open",
        json!({"deckId": "good", "file": fixture("sample-12.pptx").to_string_lossy(), "width": 320, "height": 180}),
        t,
    );
    assert_eq!(open_good["ok"], json!(true));
    let good_shm = ShmReader::open(open_good["pictures"].as_str().unwrap());

    // Trigger the forced panic in "bad".
    let bad_next = host.request("next", json!({"deckId": "bad"}), t);
    assert_eq!(bad_next["ok"], json!(false));
    assert_eq!(bad_next["code"], json!("error"));

    let err_ev = host
        .next_event(t, |e| e["event"] == "error" && e["deckId"] == "bad")
        .expect("error event for panicking deck");
    assert!(err_ev["message"].as_str().is_some_and(|m| !m.is_empty()));

    // Last picture of "bad" stays readable and unchanged.
    let (_, bad_after) = bad_shm.read_frame();
    assert_eq!(bad_after, bad_before, "last picture of panicked deck must stay intact");

    // Ping still succeeds and "good" keeps playing normally.
    assert_eq!(host.request("ping", json!({}), t)["ok"], json!(true));
    let good_before = good_shm.number();
    assert_eq!(host.request("goto", json!({"deckId": "good", "index": 4}), t)["ok"], json!(true));
    assert!(good_shm.number() > good_before);
    let good_pos = host
        .next_event(t, |e| e["event"] == "position" && e["deckId"] == "good" && e["index"] == 4)
        .expect("good deck still emits position");
    assert_eq!(good_pos["index"], json!(4));

    drop(bad_shm);
    drop(good_shm);
    assert_eq!(host.request("close", json!({"deckId": "bad"}), t)["ok"], json!(true));
    assert!(!Path::new(&bad_shm_path).exists());
    let status = host.close_stdin_and_wait(Duration::from_secs(2));
    assert!(status.success());
}

fn png_dimensions(path: &Path) -> (u32, u32) {
    let bytes = std::fs::read(path).expect("read exported png");
    assert!(bytes.len() >= 24 && &bytes[..8] == b"\x89PNG\r\n\x1a\n", "valid PNG header");
    let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    (w, h)
}

#[test]
fn export_fixtures_writes_static_pngs_metadata_and_operator_report() {
    let _guard = BENCH_LOCK.read().unwrap_or_else(|e| e.into_inner());
    let bin = env!("CARGO_BIN_EXE_ppt-player-host");

    for (name, exp_slides, exp_h, exp_static) in [
        ("sample-anim.pptx", 6usize, 1080u32, false),
        ("sample-12.pptx", 12usize, 1440u32, true),
        ("sample-4x3.pptx", 3usize, 1440u32, true),
    ] {
        let out_dir = std::env::temp_dir().join(format!(
            "ppt-host-export-{}-{}-{name}",
            std::process::id(),
            TEMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let out = Command::new(bin)
            .args(["export", &fixture(name).to_string_lossy(), &out_dir.to_string_lossy(), "1920"])
            .output()
            .expect("run ppt-player-host export");
        assert!(
            out.status.success(),
            "export {name} failed: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        let stdout = String::from_utf8_lossy(&out.stdout);
        let line = stdout.lines().rfind(|l| !l.trim().is_empty()).expect("export JSON line");
        eprintln!("HOST_EXPORT fixture={name} json={line}");
        let meta: Value = serde_json::from_str(line).expect("parse export JSON");

        assert_eq!(meta["width"], json!(1920));
        assert_eq!(meta["height"], json!(exp_h));
        assert_eq!(meta["isStatic"], json!(exp_static));
        assert_eq!(meta["pdf"], json!(""));
        assert!(meta["report"].is_array(), "export report must be an array");
        assert_eq!(meta["notes"].as_array().unwrap().len(), exp_slides);
        assert_eq!(meta["clicks"].as_array().unwrap().len(), exp_slides);
        assert_eq!(meta["hidden"].as_array().unwrap().len(), exp_slides);

        let work = out_dir.join("_export");
        for i in 1..=exp_slides {
            let png = work.join(format!("Slide{i}.png"));
            assert!(png.is_file(), "missing {}", png.display());
            assert_eq!(png_dimensions(&png), (1920, exp_h));
        }

        // Verify exported clicks and hidden match the real Player's playback.
        let mut player = Player::open(&fixture(name)).expect("open fixture directly");
        assert_eq!(meta["clicks"], json!(player.slide_clicks()));
        assert_eq!(meta["hidden"], json!(player.slide_hidden()));
        assert_eq!(meta["report"], json!(player.operator_report()));

        if name == "sample-anim.pptx" {
            assert_eq!(meta["clicks"], json!([3, 1, 0, 0, 0, 0]));
            assert_eq!(meta["hidden"], json!([false, false, false, true, false, false]));
            assert_eq!(meta["notes"][0], json!("Notes of slide 1"));
            // Resting export of slide 1 includes shapes that wait for clicks during live playback.
            let exported_s1 = std::fs::read(work.join("Slide1.png")).expect("read Slide1.png");
            let live_t0 = player.render_frame(0.0, 1920, 1080).to_png();
            assert_ne!(
                exported_s1, live_t0,
                "static export of slide 1 must show all shapes in place, not hidden by entrance animations"
            );
        } else if name == "sample-12.pptx" {
            assert_eq!(meta["notes"][1], json!("Catatan slide 2"));
            assert_eq!(meta["notes"][9], json!("Catatan slide 10"));
        }

        let _ = std::fs::remove_dir_all(&out_dir);
    }

    // Speaker notes round-trip through export.
    let mut pres = Presentation::default();
    let layout = pres.slides[0].layout;
    pres.slides.push(Arc::new(Slide { id: SlideId(301), layout, ..Default::default() }));
    Arc::make_mut(&mut pres.slides[0]).notes = TextBody::from_text("First line\nSecond line");
    Arc::make_mut(&mut pres.slides[0]).has_notes_slide = true;
    pres.fix_next_id();
    let notes_pptx = temp_file("notes.pptx", &deckcraft_pptx::export(&pres).expect("export notes deck"));
    let out_dir = std::env::temp_dir().join(format!(
        "ppt-host-export-notes-{}-{}",
        std::process::id(),
        TEMP_SEQ.fetch_add(1, Ordering::Relaxed)
    ));
    let out = Command::new(bin)
        .args(["export", &notes_pptx.to_string_lossy(), &out_dir.to_string_lossy(), "640"])
        .output()
        .expect("run export on notes deck");
    assert!(out.status.success(), "notes export failed: {}", String::from_utf8_lossy(&out.stderr));
    let meta: Value = serde_json::from_str(String::from_utf8_lossy(&out.stdout).trim()).expect("parse");
    assert_eq!(meta["notes"][0], json!("First line\nSecond line"));
    assert_eq!(meta["notes"][1], json!(""));
    let _ = std::fs::remove_file(&notes_pptx);
    let _ = std::fs::remove_dir_all(&out_dir);
}

#[test]
fn export_errors_use_expected_codes() {
    let _guard = BENCH_LOCK.read().unwrap_or_else(|e| e.into_inner());
    let bin = env!("CARGO_BIN_EXE_ppt-player-host");
    let out_dir = std::env::temp_dir().join(format!(
        "ppt-host-export-err-{}-{}",
        std::process::id(),
        TEMP_SEQ.fetch_add(1, Ordering::Relaxed)
    ));

    let run_err = |file: &Path| -> String {
        let out = Command::new(bin)
            .args(["export", &file.to_string_lossy(), &out_dir.to_string_lossy(), "640"])
            .output()
            .expect("spawn export");
        assert!(!out.status.success(), "expected failure for {}", file.display());
        String::from_utf8_lossy(&out.stderr).into_owned()
    };

    let missing = out_dir.join("no-such.pptx");
    assert!(run_err(&missing).starts_with("NOTFOUND:"));

    let pw = temp_file("export-pw.pptx", &encrypted_pptx_bytes());
    assert!(run_err(&pw).starts_with("PASSWORD:"));

    let mut ole2 = vec![0u8; 512];
    ole2[..8].copy_from_slice(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
    let old_ppt = temp_file("legacy.ppt", &ole2);
    assert!(run_err(&old_ppt).starts_with("OLDFORMAT:"));
    let old_renamed = temp_file("legacy-no-ext.pptx", &ole2);
    assert!(run_err(&old_renamed).starts_with("OLDFORMAT:"));

    let broken = temp_file("broken-export.pptx", b"not a zip archive");
    assert!(run_err(&broken).starts_with("OPEN:"));

    let _ = std::fs::remove_file(&pw);
    let _ = std::fs::remove_file(&old_ppt);
    let _ = std::fs::remove_file(&old_renamed);
    let _ = std::fs::remove_file(&broken);
    let _ = std::fs::remove_dir_all(&out_dir);
}

#[test]
fn measure_host_latency_still_cpu_and_two_deck_memory() {
    let _guard = BENCH_LOCK.write().unwrap_or_else(|e| e.into_inner());
    let mut host = HostProc::spawn(&[]);
    let t = Duration::from_secs(15);

    // 1. Open two fixture decks at 1920x1080 and measure resident memory.
    let open1 = host.request(
        "open",
        json!({"deckId": "m1", "file": fixture("sample-anim.pptx").to_string_lossy(), "width": 1920, "height": 1080}),
        t,
    );
    assert_eq!(open1["ok"], json!(true));
    let open2 = host.request(
        "open",
        json!({"deckId": "m2", "file": fixture("sample-12.pptx").to_string_lossy(), "width": 1920, "height": 1080}),
        t,
    );
    assert_eq!(open2["ok"], json!(true));

    // Wait briefly so next-slide prefetch settles before measuring memory and idle CPU.
    thread::sleep(Duration::from_millis(350));
    let rss_bytes = child_rss_bytes(host.pid()).expect("read child RSS");
    let rss_mb = rss_bytes as f64 / (1024.0 * 1024.0);
    eprintln!(
        "HOST_BENCH os={} two_decks_open_rss_mb={rss_mb:.1} rss_bytes={rss_bytes} (1920x1080, sample-anim + sample-12)",
        std::env::consts::OS
    );
    assert!(rss_bytes > 0);

    // 2. Measure CPU usage on still slides (both decks on slide 0, still, 2.0 s window).
    let _ = host.drain_events();
    let cpu0 = child_cpu_secs(host.pid()).expect("read child CPU before still window");
    let wall0 = Instant::now();
    thread::sleep(Duration::from_secs(2));
    let wall_secs = wall0.elapsed().as_secs_f64();
    let cpu1 = child_cpu_secs(host.pid()).expect("read child CPU after still window");
    let still_events = host.drain_events();
    let still_pics = still_events.iter().filter(|e| e["event"] == "picture").count();
    let cpu_pct = ((cpu1 - cpu0).max(0.0) / wall_secs) * 100.0;
    eprintln!(
        "HOST_BENCH os={} still_slide_cpu_pct_one_core={cpu_pct:.3}% still_pictures={still_pics} (2.0s window after 350ms settle, 1920x1080)",
        std::env::consts::OS
    );
    assert_eq!(still_pics, 0, "still slides must not draw or send picture events");
    assert!(
        cpu_pct < 1.0,
        "still slide used {cpu_pct:.3}% of one core (limit: < 1.0%)"
    );

    // 3. Measure time from `next` to the new picture across fixture decks at 1920x1080.
    // Pause 250 ms after each press so next-slide background prefetch settles (realistic pace).
    let mut reply_ms_all = Vec::new();
    let mut diff_ms_all = Vec::new();

    // sample-anim.pptx has 8 visible presses (Slide 4 is hidden):
    // slide 1 (3 clicks) -> slide 2 (1 click) -> slide 3 -> slide 5 -> slide 6.
    let shm1 = ShmReader::open(open1["pictures"].as_str().unwrap());
    measure_deck_presses(&mut host, "m1", &shm1, 8, t, &mut reply_ms_all, &mut diff_ms_all);
    drop(shm1);
    assert_eq!(host.request("close", json!({"deckId": "m1"}), t)["ok"], json!(true));

    // sample-12.pptx has 12 slides, 0 clicks each, none hidden = 11 presses.
    let shm2 = ShmReader::open(open2["pictures"].as_str().unwrap());
    measure_deck_presses(&mut host, "m2", &shm2, 11, t, &mut reply_ms_all, &mut diff_ms_all);
    drop(shm2);

    let (r_min, r_med, r_p95, r_max) = summarize_ms(&mut reply_ms_all);
    let (d_min, d_med, d_p95, d_max) = summarize_ms(&mut diff_ms_all);
    let n = reply_ms_all.len();
    eprintln!(
        "HOST_BENCH os={} next_to_picture_ms: n={n} min={r_min:.2} med={r_med:.2} p95={r_p95:.2} max={r_max:.2} (1920x1080, sample-anim + sample-12, 250ms settle)",
        std::env::consts::OS
    );
    eprintln!(
        "HOST_BENCH os={} next_to_diff_picture_ms: n={n} min={d_min:.2} med={d_med:.2} p95={d_p95:.2} max={d_max:.2} (includes Fade transition at 0% on slide 3)",
        std::env::consts::OS
    );
    #[cfg(windows)]
    assert!(
        r_max <= 50.0,
        "next-to-picture max {r_max:.2} ms exceeded 50 ms on Windows"
    );
    // Note: Slide 3 of sample-anim.pptx has a 750 ms smooth Fade transition whose first non-zero
    // 1/255 alpha change occurs at frame 2 (~33.3 ms + compose); every press is verified to differ
    // within 500 ms inside `measure_deck_presses`, and `r_max <= 50 ms` verifies the first new
    // picture on every press.

    let status = host.close_stdin_and_wait(Duration::from_secs(2));
    assert!(status.success());
}

/// Steps of 1 ms found 0.61 here, in a recording without any fault.
#[test]
fn best_correlation_finds_a_place_between_two_milliseconds() {
    let clip: Vec<f32> = chirp_wav(4)[44..]
        .chunks_exact(2)
        .flat_map(|b| [f32::from(i16::from_le_bytes([b[0], b[1]])) / 32768.0; 2])
        .collect();
    let start = 7_210 + 27; // 150.2 ms and 27 samples
    let (corr, offset_ms) =
        best_correlation(&clip[start * 2..(start + 48_000) * 2], &clip[..3 * 48_000 * 2], 0.2502);
    assert!(corr > 0.999, "corr={corr:.4}");
    assert!((offset_ms - 27.0 / 48.0).abs() < 0.03, "offset_ms={offset_ms:.2}");
}

fn best_correlation(captured: &[f32], reference: &[f32], expected_secs: f64) -> (f64, f64) {
    let win_start = 4_800usize; // 0.1 s into capture
    let win_len = 24_000usize; // 0.5 s
    let cap_mono: Vec<f64> = (win_start..win_start + win_len)
        .map(|i| 0.5 * (f64::from(captured[i * 2]) + f64::from(captured[i * 2 + 1])))
        .collect();
    let ref_mono: Vec<f64> = reference
        .chunks_exact(2)
        .map(|c| 0.5 * (f64::from(c[0]) + f64::from(c[1])))
        .collect();
    let cap_energy: f64 = cap_mono.iter().map(|v| v * v).sum::<f64>().sqrt();

    let expected_frame = (expected_secs * 48_000.0).round() as isize;
    let search_lo = (expected_frame - 12_000).max(0) as usize;
    let search_hi = ((expected_frame + 12_000) as usize).min(ref_mono.len().saturating_sub(win_len));

    let corr_at = |offset: usize| -> f64 {
        let mut dot = 0.0;
        let mut ref_e = 0.0;
        for i in 0..win_len {
            let r = ref_mono[offset + i];
            dot += cap_mono[i] * r;
            ref_e += r * r;
        }
        if ref_e <= 1e-12 || cap_energy <= 1e-12 {
            0.0
        } else {
            dot / (cap_energy * ref_e.sqrt())
        }
    };

    // The tone swings up to 700 times per second here. Steps of 1 ms can miss its best place and
    // settle one swing beside it; 8 samples are an eighth of a swing.
    const STEP: usize = 8;
    let mut best_coarse = search_lo;
    let mut best_corr = f64::NEG_INFINITY;
    for off in (search_lo..=search_hi).step_by(STEP) {
        let c = corr_at(off);
        if c > best_corr {
            best_corr = c;
            best_coarse = off;
        }
    }
    let fine_lo = best_coarse.saturating_sub(STEP).max(search_lo);
    let fine_hi = (best_coarse + STEP).min(search_hi);
    let mut best_off = best_coarse;
    for off in fine_lo..=fine_hi {
        let c = corr_at(off);
        if c > best_corr {
            best_corr = c;
            best_off = off;
        }
    }
    let offset_ms = (best_off as f64 - expected_frame as f64) / 48.0;
    (best_corr, offset_ms)
}

fn silent_blocks_10ms(samples: &[f32]) -> (usize, Vec<usize>) {
    let mut indices = Vec::new();
    for (idx, block) in samples.chunks_exact(960).enumerate() {
        if block.iter().all(|s| s.abs() <= 1e-6) {
            indices.push(idx);
        }
    }
    (indices.len(), indices)
}

fn fmt_indices(indices: &[usize]) -> String {
    if indices.len() <= 20 {
        return format!("{indices:?}");
    }
    let head = &indices[..12];
    let tail = &indices[indices.len() - 5..];
    format!("{head:?}..{tail:?}")
}

fn measure_deck_presses(
    host: &mut HostProc,
    deck_id: &str,
    shm: &ShmReader,
    presses: usize,
    timeout: Duration,
    reply_ms_all: &mut Vec<f64>,
    diff_ms_all: &mut Vec<f64>,
) {
    let mut stuck_presses = Vec::new();
    for press in 1..=presses {
        let _ = host.drain_events();
        let (num_before, px_before) = shm.read_frame();
        let t0 = Instant::now();
        let reply = host.request("next", json!({"deckId": deck_id}), timeout);
        let reply_ms = t0.elapsed().as_secs_f64() * 1000.0;
        assert_eq!(reply["ok"], json!(true));
        let (num_after, mut px_after) = shm.read_frame();
        let mut diff_ms = reply_ms;
        if px_after == px_before {
            // A Fade transition starts at 0% (same pixels as before); wait for the first picture
            // whose pixels differ.
            let deadline = Instant::now() + Duration::from_millis(500);
            while px_after == px_before && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(2));
                let (_, px) = shm.read_frame();
                px_after = px;
            }
            diff_ms = t0.elapsed().as_secs_f64() * 1000.0;
        }
        let pos = host.next_event(Duration::from_millis(500), |e| {
            e["event"] == "position" && e["deckId"] == deck_id
        });
        let slide = pos.as_ref().and_then(|e| e["index"].as_i64()).unwrap_or(-1);
        let step = pos.as_ref().and_then(|e| e["step"].as_i64()).unwrap_or(-1);
        eprintln!(
            "  HOST_PRESS os={} deck={deck_id} press={press}/{presses} slide={slide} step={step} pic={num_before}->{num_after} reply_ms={reply_ms:.2} diff_ms={diff_ms:.2}",
            std::env::consts::OS
        );
        assert!(
            num_after > num_before,
            "deck={deck_id} press={press}/{presses} slide={slide} step={step}: next must publish a new picture (pic={num_before}->{num_after})"
        );
        if px_after == px_before {
            stuck_presses.push((press, slide, step));
        }
        reply_ms_all.push(reply_ms);
        diff_ms_all.push(diff_ms);
        thread::sleep(Duration::from_millis(250));
    }
    assert!(
        stuck_presses.is_empty(),
        "deck={deck_id}: picture never differed after presses {stuck_presses:?}"
    );
}

fn summarize_ms(vals: &mut [f64]) -> (f64, f64, f64, f64) {
    vals.sort_by(|a, b| a.total_cmp(b));
    let n = vals.len();
    let min = vals[0];
    let med = vals[n / 2];
    let p95 = vals[((n as f64 * 0.95).ceil() as usize).saturating_sub(1).min(n - 1)];
    let max = vals[n - 1];
    (min, med, p95, max)
}

// ---- Per-OS child process CPU & RSS measurement ----

#[cfg(target_os = "linux")]
fn child_cpu_secs(pid: u32) -> Option<f64> {
    unsafe extern "C" {
        fn sysconf(name: i32) -> i64;
    }
    const SC_CLK_TCK: i32 = 2;
    let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    let after_comm = stat.rsplit_once(')')?.1;
    let mut fields = after_comm.split_whitespace();
    let utime: u64 = fields.nth(11)?.parse().ok()?;
    let stime: u64 = fields.next()?.parse().ok()?;
    // SAFETY: POSIX `sysconf(_SC_CLK_TCK)` takes a constant integer and has no pointer args.
    let hz = unsafe { sysconf(SC_CLK_TCK) };
    if hz <= 0 {
        return None;
    }
    Some((utime + stime) as f64 / hz as f64)
}

#[cfg(target_os = "linux")]
fn child_rss_bytes(pid: u32) -> Option<u64> {
    let status = std::fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
    for line in status.lines() {
        if let Some(rest) = line.strip_prefix("VmRSS:") {
            let kb: u64 = rest.split_whitespace().next()?.parse().ok()?;
            return Some(kb.saturating_mul(1024));
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn macos_task_info(pid: u32) -> Option<(u64, u64)> {
    use std::ffi::c_void;

    #[repr(C)]
    #[derive(Default)]
    struct ProcTaskInfo {
        pti_virtual_size: u64,
        pti_resident_size: u64,
        pti_total_user: u64,
        pti_total_system: u64,
        pti_threads_user: u64,
        pti_threads_system: u64,
        pti_policy: i32,
        pti_faults: i32,
        pti_pageins: i32,
        pti_cow_faults: i32,
        pti_messages_sent: i32,
        pti_messages_received: i32,
        pti_syscalls_mach: i32,
        pti_syscalls_unix: i32,
        pti_csw: i32,
        pti_threadnum: i32,
        pti_numrunning: i32,
        pti_priority: i32,
    }
    #[repr(C)]
    #[derive(Default)]
    struct MachTimebaseInfo {
        numer: u32,
        denom: u32,
    }
    unsafe extern "C" {
        fn proc_pidinfo(
            pid: i32,
            flavor: i32,
            arg: u64,
            buffer: *mut c_void,
            buffersize: i32,
        ) -> i32;
        fn mach_timebase_info(info: *mut MachTimebaseInfo) -> i32;
    }
    const PROC_PIDTASKINFO: i32 = 4;
    let mut info = ProcTaskInfo::default();
    let size = std::mem::size_of::<ProcTaskInfo>() as i32;
    // SAFETY: `info` is stack-allocated with exact `size` matching `struct proc_taskinfo`.
    let rc = unsafe {
        proc_pidinfo(pid as i32, PROC_PIDTASKINFO, 0, &mut info as *mut _ as *mut c_void, size)
    };
    if rc != size {
        return None;
    }
    let mut tb = MachTimebaseInfo::default();
    // SAFETY: `tb` is a valid stack-allocated `mach_timebase_info_data_t`.
    if unsafe { mach_timebase_info(&mut tb) } != 0 || tb.denom == 0 {
        return None;
    }
    let ticks = info.pti_total_user.saturating_add(info.pti_total_system) as u128;
    let ns = (ticks * tb.numer as u128 / tb.denom as u128) as u64;
    Some((ns, info.pti_resident_size))
}

#[cfg(target_os = "macos")]
fn child_cpu_secs(pid: u32) -> Option<f64> {
    let (ns, _) = macos_task_info(pid)?;
    Some(ns as f64 / 1e9)
}

#[cfg(target_os = "macos")]
fn child_rss_bytes(pid: u32) -> Option<u64> {
    let (_, rss) = macos_task_info(pid)?;
    Some(rss)
}

#[cfg(windows)]
fn child_cpu_secs(pid: u32) -> Option<f64> {
    use std::ffi::c_void;

    #[repr(C)]
    #[derive(Default)]
    struct FileTime {
        low: u32,
        high: u32,
    }
    impl FileTime {
        fn secs(&self) -> f64 {
            let ticks = ((self.high as u64) << 32) | (self.low as u64);
            ticks as f64 / 10_000_000.0
        }
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn OpenProcess(desired_access: u32, inherit_handle: i32, pid: u32) -> *mut c_void;
        fn GetProcessTimes(
            process: *mut c_void,
            creation: *mut FileTime,
            exit: *mut FileTime,
            kernel: *mut FileTime,
            user: *mut FileTime,
        ) -> i32;
        fn CloseHandle(handle: *mut c_void) -> i32;
    }
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    // SAFETY: Standard Win32 calls with valid stack pointers and closed handle.
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return None;
        }
        let (mut c, mut e, mut k, mut u) = (
            FileTime::default(),
            FileTime::default(),
            FileTime::default(),
            FileTime::default(),
        );
        let ok = GetProcessTimes(h, &mut c, &mut e, &mut k, &mut u);
        CloseHandle(h);
        (ok != 0).then(|| k.secs() + u.secs())
    }
}

#[cfg(windows)]
fn child_rss_bytes(pid: u32) -> Option<u64> {
    use std::ffi::c_void;

    #[repr(C)]
    #[allow(non_snake_case)]
    struct ProcessMemoryCounters {
        cb: u32,
        PageFaultCount: u32,
        PeakWorkingSetSize: usize,
        WorkingSetSize: usize,
        QuotaPeakPagedPoolUsage: usize,
        QuotaPagedPoolUsage: usize,
        QuotaPeakNonPagedPoolUsage: usize,
        QuotaNonPagedPoolUsage: usize,
        PagefileUsage: usize,
        PeakPagefileUsage: usize,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn OpenProcess(desired_access: u32, inherit_handle: i32, pid: u32) -> *mut c_void;
        fn K32GetProcessMemoryInfo(
            process: *mut c_void,
            counters: *mut ProcessMemoryCounters,
            cb: u32,
        ) -> i32;
        fn CloseHandle(handle: *mut c_void) -> i32;
    }
    const PROCESS_QUERY_INFORMATION: u32 = 0x0400;
    const PROCESS_VM_READ: u32 = 0x0010;
    // SAFETY: Standard Win32 calls with valid stack struct of matching `cb` size.
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, 0, pid);
        if h.is_null() {
            return None;
        }
        let mut counters = ProcessMemoryCounters {
            cb: std::mem::size_of::<ProcessMemoryCounters>() as u32,
            PageFaultCount: 0,
            PeakWorkingSetSize: 0,
            WorkingSetSize: 0,
            QuotaPeakPagedPoolUsage: 0,
            QuotaPagedPoolUsage: 0,
            QuotaPeakNonPagedPoolUsage: 0,
            QuotaNonPagedPoolUsage: 0,
            PagefileUsage: 0,
            PeakPagefileUsage: 0,
        };
        let ok = K32GetProcessMemoryInfo(h, &mut counters, counters.cb);
        CloseHandle(h);
        (ok != 0).then_some(counters.WorkingSetSize as u64)
    }
}
