//! What a web deck's page runs in: the contract `WebHost` drives (port of `WebPageEngine` in
//! `src/main/web/web-engine.ts`), the in-memory engine tests use, and the shared event types.
//!
//! The real engines are `bridge.rs` (one `web-bridge.exe` hosting a WebView2 window per deck) and
//! `supervisor.rs` (keeps that helper alive). Every call is blocking; the host runs the slow ones
//! (`open`) on their own thread and never holds a lock across a call.

use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;

pub const HELPER_STOPPED: &str = "The web page helper stopped.";
/// The fake helper reports its events this long after a request.
const FAKE_EVENT_MS: u64 = 20;
/// The fake helper comes back this long after it was killed.
const FAKE_RESTART_MS: u64 = 0;

/// Everything `open` needs: the address, the canvas, the page zoom, the sign-in profile and where
/// the helper parks the window (outside every display).
#[derive(Clone, Debug, PartialEq)]
pub struct OpenOptions {
    pub url: String,
    pub width: i64,
    pub height: i64,
    pub zoom: f64,
    /// `default`, or a deck id (its own sign-in profile).
    pub profile: String,
    /// The deck is on the output (a page on air may not open a window).
    pub live: bool,
    pub x: i64,
    pub y: i64,
    /// Deck level times master, at most 1: the page's own sound plays at it.
    pub level: f64,
}

/// What a helper window is called by the outside: its handle (decimal, like ppt-bridge's) and the
/// named pipe that carries the page's sound.
#[derive(Clone, Debug, PartialEq)]
pub struct Opened {
    pub window_id: String,
    pub audio_pipe: Option<String>,
}

/// Everything `open_login` needs: profile folder name, display name, initial URL and operator
/// display rectangle.
#[derive(Clone, Debug, PartialEq)]
pub struct LoginOptions {
    pub profile: String,
    pub name: String,
    pub url: String,
    /// The host where the login is finished; `None` leaves the window to the operator.
    pub finished_host: Option<String>,
    pub x: i64,
    pub y: i64,
    pub width: i64,
    pub height: i64,
}

/// Navigation state of a page (`web:navState`, the shape of `WebNavState` in `shared/web.ts`).
#[derive(Clone, Debug, PartialEq)]
pub struct NavState {
    pub deck_id: String,
    pub url: String,
    pub title: String,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    pub loading: bool,
    pub zoom: f64,
    pub cursor: String,
}

impl NavState {
    pub fn to_value(&self) -> Value {
        json!({
            "deckId": self.deck_id,
            "url": self.url,
            "title": self.title,
            "canGoBack": self.can_go_back,
            "canGoForward": self.can_go_forward,
            "loading": self.loading,
            "zoom": self.zoom,
            "cursor": self.cursor
        })
    }
}

/// What an engine reports about its pages.
#[derive(Clone, Debug, PartialEq)]
pub enum PageEvent {
    Nav(NavState),
    /// `loading` (a new main-frame document started), `ready` or `error`.
    Status {
        deck_id: String,
        status: &'static str,
        message: Option<String>,
    },
    /// The page stopped (renderer crash).
    Crashed(String),
    /// The helper will not be restarted any more: every page stopped, with this text.
    GaveUp(&'static str),
    /// The page did not answer for a while.
    Hung(String),
    /// The helper is gone: every page stopped.
    Exited,
    /// A new helper opened the page again: its window and pipe are new.
    Reopened(String),
    /// A window of the helper (the login window, a pop-up) gained or lost OS focus: the background
    /// clicker pauses while the operator types there.
    LoginFocus(bool),
    /// The operator closed the login window of this profile, or the app did.
    LoginClosed(String),
    /// The login of this profile arrived on the finished host; its window is hidden.
    LoginFinished(String),
    /// The account name the page of this profile gave after its login.
    LoginName(String, String),
}

pub type EventSink = Arc<dyn Fn(PageEvent) + Send + Sync>;

pub trait PageEngine: Send + Sync {
    /// Events from now on go to `sink` (set once by the host).
    fn subscribe(&self, sink: EventSink);
    /// The helper runs (started and not exited).
    fn running(&self) -> bool;
    fn open(&self, deck_id: &str, o: &OpenOptions) -> Result<Opened, String>;
    fn navigate(&self, deck_id: &str, url: &str) -> Result<(), String>;
    fn reload(&self, deck_id: &str) -> Result<(), String>;
    fn back(&self, deck_id: &str) -> Result<(), String>;
    fn forward(&self, deck_id: &str) -> Result<(), String>;
    /// Ends a load in progress. Never fails: it only ends a load.
    fn stop(&self, deck_id: &str);
    fn set_zoom(&self, deck_id: &str, zoom: f64) -> Result<(), String>;
    fn resize(&self, deck_id: &str, width: i64, height: i64) -> Result<(), String>;
    /// Fire and forget: input never delays the operator.
    fn input(&self, deck_id: &str, ev: &Value);
    /// Base64 PNG of the page itself (no cursor, no frame); `None` when there is no frame yet.
    fn snapshot(&self, deck_id: &str) -> Result<Option<String>, String>;
    /// Mutes the page's own playback on this PC (its sound reaches the outputs through the pipe).
    fn set_muted(&self, deck_id: &str, muted: bool) -> Result<(), String>;
    /// The level (0 to 1) the page's own playback has on this PC.
    fn set_level(&self, deck_id: &str, level: f64) -> Result<(), String>;
    /// The deck went on or off the output (a page on air may not open a window).
    fn set_live(&self, deck_id: &str, live: bool);
    fn sign_out(&self, profile: &str) -> Result<(), String>;
    fn open_login(&self, o: &LoginOptions) -> Result<String, String>;
    /// Closes the login window of this profile, if it is the one open. Fire and forget.
    fn close_login(&self, _profile: &str) {}
    fn close(&self, deck_id: &str) -> Result<(), String>;
    /// Never returns while the helper hangs (the supervisor's heartbeat).
    fn ping(&self) -> Result<(), String>;
    fn shutdown(&self);
    /// The window handle of an open page (the capture asks for it again after a restart).
    fn window_id(&self, deck_id: &str) -> Option<String>;
    fn audio_pipe(&self, deck_id: &str) -> Option<String>;
    /// A real page runs in a helper window the outputs capture (false: nothing to capture).
    fn real(&self) -> bool {
        false
    }
    /// Test hook: the helper dies and comes back (the in-memory engine does it itself).
    fn kill(&self) {}
    /// `{ ready, kills, ... }` for the tests.
    fn info(&self) -> Value {
        json!({ "ready": self.running() })
    }
}

/// The in-memory page helper: opens pages instantly, never renders anything. A test kills it.
pub struct FakeEngine {
    alive: Mutex<bool>,
    /// Bumped by every kill and by shutdown: events of an older helper are dropped.
    epoch: AtomicU64,
    kills: AtomicU64,
    pages: Mutex<HashMap<String, String>>,
    /// Every input event a page was sent (tests read them).
    inputs: Mutex<Vec<(String, Value)>>,
    /// The last size each page was told.
    #[cfg(test)]
    pub sizes: Mutex<HashMap<String, (i64, i64)>>,
    /// Profiles signed out (tests read them).
    #[cfg(test)]
    pub signed_out: Mutex<Vec<String>>,
    /// Scripted failure returned by `sign_out`.
    #[cfg(test)]
    pub sign_out_error: Mutex<Option<String>>,
    /// Login windows opened (tests read them).
    pub logins: Mutex<Vec<LoginOptions>>,
    /// Scripted page snapshot (base64 PNG).
    #[cfg(test)]
    pub png: Mutex<Option<String>>,
    sink: Mutex<Option<EventSink>>,
    me: Weak<FakeEngine>,
}

impl FakeEngine {
    pub fn new() -> Arc<Self> {
        Arc::new_cyclic(|me| Self {
            alive: Mutex::new(true),
            epoch: AtomicU64::new(0),
            kills: AtomicU64::new(0),
            pages: Mutex::new(HashMap::new()),
            inputs: Mutex::new(Vec::new()),
            #[cfg(test)]
            sizes: Mutex::new(HashMap::new()),
            #[cfg(test)]
            signed_out: Mutex::new(Vec::new()),
            #[cfg(test)]
            sign_out_error: Mutex::new(None),
            logins: Mutex::new(Vec::new()),
            #[cfg(test)]
            png: Mutex::new(None),
            sink: Mutex::new(None),
            me: me.clone(),
        })
    }

    #[cfg(test)]
    pub fn inputs(&self) -> Vec<(String, Value)> {
        self.inputs.lock().map(|i| i.clone()).unwrap_or_default()
    }

    /// Like a browser: the title is known before the load ends.
    fn nav_of(&self, deck_id: &str) {
        let url = self
            .pages
            .lock()
            .ok()
            .and_then(|p| p.get(deck_id).cloned())
            .unwrap_or_default();
        self.emit(PageEvent::Nav(NavState {
            deck_id: deck_id.to_string(),
            url,
            title: "Bridge Page".into(),
            can_go_back: false,
            can_go_forward: false,
            loading: true,
            zoom: 1.0,
            cursor: "default".into(),
        }));
    }

    #[cfg(test)]
    pub fn emit_login_focus(&self, focused: bool) {
        self.emit(PageEvent::LoginFocus(focused));
    }

    #[cfg(test)]
    pub fn emit_login_closed(&self, profile: &str) {
        self.emit(PageEvent::LoginClosed(profile.to_string()));
    }

    fn emit(&self, ev: PageEvent) {
        let sink = self.sink.lock().ok().and_then(|s| s.clone());
        if let Some(s) = sink {
            s(ev);
        }
    }

    fn guard(&self) -> Result<(), String> {
        if self.alive.lock().is_ok_and(|a| *a) {
            Ok(())
        } else {
            Err(HELPER_STOPPED.to_string())
        }
    }

    /// `loading`, then `ready`, a moment after the request.
    fn load_soon(&self, deck_id: &str) {
        let epoch = self.epoch.load(Ordering::SeqCst);
        let Some(me) = self.me.upgrade() else { return };
        let deck = deck_id.to_string();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(FAKE_EVENT_MS));
            if me.epoch.load(Ordering::SeqCst) != epoch {
                return;
            }
            me.status(&deck, "loading");
            me.nav_of(&deck);
            me.status(&deck, "ready");
        });
    }

    fn status(&self, deck_id: &str, status: &'static str) {
        self.emit(PageEvent::Status {
            deck_id: deck_id.to_string(),
            status,
            message: None,
        });
    }

    fn remember(&self, deck_id: &str, url: &str) {
        if let Ok(mut p) = self.pages.lock() {
            p.insert(deck_id.to_string(), url.to_string());
        }
    }
}

impl PageEngine for FakeEngine {
    fn subscribe(&self, sink: EventSink) {
        if let Ok(mut s) = self.sink.lock() {
            *s = Some(sink);
        }
    }

    fn running(&self) -> bool {
        self.alive.lock().is_ok_and(|a| *a)
    }

    fn open(&self, deck_id: &str, o: &OpenOptions) -> Result<Opened, String> {
        self.guard()?;
        self.remember(deck_id, &o.url);
        self.load_soon(deck_id);
        Ok(Opened {
            window_id: String::new(),
            audio_pipe: None,
        })
    }

    fn navigate(&self, deck_id: &str, url: &str) -> Result<(), String> {
        self.guard()?;
        self.remember(deck_id, url);
        self.load_soon(deck_id);
        Ok(())
    }

    fn reload(&self, deck_id: &str) -> Result<(), String> {
        self.guard()?;
        self.load_soon(deck_id);
        Ok(())
    }

    /// The in-memory page has no history.
    fn back(&self, _deck_id: &str) -> Result<(), String> {
        self.guard()
    }

    fn forward(&self, _deck_id: &str) -> Result<(), String> {
        self.guard()
    }

    fn stop(&self, _deck_id: &str) {}

    fn set_zoom(&self, _deck_id: &str, _zoom: f64) -> Result<(), String> {
        self.guard()
    }

    fn resize(&self, deck_id: &str, width: i64, height: i64) -> Result<(), String> {
        self.guard()?;
        #[cfg(test)]
        if let Ok(mut s) = self.sizes.lock() {
            s.insert(deck_id.to_string(), (width, height));
        }
        #[cfg(not(test))]
        let _ = (deck_id, width, height);
        Ok(())
    }

    fn input(&self, deck_id: &str, ev: &Value) {
        if let Ok(mut i) = self.inputs.lock() {
            i.push((deck_id.to_string(), ev.clone()));
        }
    }

    fn snapshot(&self, _deck_id: &str) -> Result<Option<String>, String> {
        #[cfg(test)]
        return Ok(self.png.lock().ok().and_then(|p| p.clone()));
        // The test build can say what the page shows.
        #[cfg(all(not(test), feature = "e2e"))]
        return Ok(std::env::var_os("BRIDGECAST_E2E_WEB_SNAPSHOT")
            .and_then(|path| std::fs::read(path).ok())
            .map(|png| {
                use base64::Engine as _;
                base64::engine::general_purpose::STANDARD.encode(png)
            }));
        #[cfg(not(any(test, feature = "e2e")))]
        Ok(None)
    }

    fn set_muted(&self, _deck_id: &str, _muted: bool) -> Result<(), String> {
        Ok(())
    }

    fn set_level(&self, _deck_id: &str, _level: f64) -> Result<(), String> {
        Ok(())
    }

    fn set_live(&self, _deck_id: &str, _live: bool) {}

    fn sign_out(&self, profile: &str) -> Result<(), String> {
        #[cfg(test)]
        {
            if let Some(err) = self.sign_out_error.lock().ok().and_then(|e| e.clone()) {
                return Err(err);
            }
            if let Ok(mut s) = self.signed_out.lock() {
                s.push(profile.to_string());
            }
        }
        #[cfg(not(test))]
        let _ = profile;
        Ok(())
    }

    fn open_login(&self, o: &LoginOptions) -> Result<String, String> {
        self.guard()?;
        if let Ok(mut l) = self.logins.lock() {
            l.push(o.clone());
        }
        Ok("login-fake".into())
    }

    fn close(&self, deck_id: &str) -> Result<(), String> {
        if let Ok(mut p) = self.pages.lock() {
            p.remove(deck_id);
        }
        Ok(())
    }

    fn ping(&self) -> Result<(), String> {
        self.guard()
    }

    fn shutdown(&self) {
        self.epoch.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut p) = self.pages.lock() {
            p.clear();
        }
    }

    fn window_id(&self, _deck_id: &str) -> Option<String> {
        None
    }

    fn audio_pipe(&self, _deck_id: &str) -> Option<String> {
        None
    }

    /// The helper process died: every page stops, a new helper starts in the background and
    /// reopens every page at its last address.
    fn kill(&self) {
        if let Ok(mut a) = self.alive.lock() {
            *a = false;
        }
        self.epoch.fetch_add(1, Ordering::SeqCst);
        self.kills.fetch_add(1, Ordering::SeqCst);
        self.emit(PageEvent::Exited);
        let Some(me) = self.me.upgrade() else { return };
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(FAKE_RESTART_MS));
            if let Ok(mut a) = me.alive.lock() {
                *a = true;
            }
            let reopen: Vec<String> = me
                .pages
                .lock()
                .map(|p| p.keys().cloned().collect())
                .unwrap_or_default();
            for id in reopen {
                // The helper reports the new document at once, the load a moment later.
                me.status(&id, "loading");
                me.load_soon(&id);
            }
        });
    }

    fn info(&self) -> Value {
        let inputs: Vec<Value> = self
            .inputs
            .lock()
            .map(|i| {
                i.iter()
                    .map(|(deck_id, ev)| json!({ "deckId": deck_id, "ev": ev }))
                    .collect()
            })
            .unwrap_or_default();
        json!({
            "ready": self.running(),
            "kills": self.kills.load(Ordering::SeqCst),
            "inputs": inputs
        })
    }
}
