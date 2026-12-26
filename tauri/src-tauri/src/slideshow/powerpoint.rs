//! The real PowerPoint engine: the unchanged `native/ppt-bridge` helper over its JSON-line protocol
//! (port of `src/main/slideshow/powerpoint-engine.ts`). The helper starts on the first `open`.
//! Requests run concurrently, so a 60 s `open` never holds back the heartbeat `ping`.
//!
//! The helper never kills a `POWERPNT.EXE` it did not start; here a helper that will not end after
//! stdin closed is killed alone (never PowerPoint) and the sound settings are put back by a
//! one-shot `ppt-bridge.exe --restore-audio`.

use super::sound::{AudioReport, DEFAULT_DEVICE_SOUND, SessionSound};
use super::{EngineEvent, EnginePosition, EngineSession, Size, SlideShowEngine};
use crate::ppt::{HelperCallbacks, JsonLineHelper};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::thread;
use std::time::{Duration, Instant};

pub const HELPER_START_FAILED: &str =
    "The slide show helper could not start. Reinstall Bridgecast. Showing still slides.";
const HELPER_STOPPED: &str = "The slide show helper stopped. Showing still slides.";

const OPEN_TIMEOUT: Duration = Duration::from_secs(60);
const MOVE_TIMEOUT: Duration = Duration::from_secs(5);
const PING_TIMEOUT: Duration = Duration::from_secs(3);
const EDIT_TIMEOUT: Duration = Duration::from_secs(30);
const SHUTDOWN_WAIT: Duration = Duration::from_secs(5);

/// Where windows go and how big a point is, asked at every `open` (displays can change).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Layout {
    pub dpi: f64,
    pub show: (i64, i64),
    /// Where the parked mirror window sits (outside every display).
    pub mirror: (i64, i64),
}

pub struct EngineOptions {
    pub exe: PathBuf,
    /// Arguments of the helper process (none in the app; a test helper is a script).
    pub args: Vec<String>,
    pub layout: Box<dyn Fn(Size) -> Layout + Send + Sync>,
    pub on_start_failure: Box<dyn Fn(&str) + Send + Sync>,
    pub on_audio: Box<dyn Fn(AudioReport) + Send + Sync>,
    /// Called with a deck id when its show is gone (closed, or the helper stopped).
    pub on_session_end: Box<dyn Fn(&str) + Send + Sync>,
}

type Sink = Arc<dyn Fn(EngineEvent) + Send + Sync>;

struct Inner {
    opts: EngineOptions,
    sinks: Mutex<Vec<Sink>>,
    live: Mutex<Option<Arc<Live>>>,
    /// Held from the check for a running helper until the new one is in `live`.
    starting: Mutex<()>,
    start_error: Mutex<Option<String>>,
    sound: Mutex<Option<SessionSound>>,
    audio: Mutex<AudioReport>,
    restored_at_start: AtomicBool,
    placed: Mutex<Option<(i64, i64)>>,
    mirror_placed: Mutex<Option<(i64, i64)>>,
    /// What the helper last answered to a level command (tests read it).
    last_sound_reply: Mutex<Option<Value>>,
}

struct Live {
    helper: OnceLock<JsonLineHelper>,
    sessions: Mutex<HashMap<String, Arc<PptSession>>>,
    stopping: AtomicBool,
    exited: AtomicBool,
    /// The helper answered or sent something: a helper that dies before that failed to start.
    heard: AtomicBool,
}

impl Live {
    fn request(&self, cmd: &str, body: Value, timeout: Duration) -> Result<Value, String> {
        if self.exited.load(Ordering::SeqCst) {
            return Err(HELPER_STOPPED.into());
        }
        let helper = self
            .helper
            .get()
            .ok_or("The slide show helper is not running.")?;
        let reply = helper.request(cmd, body, timeout)?;
        self.heard.store(true, Ordering::SeqCst);
        if reply.get("ok").and_then(Value::as_bool) == Some(true) {
            return Ok(reply);
        }
        Err(reply
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("The slide show helper refused the command.")
            .to_string())
    }
}

pub struct PowerPointEngine {
    inner: Arc<Inner>,
}

impl PowerPointEngine {
    pub fn new(opts: EngineOptions) -> Arc<Self> {
        Arc::new(Self {
            inner: Arc::new(Inner {
                opts,
                sinks: Mutex::new(Vec::new()),
                live: Mutex::new(None),
                starting: Mutex::new(()),
                start_error: Mutex::new(None),
                sound: Mutex::new(None),
                audio: Mutex::new(AudioReport::none()),
                restored_at_start: AtomicBool::new(false),
                placed: Mutex::new(None),
                mirror_placed: Mutex::new(None),
                last_sound_reply: Mutex::new(None),
            }),
        })
    }

    /// The start failure the operator sees, until a later open works.
    pub fn helper_error(&self) -> Option<String> {
        self.inner.start_error.lock().ok().and_then(|e| e.clone())
    }

    pub fn running(&self) -> bool {
        self.inner
            .live
            .lock()
            .is_ok_and(|l| l.as_ref().is_some_and(|l| !l.exited.load(Ordering::SeqCst)))
    }

    /// PowerPoint's own session level and mute (`None` = put them back). Remembered, and applied
    /// again after every open: the session only exists once PowerPoint plays.
    pub fn set_sound(&self, sound: Option<SessionSound>) -> Result<(), String> {
        let sound = sound.map(|s| SessionSound {
            volume: s.volume.clamp(0.0, 1.0),
            muted: s.muted,
        });
        if let Ok(mut s) = self.inner.sound.lock() {
            *s = sound;
        }
        let Some(live) = self.inner.live_now() else {
            return Ok(());
        };
        let reply = match sound {
            Some(s) => live.request(
                "setVolume",
                json!({ "volume": s.volume, "muted": s.muted }),
                MOVE_TIMEOUT,
            ),
            None => live.request("restoreVolume", json!({}), MOVE_TIMEOUT),
        }?;
        if let Ok(mut r) = self.inner.last_sound_reply.lock() {
            *r = Some(reply);
        }
        Ok(())
    }

    /// What a test can read: the remembered level, the helper's last answer to it and the route.
    pub fn debug(&self) -> Value {
        let sound = self.inner.sound.lock().ok().and_then(|s| *s);
        let audio = self.inner.audio.lock().map(|a| a.clone()).unwrap_or_else(|_| AudioReport::none());
        json!({
            "running": self.running(),
            "sound": sound.map(|s| json!({ "volume": s.volume, "muted": s.muted })),
            "lastSoundReply": self.inner.last_sound_reply.lock().ok().and_then(|r| r.clone()),
            "audio": { "mode": audio.mode, "pipe": audio.pipe, "note": audio.note },
            "helperError": self.helper_error()
        })
    }
}

impl Inner {
    fn live_now(&self) -> Option<Arc<Live>> {
        self.live
            .lock()
            .ok()
            .and_then(|l| l.clone())
            .filter(|l| !l.exited.load(Ordering::SeqCst))
    }

    fn emit(&self, ev: EngineEvent) {
        let sinks: Vec<Sink> = self.sinks.lock().map(|s| s.clone()).unwrap_or_default();
        for s in sinks {
            s(ev.clone());
        }
    }

    fn report_audio(&self, report: AudioReport) {
        if let Ok(mut a) = self.audio.lock() {
            *a = report.clone();
        }
        (self.opts.on_audio)(report);
    }

    fn fail_start(&self, reason: &str) -> String {
        eprintln!("[ppt-bridge] start failed: {reason}");
        if let Ok(mut e) = self.start_error.lock() {
            *e = Some(HELPER_START_FAILED.into());
        }
        (self.opts.on_start_failure)(HELPER_START_FAILED);
        HELPER_START_FAILED.into()
    }

    /// The running helper, started when there is none. Decks that open at once share one start.
    fn start(self: &Arc<Self>) -> Result<Arc<Live>, String> {
        let started = {
            let _starting = self.starting.lock();
            self.start_helper()
        };
        // Told without the lock: the app takes its state for this, and may hold it while it opens.
        started.map_err(|reason| self.fail_start(&reason))
    }

    /// Only under `starting`; an error is the reason for the log.
    fn start_helper(self: &Arc<Self>) -> Result<Arc<Live>, String> {
        if let Some(l) = self.live_now() {
            return Ok(l);
        }
        let exe = &self.opts.exe;
        if !exe.exists() {
            return Err(format!("slide show helper not found at {}", exe.display()));
        }
        if !self.restored_at_start.swap(true, Ordering::SeqCst) {
            run_restore_audio(exe.clone());
        }
        let live = Arc::new(Live {
            helper: OnceLock::new(),
            sessions: Mutex::new(HashMap::new()),
            stopping: AtomicBool::new(false),
            exited: AtomicBool::new(false),
            heard: AtomicBool::new(false),
        });
        let on_event = {
            let (me, live) = (Arc::downgrade(self), Arc::clone(&live));
            move |ev: Value| {
                live.heard.store(true, Ordering::SeqCst);
                if let Some(me) = Weak::upgrade(&me) {
                    me.on_bridge_event(&live, &ev);
                }
            }
        };
        let on_exit = {
            let (me, live) = (Arc::downgrade(self), Arc::clone(&live));
            move || {
                if let Some(me) = Weak::upgrade(&me) {
                    let start_failure =
                        !live.heard.load(Ordering::SeqCst) && !live.stopping.load(Ordering::SeqCst);
                    me.gone(&live, start_failure);
                }
            }
        };
        let args: Vec<&str> = self.opts.args.iter().map(String::as_str).collect();
        let helper = JsonLineHelper::spawn_with(
            exe,
            &args,
            Some(HelperCallbacks {
                on_event: Box::new(on_event),
                on_exit: Box::new(on_exit),
            }),
        )?;
        let _ = live.helper.set(helper);
        if let Ok(mut l) = self.live.lock() {
            *l = Some(Arc::clone(&live));
        }
        Ok(live)
    }

    /// The helper process ended.
    fn gone(&self, live: &Arc<Live>, start_failure: bool) {
        if live.exited.swap(true, Ordering::SeqCst) {
            return;
        }
        let ended: Vec<String> = live
            .sessions
            .lock()
            .map(|mut s| s.drain().map(|(id, _)| id).collect())
            .unwrap_or_default();
        if let Ok(mut l) = self.live.lock()
            && l.as_ref().is_some_and(|c| Arc::ptr_eq(c, live))
        {
            *l = None;
        }
        for id in &ended {
            (self.opts.on_session_end)(id);
        }
        self.report_audio(AudioReport::none());
        if start_failure {
            self.fail_start("the helper ended before it answered");
            return;
        }
        if !live.stopping.load(Ordering::SeqCst) {
            eprintln!("[ppt-bridge] helper exited");
            // The helper could not put the sound settings back itself.
            run_restore_audio(self.opts.exe.clone());
            self.emit(EngineEvent::Exited);
        }
    }

    fn on_bridge_event(&self, live: &Arc<Live>, ev: &Value) {
        let deck = ev
            .get("deckId")
            .and_then(Value::as_str)
            .map(ToString::to_string);
        match ev.get("event").and_then(Value::as_str) {
            Some("exited") => self.gone(live, false),
            Some("position") => {
                let int = |k: &str| ev.get(k).and_then(Value::as_i64);
                if let (Some(deck_id), Some(index), Some(step), Some(clicks)) =
                    (deck, int("index"), int("step"), int("clicks"))
                {
                    self.emit(EngineEvent::Position(EnginePosition {
                        deck_id,
                        index,
                        step,
                        clicks,
                    }));
                }
            }
            Some("mirrorClosed") => {
                if let Some(deck_id) = deck
                    && !live.stopping.load(Ordering::SeqCst)
                    && let Some(s) = live
                        .sessions
                        .lock()
                        .ok()
                        .and_then(|s| s.get(&deck_id).cloned())
                {
                    if let Ok(mut c) = s.capture.lock() {
                        *c = Some(None);
                    }
                    self.emit(EngineEvent::MirrorFailed(deck_id));
                }
            }
            Some("mirrorFailed") => {
                if let Some(deck_id) = deck {
                    self.emit(EngineEvent::MirrorFailed(deck_id));
                }
            }
            Some("error") => {
                let message = ev
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("The slide show reported an error.")
                    .to_string();
                self.emit(EngineEvent::Error {
                    deck_id: deck,
                    message,
                });
            }
            _ => {}
        }
    }
}

/// A one-shot `ppt-bridge.exe --restore-audio`: puts PowerPoint's audio session back to what it was
/// before a helper that is gone changed it. Never waits more than 5 s; ends only that helper.
fn run_restore_audio(exe: PathBuf) {
    let _ = thread::Builder::new()
        .name("ppt-restore-audio".into())
        .spawn(move || {
            let mut cmd = Command::new(&exe);
            cmd.arg("--restore-audio")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x0800_0000);
            }
            let Ok(mut child) = cmd.spawn() else { return };
            let end = Instant::now() + Duration::from_secs(5);
            while Instant::now() < end {
                if !matches!(child.try_wait(), Ok(None)) {
                    return;
                }
                thread::sleep(Duration::from_millis(50));
            }
            let _ = child.kill();
            let _ = child.wait();
        });
}

fn num(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(|x| {
            x.as_str()
                .map(ToString::to_string)
                .or_else(|| x.as_i64().map(|n| n.to_string()))
        })
        .filter(|s| !s.is_empty())
}

impl SlideShowEngine for PowerPointEngine {
    fn open(
        &self,
        deck_id: &str,
        file: &str,
        canvas: Size,
    ) -> Result<Arc<dyn EngineSession>, String> {
        let inner = &self.inner;
        let live = inner.start()?;
        let layout = (inner.opts.layout)(canvas);
        let (x, y) = inner
            .placed
            .lock()
            .ok()
            .and_then(|p| *p)
            .unwrap_or(layout.show);
        let (mx, my) = inner
            .mirror_placed
            .lock()
            .ok()
            .and_then(|p| *p)
            .unwrap_or(layout.mirror);
        let res = live.request(
            "open",
            json!({
                "deckId": deck_id,
                "file": file,
                "width": canvas.width,
                "height": canvas.height,
                "dpi": layout.dpi,
                "x": x,
                "y": y,
                "behind": true,
                "mirrorX": mx,
                "mirrorY": my
            }),
            OPEN_TIMEOUT,
        )?;
        let window_id = num(&res, "windowId")
            .ok_or_else(|| "The slide show helper did not return a window.".to_string())?;
        if let Ok(mut e) = inner.start_error.lock() {
            *e = None;
        }
        let mode = match res.get("audio").and_then(Value::as_str) {
            Some(m @ ("pipe" | "fallback" | "device")) => m.to_string(),
            _ => "none".to_string(),
        };
        inner.report_audio(AudioReport {
            note: (mode == "device").then(|| DEFAULT_DEVICE_SOUND.to_string()),
            pipe: res
                .get("audioPipe")
                .and_then(Value::as_str)
                .map(ToString::to_string),
            mode,
        });
        // The remembered level goes to the new session (it did not exist before).
        let sound = inner.sound.lock().ok().and_then(|s| *s);
        if sound.is_some() {
            let _ = self.set_sound(sound);
        }
        let session = Arc::new(PptSession {
            deck_id: deck_id.to_string(),
            window_id,
            capture: Mutex::new(Some(num(&res, "captureId"))),
            live: Arc::downgrade(&live),
            inner: Arc::downgrade(inner),
        });
        if let Ok(mut s) = live.sessions.lock() {
            s.insert(deck_id.to_string(), Arc::clone(&session));
        }
        Ok(session)
    }

    fn subscribe(&self, sink: Box<dyn Fn(EngineEvent) + Send + Sync>) {
        if let Ok(mut s) = self.inner.sinks.lock() {
            s.push(Arc::from(sink));
        }
    }

    fn ping(&self) -> Result<(), String> {
        match self.inner.live_now() {
            None => Ok(()),
            Some(live) => live.request("ping", json!({}), PING_TIMEOUT).map(|_| ()),
        }
    }

    fn set_placement(&self, x: i64, y: i64, live: Option<Value>) -> Result<(), String> {
        if let Ok(mut p) = self.inner.placed.lock() {
            *p = Some((x, y));
        }
        let Some(l) = self.inner.live_now() else {
            return Ok(());
        };
        let mirror = self.inner.mirror_placed.lock().ok().and_then(|m| *m);
        let mut body = json!({ "x": x, "y": y });
        if let (Some(obj), Some(Value::Object(extra))) = (body.as_object_mut(), live) {
            obj.extend(extra);
        }
        if let (Some(obj), Some((mx, my))) = (body.as_object_mut(), mirror) {
            obj.insert("mirrorX".into(), json!(mx));
            obj.insert("mirrorY".into(), json!(my));
        }
        l.request("move", body, MOVE_TIMEOUT).map(|_| ())
    }

    fn set_mirror_at(&self, x: i64, y: i64) -> Result<(), String> {
        if let Ok(mut p) = self.inner.mirror_placed.lock() {
            *p = Some((x, y));
        }
        match self.inner.live_now() {
            None => Ok(()),
            Some(l) => l
                .request(
                    "moveMirror",
                    json!({ "mirrorX": x, "mirrorY": y }),
                    MOVE_TIMEOUT,
                )
                .map(|_| ()),
        }
    }

    fn edit(&self, file: &str) -> Result<(), String> {
        let live = self.inner.start()?;
        live.request("edit", json!({ "file": file }), EDIT_TIMEOUT)
            .map(|_| ())
    }

    fn shutdown(&self) -> Result<(), String> {
        let inner = &self.inner;
        let live = inner.live.lock().ok().and_then(|mut l| l.take());
        inner.report_audio(AudioReport::none());
        let Some(live) = live.filter(|l| !l.exited.load(Ordering::SeqCst)) else {
            return Ok(());
        };
        live.stopping.store(true, Ordering::SeqCst);
        let ended: Vec<String> = live
            .sessions
            .lock()
            .map(|mut s| s.drain().map(|(id, _)| id).collect())
            .unwrap_or_default();
        for id in &ended {
            (inner.opts.on_session_end)(id);
        }
        if let Some(h) = live.helper.get()
            && !h.shutdown_within(SHUTDOWN_WAIT)
        {
            // The helper did not end: only it was killed, so the sound settings are put back here.
            run_restore_audio(inner.opts.exe.clone());
        }
        live.exited.store(true, Ordering::SeqCst);
        Ok(())
    }
}

struct PptSession {
    deck_id: String,
    window_id: String,
    /// `Some(None)`: the mirror failed or closed (never fall back to the show window).
    capture: Mutex<Option<Option<String>>>,
    live: Weak<Live>,
    inner: Weak<Inner>,
}

impl PptSession {
    fn call(&self, cmd: &str, extra: Value) -> Result<(), String> {
        let live = self.live.upgrade().ok_or(HELPER_STOPPED)?;
        if live.exited.load(Ordering::SeqCst) {
            return Err(HELPER_STOPPED.into());
        }
        let mut body = json!({ "deckId": self.deck_id });
        if let (Some(b), Value::Object(e)) = (body.as_object_mut(), extra) {
            b.extend(e);
        }
        live.request(cmd, body, MOVE_TIMEOUT).map(|_| ())
    }
}

impl EngineSession for PptSession {
    fn deck_id(&self) -> &str {
        &self.deck_id
    }

    fn window_id(&self) -> &str {
        &self.window_id
    }

    fn capture_id(&self) -> Option<Option<String>> {
        self.capture.lock().ok().and_then(|c| c.clone())
    }

    fn next(&self) -> Result<(), String> {
        self.call("next", json!({}))
    }

    fn prev(&self) -> Result<(), String> {
        self.call("prev", json!({}))
    }

    fn goto(&self, index: i64) -> Result<(), String> {
        self.call("goto", json!({ "index": index }))
    }

    fn close(&self) -> Result<(), String> {
        if let Some(live) = self.live.upgrade()
            && let Ok(mut s) = live.sessions.lock()
        {
            s.remove(&self.deck_id);
        }
        if let Some(inner) = self.inner.upgrade() {
            (inner.opts.on_session_end)(&self.deck_id);
        }
        self.call("close", json!({}))
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::sync::mpsc::{Receiver, channel};

    /// A stand-in for ppt-bridge.exe: PowerShell answering the JSON-line protocol.
    const FAKE: &str = r#"
# Beside the script: each test has its own folder, and tests run side by side.
$log = Join-Path $PSScriptRoot 'log.txt'
New-Item -Path (Join-Path $PSScriptRoot "started-$PID") -Force | Out-Null
function Send($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $r = $line | ConvertFrom-Json
  Add-Content -Path $log -Value $line
  switch ($r.cmd) {
    'open' {
      if ($r.deckId -eq 'slow') { $pending = $r; continue }
      Send @{ id = $r.id; ok = $true; windowId = '4242'; captureId = '4343'; audio = 'pipe'; audioPipe = '\\.\pipe\fake' }
      Send @{ event = 'position'; deckId = $r.deckId; index = 0; step = 0; clicks = 2 }
    }
    'release' {
      Send @{ id = $pending.id; ok = $true; windowId = '4242'; captureId = '4343'; audio = 'pipe'; audioPipe = '\\\\.\\pipe\\fake' }
      Send @{ id = $r.id; ok = $true }
    }
    'bad' { Send @{ id = $r.id; ok = $false; code = 'open'; message = 'It would not open.' } }
    default { Send @{ id = $r.id; ok = $true } }
  }
}
"#;

    struct Rig {
        engine: Arc<PowerPointEngine>,
        events: Receiver<EngineEvent>,
        audio: Receiver<AudioReport>,
        log: PathBuf,
    }

    fn rig(name: &str) -> Rig {
        let dir = std::env::temp_dir().join(format!(
            "bridgecast-ppt-engine-{name}-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("fake.ps1");
        std::fs::write(&script, FAKE).unwrap();
        let log = dir.join("log.txt");
        let _ = std::fs::remove_file(&log);
        std::fs::write(&log, "").unwrap();
        let (atx, audio) = channel();
        let atx = Mutex::new(atx);
        let engine = PowerPointEngine::new(EngineOptions {
            exe: PathBuf::from(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"),
            args: vec![
                "-NoProfile".into(),
                "-NonInteractive".into(),
                "-File".into(),
                script.to_string_lossy().into_owned(),
            ],
            layout: Box::new(|_| Layout {
                dpi: 96.0,
                show: (-6000, 0),
                mirror: (-4000, 0),
            }),
            on_start_failure: Box::new(|_| {}),
            on_audio: Box::new(move |a| {
                let _ = atx.lock().unwrap().send(a);
            }),
            on_session_end: Box::new(|_| {}),
        });
        let (etx, events) = channel();
        let etx = Mutex::new(etx);
        engine.subscribe(Box::new(move |e| {
            let _ = etx.lock().unwrap().send(e);
        }));
        Rig {
            engine,
            events,
            audio,
            log,
        }
    }

    fn sent(log: &PathBuf) -> Vec<Value> {
        std::fs::read_to_string(log)
            .unwrap_or_default()
            .lines()
            .filter_map(|l| serde_json::from_str(l.trim_start_matches('\u{feff}')).ok())
            .collect()
    }

    const HD: Size = Size {
        width: 1920,
        height: 1080,
    };

    #[test]
    fn opens_a_deck_reports_the_route_and_position_and_applies_the_remembered_level() {
        let r = rig("open");
        // Remembered before any helper exists; applied once a session opens.
        r.engine
            .set_sound(Some(SessionSound {
                volume: 0.4,
                muted: true,
            }))
            .unwrap();
        let s = r.engine.open("d1", r"C:\x\a.pptx", HD).unwrap();
        assert_eq!(s.window_id(), "4242");
        assert_eq!(s.capture_id(), Some(Some("4343".to_string())));
        let audio = r.audio.try_iter().last().unwrap();
        assert_eq!(
            (audio.mode.as_str(), audio.pipe.as_deref()),
            ("pipe", Some(r"\\.\pipe\fake"))
        );
        match r.events.recv_timeout(Duration::from_secs(10)).unwrap() {
            EngineEvent::Position(p) => {
                assert_eq!((p.deck_id.as_str(), p.index, p.clicks), ("d1", 0, 2))
            }
            other => panic!("{other:?}"),
        }
        s.next().unwrap();
        s.goto(3).unwrap();
        s.close().unwrap();
        let cmds = sent(&r.log);
        let open = cmds.iter().find(|c| c["cmd"] == "open").unwrap();
        assert_eq!(
            (open["x"].as_i64(), open["mirrorX"].as_i64()),
            (Some(-6000), Some(-4000))
        );
        assert_eq!(open["behind"], json!(true));
        let vol = cmds.iter().find(|c| c["cmd"] == "setVolume").unwrap();
        assert_eq!(
            (vol["volume"].as_f64(), vol["muted"].as_bool()),
            (Some(0.4), Some(true))
        );
        assert!(
            cmds.iter()
                .any(|c| c["cmd"] == "goto" && c["index"] == 3 && c["deckId"] == "d1")
        );
        r.engine.set_sound(None).unwrap();
        r.engine.shutdown().unwrap();
        assert!(sent(&r.log).iter().any(|c| c["cmd"] == "restoreVolume"));
        assert_eq!(r.audio.try_iter().last().unwrap().mode, "none");
    }

    #[test]
    fn the_heartbeat_ping_is_answered_while_an_open_is_still_running() {
        let r = rig("ping");
        r.engine.open("warm", "f", HD).unwrap();
        let engine = Arc::clone(&r.engine);
        // The helper holds this open until it is told to release it.
        let opening = thread::spawn(move || engine.open("slow", "f", HD).map(|_| ()));
        thread::sleep(Duration::from_millis(500));
        let t = Instant::now();
        r.engine.ping().unwrap();
        assert!(
            t.elapsed() < Duration::from_millis(1000),
            "ping waited for the open"
        );
        assert!(!opening.is_finished());
        let live = r.engine.inner.live_now().unwrap();
        live.request("release", json!({}), Duration::from_secs(5))
            .unwrap();
        opening.join().unwrap().unwrap();
        r.engine.shutdown().unwrap();
    }

    #[test]
    fn decks_that_open_at_once_share_one_helper_and_all_answer() {
        let r = rig("at-once");
        let decks = ["d1", "d2", "d3", "d4"];
        let together = std::sync::Barrier::new(decks.len());
        let sessions: Vec<_> = thread::scope(|s| {
            let opening: Vec<_> = decks
                .iter()
                .map(|d| {
                    let (engine, together) = (&r.engine, &together);
                    s.spawn(move || {
                        together.wait();
                        engine.open(d, "f", HD).unwrap()
                    })
                })
                .collect();
            opening.into_iter().map(|o| o.join().unwrap()).collect()
        });
        let started = std::fs::read_dir(r.log.parent().unwrap())
            .unwrap()
            .filter(|f| {
                let f = f.as_ref().unwrap().file_name();
                f.to_string_lossy().starts_with("started-")
            })
            .count();
        assert_eq!(started, 1, "helper processes");
        for s in &sessions {
            s.next().unwrap();
        }
        r.engine.shutdown().unwrap();
    }

    #[test]
    fn a_refused_command_comes_back_as_its_message() {
        let r = rig("refuse");
        // As the app does, open first: the 5 s below must not include starting PowerShell.
        r.engine.open("warm", "f", HD).unwrap();
        let live = r.engine.inner.live_now().unwrap();
        let err = live
            .request("bad", json!({}), Duration::from_secs(5))
            .unwrap_err();
        assert_eq!(err, "It would not open.");
        r.engine.shutdown().unwrap();
    }

    #[test]
    fn shutdown_ends_the_helper_without_an_exited_event() {
        let r = rig("shutdown");
        r.engine.open("d1", "f", HD).unwrap();
        assert!(r.engine.running());
        r.engine.shutdown().unwrap();
        assert!(!r.engine.running());
        thread::sleep(Duration::from_millis(300));
        assert!(
            r.events
                .try_iter()
                .all(|e| !matches!(e, EngineEvent::Exited)),
            "an ordered stop is not a crash"
        );
        // A later open starts the helper again.
        r.engine.open("d2", "f", HD).unwrap();
        r.engine.shutdown().unwrap();
    }

    #[test]
    fn a_missing_helper_gives_the_start_failure_message() {
        let failed = Arc::new(Mutex::new(None));
        let f2 = Arc::clone(&failed);
        let engine = PowerPointEngine::new(EngineOptions {
            exe: PathBuf::from(r"C:\no\such\ppt-bridge.exe"),
            args: Vec::new(),
            layout: Box::new(|_| Layout {
                dpi: 96.0,
                show: (0, 0),
                mirror: (0, 0),
            }),
            on_start_failure: Box::new(move |m| *f2.lock().unwrap() = Some(m.to_string())),
            on_audio: Box::new(|_| {}),
            on_session_end: Box::new(|_| {}),
        });
        let err = engine.open("d1", "f", HD).err().unwrap();
        assert_eq!(err, HELPER_START_FAILED);
        assert_eq!(failed.lock().unwrap().as_deref(), Some(HELPER_START_FAILED));
        assert_eq!(engine.helper_error().as_deref(), Some(HELPER_START_FAILED));
    }
}
