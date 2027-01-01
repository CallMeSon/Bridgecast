//! The real page engine: the unchanged `native/web-bridge` helper (one WebView2 window per web
//! deck, parked outside every display) over its JSON-line protocol (port of
//! `src/main/web/web-engine.ts`, protocol in `native/web-bridge/README.md`). The helper starts on
//! the first `open`. Requests run concurrently, so a slow `open` never holds back the heartbeat.
//!
//! A helper that will not end after stdin closed is killed alone; no browser process is killed by
//! the app (the helper owns its environment).

use super::engine::{
    EventSink, HELPER_STOPPED, LoginOptions, NavState, OpenOptions, Opened, PageEngine, PageEvent,
};
use crate::helper::{self, HelperOwner, HelperTexts};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub const HELPER_START_FAILED: &str =
    "The web page helper could not start. Reinstall Bridgecast. Showing the last snapshot.";
static TEXTS: HelperTexts = HelperTexts {
    name: "web-bridge",
    not_found: "web helper not found",
    start_failed: HELPER_START_FAILED,
    stopped: HELPER_STOPPED,
    refused: "The web page helper refused the command.",
};

const OPEN_TIMEOUT: Duration = Duration::from_secs(60);
const MOVE_TIMEOUT: Duration = Duration::from_secs(5);
const PING_TIMEOUT: Duration = Duration::from_secs(3);
/// A page snapshot is a PNG of the whole canvas; it can take a moment.
const SNAPSHOT_TIMEOUT: Duration = Duration::from_secs(15);

pub struct BridgeOptions {
    pub exe: PathBuf,
    /// Helper arguments (`--user-data <folder>` in the app; a test helper is a script).
    pub args: Vec<String>,
    /// Called when the helper cannot start.
    pub on_start_failure: Box<dyn Fn(&str) + Send + Sync>,
}

pub fn find_exe() -> Option<PathBuf> {
    crate::ppt::find_helper_exe("web-bridge", "web-bridge.exe")
}

type Live = helper::Live<()>;

struct Inner {
    helper: Arc<HelperOwner<()>>,
    sink: Mutex<Option<EventSink>>,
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
                helper: HelperOwner::new(&TEXTS, opts.exe, opts.args, opts.on_start_failure),
                sink: Mutex::new(None),
                zooms: Mutex::new(HashMap::new()),
                opened: Mutex::new(HashMap::new()),
            }),
        })
    }

    /// The start failure the operator sees, until a later open works.
    pub fn helper_error(&self) -> Option<String> {
        self.inner.helper.error()
    }

    fn live(&self) -> Result<Arc<Live>, String> {
        self.inner
            .helper
            .live()
            .ok_or_else(|| HELPER_STOPPED.to_string())
    }

    /// Not waited for: a stuck page must not hold the operator's click, key or Stop.
    fn post(&self, cmd: &str, deck_id: &str, mut args: Value) {
        args["deckId"] = json!(deck_id);
        if let Ok(live) = self.live() {
            live.post(cmd, args);
        }
    }

    fn call(&self, cmd: &str, deck_id: &str, mut args: Value) -> Result<(), String> {
        args["deckId"] = json!(deck_id);
        self.live()?.request(cmd, args, MOVE_TIMEOUT).map(|_| ())
    }
}

impl Inner {
    fn emit(&self, ev: PageEvent) {
        let sink = self.sink.lock().ok().and_then(|s| s.clone());
        if let Some(s) = sink {
            s(ev);
        }
    }

    fn start(self: &Arc<Self>) -> Result<Arc<Live>, String> {
        let (on_event, on_gone) = (Arc::downgrade(self), Arc::downgrade(self));
        self.helper.start(
            move |_, ev| {
                if let Some(me) = on_event.upgrade() {
                    me.on_bridge_event(ev);
                }
            },
            move |_, crashed| {
                if let Some(me) = on_gone.upgrade() {
                    me.forget_pages();
                    if crashed {
                        me.emit(PageEvent::Exited);
                    }
                }
            },
        )
    }

    fn forget_pages(&self) {
        if let Ok(mut z) = self.zooms.lock() {
            z.clear();
        }
        if let Ok(mut o) = self.opened.lock() {
            o.clear();
        }
    }

    fn on_bridge_event(&self, ev: &Value) {
        let deck = ev
            .get("deckId")
            .and_then(Value::as_str)
            .map(ToString::to_string);
        match ev.get("event").and_then(Value::as_str) {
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
            Some("loginFocus") => {
                if let Some(focused) = ev.get("focused").and_then(Value::as_bool) {
                    self.emit(PageEvent::LoginFocus(focused));
                }
            }
            Some("loginFinished") => {
                if let Some(profile) = ev.get("profile").and_then(Value::as_str) {
                    self.emit(PageEvent::LoginFinished(profile.to_string()));
                }
            }
            Some("loginName") => {
                let text = |k: &str| ev.get(k).and_then(Value::as_str).map(ToString::to_string);
                if let (Some(profile), Some(name)) = (text("profile"), text("name")) {
                    self.emit(PageEvent::LoginName(profile, name));
                }
            }
            Some("loginClosed") => {
                if let Some(profile) = ev.get("profile").and_then(Value::as_str) {
                    self.emit(PageEvent::LoginClosed(profile.to_string()));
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
        self.inner.helper.live().is_some()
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
        self.inner.helper.clear_error();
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
        self.inner
            .start()?
            .request("signOut", json!({ "profile": profile }), OPEN_TIMEOUT)
            .map(|_| ())
    }

    fn open_login(&self, o: &LoginOptions) -> Result<String, String> {
        let live = self.inner.start()?;
        let reply = live.request(
            "openLogin",
            json!({
                "profile": o.profile,
                "name": o.name,
                "url": o.url,
                "finishedHost": o.finished_host,
                "x": o.x,
                "y": o.y,
                "width": o.width,
                "height": o.height
            }),
            OPEN_TIMEOUT,
        )?;
        self.inner.helper.clear_error();
        Ok(reply
            .get("windowId")
            .and_then(|w| {
                w.as_str()
                    .map(ToString::to_string)
                    .or_else(|| w.as_i64().map(|n| n.to_string()))
            })
            .unwrap_or_default())
    }

    fn close_login(&self, profile: &str) {
        if let Ok(live) = self.live() {
            live.post("closeLogin", json!({ "profile": profile }));
        }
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
        let Some(live) = self.inner.helper.live() else {
            return Ok(());
        };
        live.request("ping", json!({}), PING_TIMEOUT).map(|_| ())
    }

    /// Ends the helper: closing stdin makes it close its WebView2 windows and browser processes.
    /// After the wait only the helper process is killed.
    fn shutdown(&self) {
        let live = self.inner.helper.take();
        self.inner.forget_pages();
        if let Some(live) = live {
            live.stop();
        }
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
        if let Some(live) = self.inner.helper.live() {
            live.kill();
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
    'openLogin' {
      Send @{ id = $r.id; ok = $true; windowId = '888'; reused = $false }
      Send @{ event = 'loginFocus'; focused = $true }
      Send @{ event = 'loginFocus'; focused = $false }
      Send @{ event = 'loginFinished'; profile = $r.profile }
      Send @{ event = 'loginName'; profile = $r.profile; name = 'Test Person' }
      Send @{ event = 'loginClosed'; profile = $r.profile }
    }
    'signOut' {
      if ($r.profile -eq 'fail-me') {
        Send @{ id = $r.id; ok = $false; code = 'signout'; message = 'Could not log out of this account.' }
      } else {
        Send @{ id = $r.id; ok = $true }
      }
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

    #[test]
    fn open_login_and_sign_out_start_helper_on_demand_and_report_failures() {
        let r = rig("login-signout");
        let win = r
            .engine
            .open_login(&LoginOptions {
                profile: "work".into(),
                name: "Work".into(),
                url: "https://accounts.google.com".into(),
                finished_host: Some("myaccount.google.com".into()),
                x: 100,
                y: 80,
                width: 960,
                height: 720,
            })
            .unwrap();
        assert_eq!(win, "888");
        assert_eq!(
            r.events.recv_timeout(Duration::from_secs(5)).unwrap(),
            PageEvent::LoginFocus(true)
        );
        assert_eq!(
            r.events.recv_timeout(Duration::from_secs(5)).unwrap(),
            PageEvent::LoginFocus(false)
        );
        for expected in [
            PageEvent::LoginFinished("work".into()),
            PageEvent::LoginName("work".into(), "Test Person".into()),
            PageEvent::LoginClosed("work".into()),
        ] {
            assert_eq!(r.events.recv_timeout(Duration::from_secs(5)).unwrap(), expected);
        }
        r.engine.sign_out("work").unwrap();
        assert_eq!(
            r.engine.sign_out("fail-me").unwrap_err(),
            "Could not log out of this account."
        );
        r.engine.shutdown();
    }
}
