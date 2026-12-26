//! The real page engine: the unchanged `native/web-bridge` helper (one WebView2 window per web
//! deck, parked outside every display) over its JSON-line protocol (port of
//! `src/main/web/web-engine.ts`, protocol in `native/web-bridge/README.md`). The helper starts on
//! the first `open`. Requests run concurrently, so a slow `open` never holds back the heartbeat.
//!
//! A helper that will not end after stdin closed is killed alone; no browser process is killed by
//! the app (the helper owns its environment).

use super::engine::{EventSink, HELPER_STOPPED, NavState, OpenOptions, Opened, PageEngine, PageEvent};
use crate::ppt::{HelperCallbacks, JsonLineHelper};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::Duration;

pub const HELPER_START_FAILED: &str =
    "The web page helper could not start. Reinstall Bridgecast. Showing the last snapshot.";

const OPEN_TIMEOUT: Duration = Duration::from_secs(60);
const MOVE_TIMEOUT: Duration = Duration::from_secs(5);
const PING_TIMEOUT: Duration = Duration::from_secs(3);
/// A page snapshot is a PNG of the whole canvas; it can take a moment.
const SNAPSHOT_TIMEOUT: Duration = Duration::from_secs(15);
const SHUTDOWN_WAIT: Duration = Duration::from_secs(5);

pub struct BridgeOptions {
    pub exe: PathBuf,
    /// Helper arguments (`--user-data <folder>` in the app; a test helper is a script).
    pub args: Vec<String>,
    /// Called when the helper cannot start.
    pub on_start_failure: Box<dyn Fn(&str) + Send + Sync>,
}

/// Where `web-bridge.exe` is: the build output of the repository (the Tauri app ships no helpers
/// yet, like `ppt-bridge.exe` and `key-bridge.exe`).
pub fn find_exe() -> Option<PathBuf> {
    crate::ppt::find_helper_exe("web-bridge", "web-bridge.exe")
}

struct Live {
    helper: OnceLock<JsonLineHelper>,
    stopping: AtomicBool,
    exited: AtomicBool,
    /// The helper wrote something: a later exit is not a failed start.
    heard: AtomicBool,
}

impl Live {
    fn request(&self, cmd: &str, body: Value, timeout: Duration) -> Result<Value, String> {
        if self.exited.load(Ordering::SeqCst) {
            return Err(HELPER_STOPPED.into());
        }
        let helper = self.helper.get().ok_or("The web page helper is not running.")?;
        let reply = helper.request(cmd, body, timeout)?;
        self.heard.store(true, Ordering::SeqCst);
        if reply.get("ok").and_then(Value::as_bool) == Some(true) {
            return Ok(reply);
        }
        Err(reply
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("The web page helper refused the command.")
            .to_string())
    }
}

struct Inner {
    opts: BridgeOptions,
    sink: Mutex<Option<EventSink>>,
    live: Mutex<Option<Arc<Live>>>,
    /// Held from the check for a running helper until the new one is in `live`.
    starting: Mutex<()>,
    start_error: Mutex<Option<String>>,
    /// Zoom per open deck, so a `nav` event carries the zoom the page is drawn at.
    zooms: Mutex<HashMap<String, f64>>,
    opened: Mutex<HashMap<String, Opened>>,
}

pub struct BridgeEngine {
    inner: Arc<Inner>,
}

impl BridgeEngine {
    pub fn new(opts: BridgeOptions) -> Arc<Self> {
        Arc::new(Self {
            inner: Arc::new(Inner {
                opts,
                sink: Mutex::new(None),
                live: Mutex::new(None),
                starting: Mutex::new(()),
                start_error: Mutex::new(None),
                zooms: Mutex::new(HashMap::new()),
                opened: Mutex::new(HashMap::new()),
            }),
        })
    }

    /// The start failure the operator sees, until a later open works.
    pub fn helper_error(&self) -> Option<String> {
        self.inner.start_error.lock().ok().and_then(|e| e.clone())
    }

    fn live(&self) -> Result<Arc<Live>, String> {
        self.inner
            .live_now()
            .ok_or_else(|| HELPER_STOPPED.to_string())
    }

    /// Not waited for: a stuck page must not hold the operator's click, key or Stop.
    fn post(&self, cmd: &str, deck_id: &str, mut args: Value) {
        args["deckId"] = json!(deck_id);
        if let Ok(live) = self.live()
            && let Some(helper) = live.helper.get()
        {
            let _ = helper.post(cmd, args);
        }
    }

    fn call(&self, cmd: &str, deck_id: &str, mut args: Value) -> Result<(), String> {
        args["deckId"] = json!(deck_id);
        self.live()?.request(cmd, args, MOVE_TIMEOUT).map(|_| ())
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

    fn emit(&self, ev: PageEvent) {
        let sink = self.sink.lock().ok().and_then(|s| s.clone());
        if let Some(s) = sink {
            s(ev);
        }
    }

    fn fail_start(&self, reason: &str) -> String {
        eprintln!("[web-bridge] start failed: {reason}");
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
            return Err(format!("web helper not found at {}", exe.display()));
        }
        let live = Arc::new(Live {
            helper: OnceLock::new(),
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
        if let Ok(mut l) = self.live.lock()
            && l.as_ref().is_some_and(|c| Arc::ptr_eq(c, live))
        {
            *l = None;
        }
        if let Ok(mut z) = self.zooms.lock() {
            z.clear();
        }
        if let Ok(mut o) = self.opened.lock() {
            o.clear();
        }
        if start_failure {
            self.fail_start("the helper ended before it answered");
            return;
        }
        if !live.stopping.load(Ordering::SeqCst) {
            eprintln!("[web-bridge] helper exited");
            self.emit(PageEvent::Exited);
        }
    }

    fn on_bridge_event(&self, live: &Arc<Live>, ev: &Value) {
        let deck = ev
            .get("deckId")
            .and_then(Value::as_str)
            .map(ToString::to_string);
        match ev.get("event").and_then(Value::as_str) {
            Some("exited") => self.gone(live, false),
            Some("nav") => {
                if let Some(s) = self.nav_state(ev) {
                    self.emit(PageEvent::Nav(s));
                }
            }
            Some("status") => {
                let (Some(deck_id), Some(status)) =
                    (deck, ev.get("status").and_then(Value::as_str))
                else {
                    return;
                };
                let status = match status {
                    "loading" => "loading",
                    "ready" => "ready",
                    "error" => "error",
                    _ => return,
                };
                self.emit(PageEvent::Status {
                    deck_id,
                    status,
                    message: ev
                        .get("message")
                        .and_then(Value::as_str)
                        .filter(|m| !m.is_empty())
                        .map(ToString::to_string),
                });
            }
            Some("crashed") => {
                if let Some(d) = deck {
                    self.emit(PageEvent::Crashed(d));
                }
            }
            Some("hung") => {
                if let Some(d) = deck {
                    self.emit(PageEvent::Hung(d));
                }
            }
            _ => {}
        }
    }

    fn nav_state(&self, e: &Value) -> Option<NavState> {
        let text = |k: &str| e.get(k).and_then(Value::as_str).map(ToString::to_string);
        let flag = |k: &str| e.get(k).and_then(Value::as_bool);
        let deck_id = text("deckId")?;
        let zoom = self
            .zooms
            .lock()
            .ok()
            .and_then(|z| z.get(&deck_id).copied())
            .unwrap_or(1.0);
        Some(NavState {
            url: text("url")?,
            title: text("title")?,
            can_go_back: flag("canGoBack")?,
            can_go_forward: flag("canGoForward")?,
            loading: flag("loading")?,
            zoom,
            cursor: text("cursor")?,
            deck_id,
        })
    }
}

impl PageEngine for BridgeEngine {
    fn subscribe(&self, sink: EventSink) {
        if let Ok(mut s) = self.inner.sink.lock() {
            *s = Some(sink);
        }
    }

    fn running(&self) -> bool {
        self.inner.live_now().is_some()
    }

    fn open(&self, deck_id: &str, o: &OpenOptions) -> Result<Opened, String> {
        let live = self.inner.start()?;
        let reply = live.request(
            "open",
            json!({
                "deckId": deck_id,
                "url": o.url,
                "width": o.width,
                "height": o.height,
                "x": o.x,
                "y": o.y,
                "profile": o.profile,
                "zoom": o.zoom,
                "live": o.live,
                // Never heard before the host has said what it may sound like (`set_muted`).
                "muted": true,
                "level": o.level
            }),
            OPEN_TIMEOUT,
        )?;
        let window_id = reply
            .get("windowId")
            .and_then(|w| {
                w.as_str()
                    .map(ToString::to_string)
                    .or_else(|| w.as_i64().map(|n| n.to_string()))
            })
            .filter(|w| !w.is_empty())
            .ok_or("The web page helper did not return a window.")?;
        let opened = Opened {
            window_id,
            audio_pipe: reply
                .get("audioPipe")
                .and_then(Value::as_str)
                .map(ToString::to_string),
        };
        if let Ok(mut e) = self.inner.start_error.lock() {
            *e = None;
        }
        if let Ok(mut z) = self.inner.zooms.lock() {
            z.insert(deck_id.to_string(), o.zoom);
        }
        if let Ok(mut m) = self.inner.opened.lock() {
            m.insert(deck_id.to_string(), opened.clone());
        }
        Ok(opened)
    }

    fn navigate(&self, deck_id: &str, url: &str) -> Result<(), String> {
        self.call("navigate", deck_id, json!({ "url": url }))
    }

    fn reload(&self, deck_id: &str) -> Result<(), String> {
        self.call("reload", deck_id, json!({}))
    }

    fn back(&self, deck_id: &str) -> Result<(), String> {
        self.call("back", deck_id, json!({}))
    }

    fn forward(&self, deck_id: &str) -> Result<(), String> {
        self.call("forward", deck_id, json!({}))
    }

    fn stop(&self, deck_id: &str) {
        self.post("stop", deck_id, json!({}));
    }

    fn set_zoom(&self, deck_id: &str, zoom: f64) -> Result<(), String> {
        self.call("setZoom", deck_id, json!({ "zoom": zoom }))?;
        if let Ok(mut z) = self.inner.zooms.lock() {
            z.insert(deck_id.to_string(), zoom);
        }
        Ok(())
    }

    fn resize(&self, deck_id: &str, width: i64, height: i64) -> Result<(), String> {
        self.call("resize", deck_id, json!({ "width": width, "height": height }))
    }

    fn input(&self, deck_id: &str, ev: &Value) {
        self.post("input", deck_id, json!({ "ev": ev }));
    }

    fn snapshot(&self, deck_id: &str) -> Result<Option<String>, String> {
        let reply = self
            .live()?
            .request("snapshot", json!({ "deckId": deck_id }), SNAPSHOT_TIMEOUT)?;
        Ok(reply
            .get("png")
            .and_then(Value::as_str)
            .filter(|p| !p.is_empty())
            .map(ToString::to_string))
    }

    fn set_muted(&self, deck_id: &str, muted: bool) -> Result<(), String> {
        self.call("setMuted", deck_id, json!({ "muted": muted }))
    }

    fn set_level(&self, deck_id: &str, level: f64) -> Result<(), String> {
        self.call("setLevel", deck_id, json!({ "level": level }))
    }

    fn set_live(&self, deck_id: &str, live: bool) {
        let _ = self.call("setLive", deck_id, json!({ "live": live }));
    }

    fn sign_out(&self, profile: &str) -> Result<(), String> {
        self.live()?
            .request("signOut", json!({ "profile": profile }), OPEN_TIMEOUT)
            .map(|_| ())
    }

    fn close(&self, deck_id: &str) -> Result<(), String> {
        if let Ok(mut z) = self.inner.zooms.lock() {
            z.remove(deck_id);
        }
        if let Ok(mut m) = self.inner.opened.lock() {
            m.remove(deck_id);
        }
        self.call("close", deck_id, json!({}))
    }

    fn ping(&self) -> Result<(), String> {
        // Nothing runs: nothing can hang.
        let Some(live) = self.inner.live_now() else {
            return Ok(());
        };
        live.request("ping", json!({}), PING_TIMEOUT).map(|_| ())
    }

    /// Ends the helper: closing stdin makes it close its WebView2 windows and browser processes.
    /// After the wait only the helper process is killed.
    fn shutdown(&self) {
        let live = self.inner.live.lock().ok().and_then(|mut l| l.take());
        if let Ok(mut z) = self.inner.zooms.lock() {
            z.clear();
        }
        if let Ok(mut o) = self.inner.opened.lock() {
            o.clear();
        }
        let Some(live) = live else { return };
        if live.exited.load(Ordering::SeqCst) {
            return;
        }
        live.stopping.store(true, Ordering::SeqCst);
        if let Some(h) = live.helper.get() {
            h.shutdown_within(SHUTDOWN_WAIT);
        }
        live.exited.store(true, Ordering::SeqCst);
    }

    fn window_id(&self, deck_id: &str) -> Option<String> {
        self.inner
            .opened
            .lock()
            .ok()
            .and_then(|m| m.get(deck_id).map(|o| o.window_id.clone()))
    }

    fn audio_pipe(&self, deck_id: &str) -> Option<String> {
        self.inner
            .opened
            .lock()
            .ok()
            .and_then(|m| m.get(deck_id).and_then(|o| o.audio_pipe.clone()))
    }

    fn real(&self) -> bool {
        true
    }

    fn kill(&self) {
        if let Some(live) = self.inner.live_now()
            && let Some(h) = live.helper.get()
        {
            h.kill_now();
        }
    }

    fn info(&self) -> Value {
        json!({ "ready": self.running(), "helperError": self.helper_error() })
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::sync::mpsc::{Receiver, channel};

    /// A stand-in for web-bridge.exe: PowerShell answering the JSON-line protocol.
    const FAKE: &str = r#"
$log = Join-Path $PSScriptRoot 'log.txt'
$pages = @{}
New-Item -Path (Join-Path $PSScriptRoot "started-$PID") -Force | Out-Null
function Send($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $r = $line | ConvertFrom-Json
  Add-Content -Path $log -Value $line
  switch ($r.cmd) {
    'open' {
      $pages[$r.deckId] = $true
      Send @{ id = $r.id; ok = $true; windowId = '777'; browserPid = 1; audioPipe = '\\.\pipe\web-audio-fake' }
      Send @{ event = 'status'; deckId = $r.deckId; status = 'loading' }
      Send @{ event = 'nav'; deckId = $r.deckId; url = $r.url; title = 'Fake'; canGoBack = $false; canGoForward = $false; loading = $true; cursor = 'default' }
      Send @{ event = 'status'; deckId = $r.deckId; status = 'ready' }
    }
    'reload' { Send @{ id = $r.id; ok = $pages.ContainsKey($r.deckId); message = 'The web page is not open.' } }
    'snapshot' { Send @{ id = $r.id; ok = $true; png = 'AAAA' } }
    'ping' { Send @{ id = $r.id; ok = $true; busy = $false } }
    'back' { Send @{ id = $r.id; ok = $false; code = 'nav'; message = 'There is nothing to go back to.' } }
    'crash' { Send @{ id = $r.id; ok = $true }; Send @{ event = 'crashed'; deckId = $r.deckId } }
    'input' { Start-Sleep -Seconds 5; Send @{ id = $r.id; ok = $true } }
    default { Send @{ id = $r.id; ok = $true } }
  }
}
"#;

    struct Rig {
        engine: Arc<BridgeEngine>,
        events: Receiver<PageEvent>,
        log: PathBuf,
    }

    fn rig(name: &str) -> Rig {
        let dir = std::env::temp_dir().join(format!("web-bridge-test-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("fake.ps1");
        std::fs::write(&script, FAKE).unwrap();
        let log = dir.join("log.txt");
        std::fs::write(&log, "").unwrap();
        let engine = BridgeEngine::new(BridgeOptions {
            exe: PathBuf::from(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"),
            args: vec![
                "-NoProfile".into(),
                "-NonInteractive".into(),
                "-File".into(),
                script.to_string_lossy().into_owned(),
            ],
            on_start_failure: Box::new(|_| {}),
        });
        let (tx, events) = channel();
        let tx = Mutex::new(tx);
        engine.subscribe(Arc::new(move |e| {
            let _ = tx.lock().unwrap().send(e);
        }));
        Rig { engine, events, log }
    }

    fn sent(log: &PathBuf) -> Vec<Value> {
        std::fs::read_to_string(log)
            .unwrap_or_default()
            .lines()
            .filter_map(|l| serde_json::from_str(l.trim_start_matches('\u{feff}')).ok())
            .collect()
    }

    fn opts() -> OpenOptions {
        OpenOptions {
            url: "https://a.example/".into(),
            width: 1920,
            height: 1080,
            zoom: 1.25,
            profile: "default".into(),
            live: false,
            x: -6000,
            y: 0,
            level: 0.5,
        }
    }

    #[test]
    fn open_sends_the_canvas_and_the_park_place_and_reports_window_pipe_and_events() {
        let r = rig("open");
        let o = r.engine.open("d1", &opts()).unwrap();
        assert_eq!(o.window_id, "777");
        assert_eq!(o.audio_pipe.as_deref(), Some(r"\\.\pipe\web-audio-fake"));
        assert_eq!(r.engine.window_id("d1").as_deref(), Some("777"));
        let mut seen = Vec::new();
        while seen.len() < 3 {
            seen.push(r.events.recv_timeout(Duration::from_secs(10)).unwrap());
        }
        assert!(matches!(&seen[0], PageEvent::Status { status: "loading", .. }));
        match &seen[1] {
            PageEvent::Nav(n) => {
                assert_eq!((n.deck_id.as_str(), n.title.as_str(), n.zoom), ("d1", "Fake", 1.25));
            }
            other => panic!("{other:?}"),
        }
        assert!(matches!(&seen[2], PageEvent::Status { status: "ready", .. }));
        let open = sent(&r.log).into_iter().find(|c| c["cmd"] == "open").unwrap();
        assert_eq!(open["width"], 1920);
        assert_eq!(open["x"], -6000);
        assert_eq!(open["profile"], "default");
        assert_eq!(open["zoom"], 1.25);
        assert_eq!(open["live"], false);
        assert_eq!(open["muted"], true, "a page is never heard before the host says so");
        assert_eq!(open["level"], 0.5);
        r.engine.shutdown();
    }

    #[test]
    fn commands_carry_the_deck_and_a_refusal_is_the_helpers_message() {
        let r = rig("cmds");
        r.engine.open("d1", &opts()).unwrap();
        r.engine.navigate("d1", "https://b.example/").unwrap();
        r.engine.set_muted("d1", true).unwrap();
        r.engine.set_level("d1", 0.25).unwrap();
        r.engine.set_zoom("d1", 2.0).unwrap();
        r.engine.resize("d1", 1280, 720).unwrap();
        assert_eq!(r.engine.snapshot("d1").unwrap().as_deref(), Some("AAAA"));
        r.engine.ping().unwrap();
        assert_eq!(
            r.engine.back("d1").unwrap_err(),
            "There is nothing to go back to."
        );
        let cmds = sent(&r.log);
        let find = |c: &str| cmds.iter().find(|x| x["cmd"] == c).unwrap().clone();
        assert_eq!(find("navigate")["url"], "https://b.example/");
        assert_eq!(find("navigate")["deckId"], "d1");
        assert_eq!(find("setMuted")["muted"], true);
        assert_eq!(find("setLevel")["level"], 0.25);
        assert_eq!(find("setLevel")["deckId"], "d1");
        assert_eq!(find("setZoom")["zoom"], 2.0);
        assert_eq!(find("resize")["height"], 720);
        r.engine.shutdown();
    }

    #[test]
    fn a_killed_helper_is_reported_once_and_commands_then_fail() {
        let r = rig("kill");
        r.engine.open("d1", &opts()).unwrap();
        r.engine.kill();
        let mut exited = 0;
        while let Ok(e) = r.events.recv_timeout(Duration::from_secs(5)) {
            if e == PageEvent::Exited {
                exited += 1;
            }
        }
        assert_eq!(exited, 1);
        assert!(!r.engine.running());
        assert!(r.engine.reload("d1").is_err());
        assert_eq!(r.engine.window_id("d1"), None, "the windows went with the helper");
        // A later open starts a new helper.
        assert!(r.engine.open("d1", &opts()).is_ok());
        r.engine.shutdown();
    }

    #[test]
    fn decks_that_open_at_once_share_one_helper_and_all_answer() {
        let r = rig("at-once");
        let decks = ["d1", "d2", "d3", "d4"];
        let together = std::sync::Barrier::new(decks.len());
        std::thread::scope(|s| {
            for d in decks {
                let (engine, together) = (&r.engine, &together);
                s.spawn(move || {
                    together.wait();
                    engine.open(d, &opts()).unwrap();
                });
            }
        });
        let started = std::fs::read_dir(r.log.parent().unwrap())
            .unwrap()
            .filter(|f| {
                let f = f.as_ref().unwrap().file_name();
                f.to_string_lossy().starts_with("started-")
            })
            .count();
        assert_eq!(started, 1, "helper processes");
        for d in decks {
            r.engine.reload(d).unwrap();
        }
        r.engine.shutdown();
    }

    /// A busy page answers late and a hung helper stops reading: neither may hold the operator.
    #[test]
    fn input_waits_neither_for_an_answer_nor_for_the_helper_to_read() {
        let r = rig("input");
        r.engine.open("d1", &opts()).unwrap();
        // Enough to fill the pipe of a helper that is not reading.
        let ev = json!({ "type": "keyDown", "text": "x".repeat(16 * 1024) });
        let start = std::time::Instant::now();
        for _ in 0..32 {
            r.engine.input("d1", &ev);
        }
        let took = start.elapsed();
        assert!(took < Duration::from_secs(1), "input took {took:?}");
        r.engine.kill();
    }

    #[test]
    fn a_missing_helper_reports_the_start_failure() {
        let engine = BridgeEngine::new(BridgeOptions {
            exe: PathBuf::from(r"C:\no\such\web-bridge.exe"),
            args: vec![],
            on_start_failure: Box::new(|_| {}),
        });
        assert_eq!(engine.open("d1", &opts()).unwrap_err(), HELPER_START_FAILED);
        assert_eq!(engine.helper_error().as_deref(), Some(HELPER_START_FAILED));
    }
}
