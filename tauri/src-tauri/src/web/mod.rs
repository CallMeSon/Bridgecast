//! Web decks: the operator rules of `src/main/web/web-host.ts` (ready gate, HOLD, status, restart
//! of the page helper), over a page engine.
//!
//! The engine is `WebView2`'s `web-bridge.exe` behind a supervisor in the app (`bridge.rs`,
//! `supervisor.rs`) and the in-memory `FakeEngine` under test (`PPT_ENGINE_FAKE=1` under
//! `PPT_OUTPUT_DUMP`). Without an engine a web deck never becomes ready and never goes on air
//! (never black, never desktop).
//!
//! Locking rule: `WebHost` never calls `WebDeps` or the engine while its own lock is held, and
//! `AppState` may call `ready` (host lock only) while it holds its own lock.

pub mod accounts;
pub mod bridge;
pub mod engine;
pub mod input;
pub mod output;
pub mod prepare;
pub mod supervisor;

use engine::{HELPER_STOPPED, LoginOptions, NavState, OpenOptions, PageEngine, PageEvent};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Condvar, Mutex, Weak};
use std::time::{Duration, Instant};

pub const SIGN_OUT_LIVE: &str = "Take another deck first, then sign out.";
pub const LOG_OUT_ACCOUNT_LIVE: &str = "Take another deck first, then log out.";
pub const REMOVE_ACCOUNT_LIVE: &str = "Take another deck first, then remove the account.";
pub const CHANGE_ACCOUNT_LIVE: &str = "Take another deck first, then change the account.";
const INTERACT_NOT_LIVE: &str =
    "Interact works only while the web page is on air. Take the deck first, then turn Interact on.";
const NOT_OPEN: &str = "The web page is not open. Reload the deck, then try again.";
/// Fallback wait when no output acknowledgement tracker is wired.
const HOLD_SETTLE_MS: u64 = 300;
const STALL_WARNING: &str = "The page is loaded but its window cannot be captured. The output shows the last snapshot.";
const SLOW_WARNING: &str =
    "The page is still loading. It may be blocked or unreachable; open Prepare, then Reload.";
/// A page without a captured frame is reported after this long.
const STALL_MS: u64 = 8000;
/// A page that left air is captured this long after the take.
const LEAVE_SNAPSHOT_DELAY: Duration = Duration::from_millis(1000);
const SNAPSHOT_TRIES: u32 = 4;
const SNAPSHOT_RETRY: Duration = Duration::from_millis(500);

struct HeldWaiter {
    id: u64,
    deck_id: String,
    left: HashSet<String>,
}

/// Waits until the active output windows (or the operator window when no output is active) report
/// that they paused a deck's stream (`web:held`), or until a timeout (`HeldAcks` in `host-rules.ts`).
#[derive(Default)]
pub struct HeldAcks {
    inner: Mutex<(u64, Vec<HeldWaiter>)>,
    cv: Condvar,
}

impl HeldAcks {
    pub fn new() -> Self {
        Self::default()
    }

    /// Blocks until every role in `roles` acknowledges `deck_id`, or `timeout` elapses.
    /// Returns `true` when every role acknowledged, `false` on timeout.
    pub fn wait(&self, deck_id: &str, roles: Vec<String>, timeout: Duration) -> bool {
        if roles.is_empty() {
            return true;
        }
        let left: HashSet<String> = roles.into_iter().collect();
        let Ok(mut g) = self.inner.lock() else {
            return false;
        };
        g.0 += 1;
        let id = g.0;
        g.1.push(HeldWaiter {
            id,
            deck_id: deck_id.to_string(),
            left,
        });
        let deadline = Instant::now() + timeout;
        loop {
            let done = g
                .1
                .iter()
                .find(|w| w.id == id)
                .is_none_or(|w| w.left.is_empty());
            if done {
                g.1.retain(|w| w.id != id);
                return true;
            }
            let Some(rem) = deadline.checked_duration_since(Instant::now()) else {
                g.1.retain(|w| w.id != id);
                return false;
            };
            let Ok((guard, _)) = self.cv.wait_timeout(g, rem) else {
                return false;
            };
            g = guard;
        }
    }

    /// Records that `role` paused `deck_id`'s stream.
    pub fn ack(&self, deck_id: &str, role: &str) {
        let Ok(mut g) = self.inner.lock() else {
            return;
        };
        let mut wake = false;
        for w in &mut g.1 {
            if w.deck_id == deck_id && w.left.remove(role) && w.left.is_empty() {
                wake = true;
            }
        }
        if wake {
            self.cv.notify_all();
        }
    }
}

/// What the host needs from the app (Program state, the status broadcast).
pub trait WebDeps: Send + Sync + 'static {
    /// The deck's page is on the output.
    fn live(&self, deck_id: &str) -> bool;
    /// Any web deck is currently on the output (blocks Sign out).
    fn any_web_live(&self) -> bool {
        false
    }
    /// The output is frozen.
    fn frozen(&self) -> bool;
    /// HOLD is on.
    fn held(&self) -> bool;
    /// HOLD the page on air (no-op when nothing web is on air).
    fn hold(&self);
    /// Waits for active outputs to pause `deck_id`'s stream (or times out).
    fn wait_held(&self, _deck_id: &str) {
        std::thread::sleep(Duration::from_millis(HOLD_SETTLE_MS));
    }
    /// Canvas pixels (the page window size).
    fn canvas(&self) -> (i64, i64);
    /// The level the deck's page plays at on this PC: deck volume times master, at most 1.
    fn level(&self, deck_id: &str) -> f64;
    /// A page's status changed.
    fn status_changed(&self, s: &PageStatus);
    /// Where the helper parks a page window of this width: outside every display.
    fn park(&self, width: i64) -> (i64, i64) {
        (-width - 4000, 0)
    }
    /// A page's navigation state changed.
    fn nav_changed(&self, _s: &NavState) {}
    /// A page's window or sound pipe changed, or the page went (the capture and the sound follow).
    fn page_changed(&self, _deck_id: &str) {}
    /// Names the deck after its loaded page.
    fn name_deck(&self, _deck_id: &str, _name: &str) {}
    /// Stores a PNG of the page as the deck's slide (thumbnail, poster, Up next).
    fn save_snapshot(&self, _deck_id: &str, _png: &[u8]) {}
    /// A window of the helper gained or lost OS focus (counts as a Bridgecast window for the clicker).
    fn login_focus(&self, _focused: bool) {}
    /// A login arrived on the finished host: its account is saved.
    fn login_finished(&self, _profile: &str) {}
    /// The page gave the name of the account just added.
    fn login_named(&self, _profile: &str, _name: &str) {}
    /// A login window is gone. No profile: the helper is, with every window.
    fn login_ended(&self, _profile: Option<&str>) {}
}

#[derive(Clone, Debug, PartialEq)]
pub struct PageStatus {
    pub deck_id: String,
    /// `loading`, `ready` or `error`.
    pub status: &'static str,
    pub message: Option<String>,
    /// Operator warning while the page gives no captured frame.
    pub warning: Option<&'static str>,
}

impl PageStatus {
    pub fn to_value(&self) -> Value {
        let mut v = json!({ "deckId": self.deck_id, "status": self.status });
        if let Some(m) = &self.message {
            v["message"] = json!(m);
        }
        if let Some(w) = self.warning {
            v["warning"] = json!(w);
        }
        v
    }
}

struct Page {
    /// Last address asked for (a restart reopens there).
    url: String,
    zoom: f64,
    profile: String,
    loaded: bool,
    frame_seen: bool,
    failed: Option<String>,
    status: &'static str,
    nav: Option<NavState>,
    /// The next load renames the deck after the page title (added without a name).
    auto_name: bool,
    warning: Option<&'static str>,
    /// Id of the running stall watcher.
    watcher: Option<u64>,
}

impl Page {
    fn new(url: String, zoom: f64, profile: String) -> Self {
        Self {
            url,
            zoom,
            profile,
            loaded: false,
            frame_seen: false,
            failed: None,
            status: "loading",
            nav: None,
            auto_name: false,
            warning: None,
            watcher: None,
        }
    }

    fn event(&self, deck_id: &str) -> PageStatus {
        PageStatus {
            deck_id: deck_id.to_string(),
            status: self.status,
            message: self.failed.clone(),
            warning: self.warning,
        }
    }

    fn status_now(&self) -> &'static str {
        if self.failed.is_some() {
            "error"
        } else if self.loaded && self.frame_seen {
            "ready"
        } else {
            "loading"
        }
    }
}

struct Inner {
    pages: HashMap<String, Page>,
    /// The deck on air at the last `sync`.
    on_air: Option<String>,
    /// Where the pages of a crashed app were: each opens there instead of at its deck's address.
    reopen_at: HashMap<String, String>,
    /// Decks whose HOLD before navigating still waits for the outputs to pause.
    holding: HashMap<String, ()>,
    /// Decks whose page takes the operator's clicks and keys while on air (Interact),
    /// mapped to the window label that turned it on so closing that window drops the switch.
    interact: HashMap<String, String>,
    /// The Canvas at the last `set_canvas`.
    canvas: Option<(i64, i64)>,
    watchers: u64,
    closed: bool,
}

/// What the program wants of the pages' own sound: only the page on air is unmuted on this PC
/// (its sound reaches the outputs through the pipe), and not while `muted` (`web_page_muted`).
#[derive(Clone)]
struct SoundWish {
    live: Option<String>,
    muted: bool,
}

enum SoundMsg {
    Wish(SoundWish),
    /// A page opened: it knows only what `open` carried, so it is told everything again.
    Opened(String),
    /// The helper restarted: it knows neither mute nor live of any page.
    Forget,
}

/// What a page was last told.
#[derive(Clone, Copy)]
struct Told {
    level: f64,
    muted: bool,
    live: bool,
}

pub struct WebHost {
    inner: Mutex<Inner>,
    deps: Arc<dyn WebDeps>,
    engine: Arc<dyn PageEngine>,
    me: Weak<WebHost>,
    sound: Mutex<Sender<SoundMsg>>,
    /// `STALL_MS`, shorter under unit test.
    stall_ms: AtomicU64,
}

impl WebHost {
    pub fn new(deps: Arc<dyn WebDeps>, engine: Arc<dyn PageEngine>) -> Arc<Self> {
        let (sound_tx, sound_rx) = channel::<SoundMsg>();
        let host = Arc::new_cyclic(|me| Self {
            inner: Mutex::new(Inner {
                pages: HashMap::new(),
                on_air: None,
                reopen_at: HashMap::new(),
                holding: HashMap::new(),
                interact: HashMap::new(),
                canvas: None,
                watchers: 0,
                closed: false,
            }),
            deps,
            engine,
            me: me.clone(),
            sound: Mutex::new(sound_tx),
            stall_ms: AtomicU64::new(STALL_MS),
        });
        let weak = Arc::downgrade(&host);
        // One worker keeps the helper's mute and live requests in order and off the caller's
        // thread (the caller may hold the app state lock; a request takes up to 5 s).
        let worker = Arc::downgrade(&host);
        let _ = std::thread::Builder::new()
            .name("web-sound".into())
            .spawn(move || {
                let mut told: HashMap<String, Told> = HashMap::new();
                let mut last: Option<SoundWish> = None;
                while let Ok(first) = sound_rx.recv() {
                    // Only the newest wish matters.
                    for msg in std::iter::once(first).chain(sound_rx.try_iter()) {
                        match msg {
                            SoundMsg::Wish(w) => last = Some(w),
                            SoundMsg::Opened(id) => {
                                told.remove(&id);
                            }
                            SoundMsg::Forget => told.clear(),
                        }
                    }
                    let Some(host) = worker.upgrade() else { return };
                    if let Some(w) = &last {
                        host.tell_pages(w, &mut told);
                    }
                }
            });
        host.engine.subscribe(Arc::new(move |ev| {
            if let Some(h) = weak.upgrade() {
                h.on_engine(ev);
            }
        }));
        host
    }

    fn this(&self) -> Option<Arc<WebHost>> {
        self.me.upgrade()
    }

    fn emit(&self, events: Vec<PageStatus>) {
        for e in &events {
            self.deps.status_changed(e);
        }
    }

    /// Recomputes a page's status; the event to send when it changed (an error is sent again).
    fn refresh(deck_id: &str, p: &mut Page) -> Option<PageStatus> {
        let status = p.status_now();
        if status == p.status && status != "error" {
            return None;
        }
        p.status = status;
        Some(p.event(deck_id))
    }

    /// Opens pages for the web decks that have none and closes pages of decks no longer listed,
    /// except the one on air (`syncPlan`). Called under the app lock: it only sends status events
    /// (a broadcast), never reads app state; the helper is asked on another thread.
    pub fn sync(&self, decks: &[Value], shown_deck: Option<&str>) {
        let mut events = Vec::new();
        let mut to_open = Vec::new();
        let mut gone = Vec::new();
        let left;
        {
            let Ok(mut g) = self.inner.lock() else { return };
            if g.closed {
                return;
            }
            // A page that left air is captured, so its slide shows what the audience saw last.
            left = std::mem::replace(&mut g.on_air, shown_deck.map(ToString::to_string))
                .filter(|l| Some(l.as_str()) != shown_deck && g.pages.contains_key(l));
            // Interact stays only for the page on air.
            g.interact.retain(|d, _| Some(d.as_str()) == shown_deck);
            let wanted: Vec<(&str, &str, f64, String)> = decks
                .iter()
                .filter(|d| d.get("source").and_then(Value::as_str) == Some("web"))
                .filter_map(|d| {
                    let web = d.get("web")?;
                    Some((
                        d.get("id")?.as_str()?,
                        web.get("url")?.as_str()?,
                        web.get("zoom").and_then(Value::as_f64).unwrap_or(1.0),
                        web.get("profile")
                            .and_then(Value::as_str)
                            .filter(|p| !p.is_empty())
                            .unwrap_or("default")
                            .to_string(),
                    ))
                })
                .collect();
            let keep: Vec<&str> = wanted.iter().map(|(id, ..)| *id).collect();
            let removed: Vec<String> = g
                .pages
                .keys()
                .filter(|id| !keep.contains(&id.as_str()) && Some(id.as_str()) != shown_deck)
                .cloned()
                .collect();
            for id in removed {
                g.pages.remove(&id);
                gone.push(id);
            }
            for (id, url, zoom, profile) in wanted {
                if !g.pages.contains_key(id) {
                    let url = g.reopen_at.remove(id).unwrap_or_else(|| url.to_string());
                    g.pages
                        .insert(id.to_string(), Page::new(url, zoom, profile));
                    events.push(PageStatus {
                        deck_id: id.to_string(),
                        status: "loading",
                        message: None,
                        warning: None,
                    });
                    to_open.push(id.to_string());
                }
            }
        }
        // Status events only go through the broadcast, never into the app state.
        self.emit(events);
        let Some(host) = self.this() else { return };
        // Capture and encode are slow: not in the middle of the take.
        if let Some(id) = left.clone().filter(|l| !gone.contains(l)) {
            let host = Arc::clone(&host);
            std::thread::spawn(move || {
                std::thread::sleep(LEAVE_SNAPSHOT_DELAY);
                host.snapshot_to_deck(&id);
            });
        }
        for id in gone {
            let host = Arc::clone(&host);
            let capture = left.as_deref() == Some(id.as_str());
            std::thread::spawn(move || {
                if capture {
                    host.snapshot_to_deck(&id);
                }
                // The event may be open again by now: that page stays.
                if host.inner.lock().is_ok_and(|g| g.pages.contains_key(&id)) {
                    return;
                }
                let _ = host.engine.close(&id);
                host.deps.page_changed(&id);
            });
        }
        for id in to_open {
            self.arm_stall(&id);
            let host = Arc::clone(&host);
            std::thread::spawn(move || host.open_page(&id));
        }
    }

    /// The next load of this deck's page renames the deck after the page title.
    pub fn name_from_title(&self, deck_id: &str) {
        if let Ok(mut g) = self.inner.lock()
            && let Some(p) = g.pages.get_mut(deck_id)
        {
            p.auto_name = true;
        }
    }

    /// The program's Canvas: open pages follow a change. Called under the app lock, so the helper
    /// is asked on another thread.
    pub fn set_canvas(&self, width: i64, height: i64) {
        let changed = self.inner.lock().is_ok_and(|mut g| {
            g.canvas
                .replace((width, height))
                .is_some_and(|old| old != (width, height))
        });
        if changed && let Some(host) = self.this() {
            std::thread::spawn(move || host.resize(width, height));
        }
    }

    /// Stores what the page shows as the deck's slide (several tries: no frame composited yet).
    fn snapshot_to_deck(&self, deck_id: &str) {
        for _ in 0..SNAPSHOT_TRIES {
            if let Ok(Some(b64)) = self.engine.snapshot(deck_id) {
                use base64::Engine as _;
                if let Ok(png) = base64::engine::general_purpose::STANDARD.decode(b64) {
                    self.deps.save_snapshot(deck_id, &png);
                }
                return;
            }
            std::thread::sleep(SNAPSHOT_RETRY);
        }
    }

    /// Reports a page that gives no captured frame (the output shows its snapshot), and goes on
    /// watching until a frame arrives.
    fn arm_stall(&self, deck_id: &str) {
        let watcher = {
            let Ok(mut g) = self.inner.lock() else { return };
            g.watchers += 1;
            let next = g.watchers;
            match g.pages.get_mut(deck_id) {
                Some(p) if p.watcher.is_none() => p.watcher = Some(next),
                _ => return,
            }
            next
        };
        let (me, deck_id) = (self.me.clone(), deck_id.to_string());
        std::thread::spawn(move || {
            loop {
                let Some(ms) = me.upgrade().map(|h| h.stall_ms.load(Ordering::SeqCst)) else {
                    return;
                };
                std::thread::sleep(Duration::from_millis(ms));
                let Some(host) = me.upgrade() else { return };
                let event = {
                    let Ok(mut g) = host.inner.lock() else { return };
                    let Some(p) = g.pages.get_mut(&deck_id) else {
                        return;
                    };
                    if p.watcher != Some(watcher) {
                        return;
                    }
                    if p.frame_seen {
                        p.watcher = None;
                        return;
                    }
                    let warning = if p.loaded { STALL_WARNING } else { SLOW_WARNING };
                    (p.warning.replace(warning) != Some(warning)).then(|| p.event(&deck_id))
                };
                host.emit(event.into_iter().collect());
            }
        });
    }

    /// Asks the helper for the deck's window (slow: a cold WebView2 takes seconds).
    fn open_page(&self, deck_id: &str) {
        let Some((url, zoom, profile)) = self.inner.lock().ok().and_then(|g| {
            g.pages
                .get(deck_id)
                .map(|p| (p.url.clone(), p.zoom, p.profile.clone()))
        }) else {
            return;
        };
        let (width, height) = self.deps.canvas();
        let (x, y) = self.deps.park(width);
        let live = self.deps.live(deck_id);
        let opened = self.engine.open(
            deck_id,
            &OpenOptions {
                url,
                width,
                height,
                zoom,
                profile,
                live,
                x,
                y,
                level: self.deps.level(deck_id),
            },
        );
        match opened {
            Ok(_) => {
                self.sound_msg(SoundMsg::Opened(deck_id.to_string()));
                self.deps.page_changed(deck_id);
            }
            Err(e) => {
                if self.inner.lock().is_ok_and(|g| g.pages.contains_key(deck_id)) {
                    self.load_failed(deck_id, &e);
                }
            }
        }
    }

    /// What the helper reports about its pages.
    fn on_engine(&self, ev: PageEvent) {
        match ev {
            PageEvent::Nav(s) => self.nav(s),
            PageEvent::Status {
                deck_id,
                status: "loading",
                ..
            } => {
                self.nav_started(&deck_id);
            }
            PageEvent::Status {
                deck_id,
                status: "ready",
                ..
            } => self.loaded(&deck_id),
            PageEvent::Status {
                deck_id,
                status: "error",
                message,
            } => {
                let text = message.unwrap_or_else(|| "The web page could not be loaded.".into());
                self.load_failed(&deck_id, &text);
            }
            PageEvent::Status { .. } => {}
            PageEvent::Crashed(deck_id) => {
                let url = self.page_url(&deck_id).unwrap_or_default();
                self.crashed(&deck_id, &load_failed_text(&url));
            }
            PageEvent::Hung(deck_id) => {
                if self.deps.live(&deck_id) {
                    self.deps.hold();
                }
            }
            PageEvent::Reopened(deck_id) => {
                self.sound_msg(SoundMsg::Forget);
                self.new_window(&deck_id);
                self.deps.page_changed(&deck_id);
            }
            PageEvent::LoginFocus(focused) => {
                self.deps.login_focus(focused);
            }
            PageEvent::LoginFinished(profile) => {
                self.deps.login_finished(&profile);
                self.reload_after_login(&profile);
            }
            PageEvent::LoginName(profile, name) => self.deps.login_named(&profile, &name),
            PageEvent::LoginClosed(profile) => {
                self.deps.login_ended(Some(&profile));
                self.reload_after_login(&profile);
            }
            PageEvent::GaveUp(text) => {
                self.deps.login_focus(false);
                self.deps.login_ended(None);
                self.sound_msg(SoundMsg::Forget);
                let decks: Vec<String> = match self.inner.lock() {
                    Ok(mut g) => g
                        .pages
                        .iter_mut()
                        .map(|(id, p)| {
                            // The console shows a page warning as a banner.
                            p.warning = Some(text);
                            p.watcher = None;
                            id.clone()
                        })
                        .collect(),
                    Err(_) => return,
                };
                for id in &decks {
                    self.crashed(id, text);
                }
            }
            PageEvent::Exited => {
                self.deps.login_focus(false);
                self.deps.login_ended(None);
                self.sound_msg(SoundMsg::Forget);
                let decks: Vec<String> = self
                    .inner
                    .lock()
                    .map(|g| g.pages.keys().cloned().collect())
                    .unwrap_or_default();
                for id in &decks {
                    self.crashed(id, HELPER_STOPPED);
                }
            }
        }
    }

    fn nav(&self, s: NavState) {
        let deck_id = s.deck_id.clone();
        let wall = |url: &str| {
            web_host_rules_rs::port::verification_wall(url.to_string())
                .ok()
                .flatten()
        };
        let (event, hold) = {
            let Ok(mut g) = self.inner.lock() else { return };
            let Some(p) = g.pages.get_mut(&deck_id) else {
                return;
            };
            let previous = p.nav.replace(s.clone()).map(|n| n.url);
            // Google's "unusual traffic" page loads and paints like any other: say why the result
            // is not there, from the address, so it ends as soon as the page is somewhere else.
            match wall(&s.url) {
                Some(w) if p.failed.as_ref() != Some(&w) => {
                    p.failed = Some(w);
                    (Self::refresh(&deck_id, p), true)
                }
                None if p.failed.is_some() && p.failed == previous.and_then(|u| wall(&u)) => {
                    p.failed = None;
                    (Self::refresh(&deck_id, p), false)
                }
                _ => (None, false),
            }
        };
        self.emit(event.into_iter().collect());
        if hold && self.deps.live(&deck_id) {
            self.deps.hold();
        }
        self.deps.nav_changed(&s);
    }

    fn nav_started(&self, deck_id: &str) {
        let event = {
            let Ok(mut g) = self.inner.lock() else { return };
            let Some(p) = g.pages.get_mut(deck_id) else {
                return;
            };
            let changed = p.loaded || p.failed.is_some();
            p.loaded = false;
            p.failed = None;
            if changed {
                Self::refresh(deck_id, p)
            } else {
                None
            }
        };
        self.emit(event.into_iter().collect());
    }

    fn loaded(&self, deck_id: &str) {
        let (event, name) = {
            let Ok(mut g) = self.inner.lock() else { return };
            let Some(p) = g.pages.get_mut(deck_id) else {
                return;
            };
            p.loaded = true;
            // A failed load can still finish (the error page): it keeps the error and the old
            // snapshot.
            if p.failed.is_some() {
                return;
            }
            let name = std::mem::take(&mut p.auto_name)
                .then(|| {
                    let (title, url) = match &p.nav {
                        Some(n) => (n.title.clone(), n.url.clone()),
                        None => (String::new(), p.url.clone()),
                    };
                    web_host_rules_rs::port::web_deck_name(title, url).ok()
                })
                .flatten();
            (Self::refresh(deck_id, p), name)
        };
        // Before the status event: the operator reads the deck list again on it.
        if let Some(name) = name {
            self.deps.name_deck(deck_id, &name);
        }
        self.emit(event.into_iter().collect());
        self.arm_stall(deck_id);
        if let Some(host) = self.this() {
            let deck_id = deck_id.to_string();
            std::thread::spawn(move || host.snapshot_to_deck(&deck_id));
        }
    }

    /// The main-frame load failed: the page is in error, and HOLD when it is on air.
    fn load_failed(&self, deck_id: &str, message: &str) {
        let event = {
            let Ok(mut g) = self.inner.lock() else { return };
            let Some(p) = g.pages.get_mut(deck_id) else {
                return;
            };
            p.loaded = false;
            p.failed = Some(message.to_string());
            Self::refresh(deck_id, p)
        };
        self.emit(event.into_iter().collect());
        if self.deps.live(deck_id) {
            self.deps.hold();
        }
    }

    /// The page stopped (the helper died): it is not ready, and HOLD when it is on air.
    fn crashed(&self, deck_id: &str, message: &str) {
        let event = {
            let Ok(mut g) = self.inner.lock() else { return };
            let Some(p) = g.pages.get_mut(deck_id) else {
                return;
            };
            p.loaded = false;
            p.frame_seen = false;
            p.failed = Some(message.to_string());
            Self::refresh(deck_id, p)
        };
        self.emit(event.into_iter().collect());
        self.deps.page_changed(deck_id);
        if self.deps.live(deck_id) {
            self.deps.hold();
        }
    }

    /// The page has a new window: a picture of the one before says nothing about it.
    fn new_window(&self, deck_id: &str) {
        let event = {
            let Ok(mut g) = self.inner.lock() else { return };
            let Some(p) = g.pages.get_mut(deck_id) else {
                return;
            };
            p.frame_seen = false;
            Self::refresh(deck_id, p)
        };
        self.emit(event.into_iter().collect());
        self.arm_stall(deck_id);
    }

    /// Ready gate: loaded, no failure, and a captured frame has been seen.
    pub fn ready(&self, deck_id: &str) -> bool {
        let Ok(g) = self.inner.lock() else {
            return false;
        };
        // While HOLD waits for the outputs to pause the old page still reads ready: Resume web
        // (or K/B off) now would cancel the HOLD and navigate unheld.
        !g.holding.contains_key(deck_id)
            && g.pages.get(deck_id).is_some_and(|p| p.status == "ready")
    }

    /// The app captured a picture of the page's window (ready gate).
    pub fn frame_seen(&self, deck_id: &str) {
        let event = {
            let Ok(mut g) = self.inner.lock() else { return };
            let Some(p) = g.pages.get_mut(deck_id) else {
                return;
            };
            if p.frame_seen {
                return;
            }
            p.frame_seen = true;
            p.watcher = None;
            let cleared = p.warning.take().is_some();
            Self::refresh(deck_id, p).or_else(|| cleared.then(|| p.event(deck_id)))
        };
        self.emit(event.into_iter().collect());
    }

    /// Every open page's current status.
    pub fn statuses(&self) -> Vec<PageStatus> {
        let Ok(g) = self.inner.lock() else {
            return Vec::new();
        };
        let mut out: Vec<PageStatus> = g
            .pages
            .iter()
            .map(|(id, p)| p.event(id))
            .collect();
        out.sort_by(|a, b| a.deck_id.cmp(&b.deck_id));
        out
    }

    /// Navigation state of every open page that has reported one.
    pub fn nav_states(&self) -> Vec<NavState> {
        let Ok(g) = self.inner.lock() else {
            return Vec::new();
        };
        let mut out: Vec<NavState> = g.pages.values().filter_map(|p| p.nav.clone()).collect();
        out.sort_by(|a, b| a.deck_id.cmp(&b.deck_id));
        out
    }

    /// Each open page and the address it shows.
    pub fn addresses(&self) -> Vec<(String, String)> {
        let Ok(g) = self.inner.lock() else {
            return Vec::new();
        };
        g.pages
            .iter()
            .map(|(id, p)| {
                let shows = p.nav.as_ref().map(|n| n.url.as_str());
                let url = shows.filter(|u| u.starts_with("http")).unwrap_or(&p.url);
                (id.clone(), url.to_string())
            })
            .collect()
    }

    /// Opens these decks' pages at these addresses when `sync` opens them. Call before it.
    pub fn reopen_at(&self, addresses: Vec<(String, String)>) {
        if let Ok(mut g) = self.inner.lock() {
            g.reopen_at.extend(addresses);
        }
    }

    fn page_url(&self, deck_id: &str) -> Result<String, String> {
        let g = self
            .inner
            .lock()
            .map_err(|_| "web host poisoned".to_string())?;
        g.pages
            .get(deck_id)
            .map(|p| p.url.clone())
            .ok_or_else(|| NOT_OPEN.to_string())
    }

    /// Reload, Back, Forward and a new URL on the page on air (not frozen, not held): HOLD first
    /// and navigate once the outputs hold their last frame, so the audience never sees the next
    /// document before the ready gate. HOLD then ends only through Resume web (or a take, K, B).
    fn hold_first(&self, deck_id: &str) {
        let should_hold = web_host_rules_rs::port::hold_before_navigate(json!({
            "live": self.deps.live(deck_id),
            "frozen": self.deps.frozen(),
            "held": self.deps.held(),
        }))
        .ok()
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
        if !should_hold {
            return;
        }
        if let Ok(mut g) = self.inner.lock() {
            g.holding.insert(deck_id.to_string(), ());
        }
        self.deps.hold();
        self.deps.wait_held(deck_id);
        if let Ok(mut g) = self.inner.lock() {
            g.holding.remove(deck_id);
        }
    }

    pub fn reload(&self, deck_id: &str) -> Result<(), String> {
        self.page_url(deck_id)?;
        self.hold_first(deck_id);
        self.page_url(deck_id)?;
        self.engine.reload(deck_id)
    }

    /// Back (`-1`) or forward (`1`) in the page's history.
    pub fn step_history(&self, deck_id: &str, dir: i64) -> Result<(), String> {
        self.page_url(deck_id)?;
        // Nothing to go back to: a HOLD for a no-op would freeze the output for nothing.
        let can = self
            .inner
            .lock()
            .ok()
            .and_then(|g| g.pages.get(deck_id).and_then(|p| p.nav.clone()))
            .is_some_and(|n| if dir < 0 { n.can_go_back } else { n.can_go_forward });
        if !can {
            return Ok(());
        }
        self.hold_first(deck_id);
        self.page_url(deck_id)?;
        if dir < 0 {
            self.engine.back(deck_id)
        } else {
            self.engine.forward(deck_id)
        }
    }

    pub fn navigate(&self, deck_id: &str, url: &str) -> Result<(), String> {
        self.page_url(deck_id)?;
        self.hold_first(deck_id);
        self.page_url(deck_id)?;
        if let Ok(mut g) = self.inner.lock()
            && let Some(p) = g.pages.get_mut(deck_id)
        {
            p.url = url.to_string();
        }
        self.engine.navigate(deck_id, url)
    }

    /// Stops a load in progress. Allowed on air: it only ends a load.
    pub fn stop(&self, deck_id: &str) -> Result<(), String> {
        self.page_url(deck_id)?;
        self.engine.stop(deck_id);
        Ok(())
    }

    pub fn set_zoom(&self, deck_id: &str, zoom: f64) -> Result<(), String> {
        self.page_url(deck_id)?;
        if let Ok(mut g) = self.inner.lock()
            && let Some(p) = g.pages.get_mut(deck_id)
        {
            p.zoom = zoom;
        }
        self.engine.set_zoom(deck_id, zoom)
    }

    /// The Canvas changed: every page window follows.
    pub fn resize(&self, width: i64, height: i64) {
        let decks: Vec<String> = self
            .inner
            .lock()
            .map(|g| g.pages.keys().cloned().collect())
            .unwrap_or_default();
        for id in decks {
            let _ = self.engine.resize(&id, width, height);
        }
    }

    /// One input event of the operator for a page: checked (0 to 1, known kinds; refused while the
    /// deck is on air, not frozen and without Interact) and sent without focus. False when refused.
    pub fn prepare_input(&self, deck_id: &str, raw: &Value) -> bool {
        if self.page_url(deck_id).is_err() {
            return false;
        }
        let Some(ev) = input::prepare_input(
            raw,
            self.deps.canvas(),
            self.deps.live(deck_id),
            self.deps.frozen(),
            self.interacting(deck_id),
        ) else {
            return false;
        };
        self.engine.input(deck_id, &ev);
        true
    }

    /// Next/Prev on air: exactly one keyDown and one keyUp (no char, no repeat), without focus.
    pub fn key(&self, deck_id: &str, key: &str) {
        if self.page_url(deck_id).is_err() {
            return;
        }
        for kind in ["keyDown", "keyUp"] {
            self.engine.input(
                deck_id,
                &json!({ "kind": "key", "type": kind, "keyCode": key, "modifiers": [] }),
            );
        }
    }

    /// Interact on or off. On needs the page on air; off is always allowed. The window label that
    /// turned it on owns the switch and drops it when that window closes. It never changes HOLD or
    /// Freeze.
    pub fn set_interact(&self, deck_id: &str, on: bool, owner: &str) -> Result<(), String> {
        self.page_url(deck_id)?;
        if !input::interact_allowed(on, self.deps.live(deck_id)) {
            return Err(INTERACT_NOT_LIVE.into());
        }
        let mut g = self.inner.lock().map_err(|_| "web host poisoned".to_string())?;
        if on {
            g.interact.insert(deck_id.to_string(), owner.to_string());
        } else {
            g.interact.remove(deck_id);
        }
        Ok(())
    }

    /// Drops any Interact switches owned by a window that closed (AC-033.48).
    pub fn release_interact_owner(&self, owner: &str) {
        if let Ok(mut g) = self.inner.lock() {
            g.interact.retain(|_, o| o != owner);
        }
    }

    /// The Interact switch of a deck, without asking the app whether it is on air: `dispatch`
    /// calls this while it holds the state lock that `interacting` would take.
    pub fn interact_on(&self, deck_id: &str) -> bool {
        self.inner
            .lock()
            .is_ok_and(|g| g.interact.contains_key(deck_id))
    }

    /// Interact is on for the deck on air: its page takes input while it is live.
    pub fn interacting(&self, deck_id: &str) -> bool {
        self.deps.live(deck_id)
            && self
                .inner
                .lock()
                .is_ok_and(|g| g.interact.contains_key(deck_id))
    }

    /// The program or the sound settings changed: tell each page its level and which one is on
    /// air (it alone is unmuted, not while `muted`, and it gets the helper's popup rule).
    /// Never blocks: the helper is asked on the sound worker.
    pub fn apply_sound(&self, live: Option<&str>, muted: bool) {
        if let Ok(tx) = self.sound.lock() {
            let _ = tx.send(SoundMsg::Wish(SoundWish {
                live: live.map(ToString::to_string),
                muted,
            }));
        }
    }

    fn tell_pages(&self, wish: &SoundWish, told: &mut HashMap<String, Told>) {
        let decks = self.deck_ids();
        told.retain(|id, _| decks.contains(id));
        for id in decks {
            let on_air = wish.live.as_deref() == Some(id.as_str());
            let want = Told {
                level: self.deps.level(&id),
                muted: !on_air || wish.muted,
                live: on_air,
            };
            let known = told.get(&id).copied();
            // The level first: a page is never unmuted at an old one. A refused request is sent
            // again with the next change of the program.
            if known.map(|k| k.level) != Some(want.level)
                && self.engine.set_level(&id, want.level).is_err()
            {
                continue;
            }
            if known.map(|k| k.muted) != Some(want.muted)
                && self.engine.set_muted(&id, want.muted).is_err()
            {
                continue;
            }
            if known.map(|k| k.live) != Some(want.live) {
                self.engine.set_live(&id, want.live);
            }
            told.insert(id, want);
        }
    }

    fn sound_msg(&self, msg: SoundMsg) {
        if let Ok(tx) = self.sound.lock() {
            let _ = tx.send(msg);
        }
    }

    /// Every deck with a page, for the sound rules.
    pub fn deck_ids(&self) -> Vec<String> {
        self.inner
            .lock()
            .map(|g| g.pages.keys().cloned().collect())
            .unwrap_or_default()
    }

    /// Pages run in helper windows the outputs capture.
    pub fn real(&self) -> bool {
        self.engine.real()
    }

    /// The page's helper window handle (the capture).
    pub fn window_id(&self, deck_id: &str) -> Option<String> {
        self.engine.window_id(deck_id).filter(|w| !w.is_empty())
    }

    /// The named pipe that carries the page's sound.
    pub fn audio_pipe(&self, deck_id: &str) -> Option<String> {
        self.engine.audio_pipe(deck_id)
    }

    /// A PNG of the page itself (base64), or `None` before its first frame.
    pub fn snapshot(&self, deck_id: &str) -> Result<Option<String>, String> {
        self.page_url(deck_id)?;
        self.engine.snapshot(deck_id)
    }

    /// Clears every site's sign-in data across open profiles and reloads their pages.
    /// Refused while any web deck is on air (AC-031.28).
    pub fn sign_out_all(&self) -> Result<(), String> {
        if self.deps.any_web_live() {
            return Err(SIGN_OUT_LIVE.into());
        }
        let (profiles, events) = {
            let mut g = self
                .inner
                .lock()
                .map_err(|_| "web host poisoned".to_string())?;
            let mut profiles = HashSet::new();
            let mut events = Vec::new();
            for (id, p) in &mut g.pages {
                profiles.insert(p.profile.clone());
                p.loaded = false;
                p.failed = None;
                if let Some(ev) = Self::refresh(id, p) {
                    events.push(ev);
                }
            }
            let list: Vec<String> = if profiles.is_empty() {
                vec!["default".to_string()]
            } else {
                profiles.into_iter().collect()
            };
            (list, events)
        };
        self.emit(events);
        self.sign_out(&profiles)
    }

    /// Clears the sign-in data of the given profiles (the helper reloads their pages).
    pub fn sign_out(&self, profiles: &[String]) -> Result<(), String> {
        for p in profiles {
            self.engine.sign_out(p)?;
        }
        Ok(())
    }

    /// True when any page currently on air uses `profile`.
    pub fn profile_on_air(&self, profile: &str) -> bool {
        self.inner.lock().is_ok_and(|g| {
            g.pages
                .iter()
                .any(|(id, p)| p.profile == profile && self.deps.live(id))
        })
    }

    /// Reloads the pages of this account that are not on air, so they pick up the new login.
    fn reload_after_login(&self, profile: &str) {
        let reload_ids: Vec<String> = self
            .inner
            .lock()
            .map(|g| {
                g.pages
                    .iter()
                    .filter(|(id, p)| p.profile == profile && !self.deps.live(id))
                    .map(|(id, _)| id.clone())
                    .collect()
            })
            .unwrap_or_default();
        if !reload_ids.is_empty()
            && let Some(host) = self.this()
        {
            std::thread::spawn(move || {
                for id in reload_ids {
                    if !host.deps.live(&id) {
                        let _ = host.engine.reload(&id);
                    }
                }
            });
        }
    }

    pub fn close_login(&self, profile: &str) {
        self.engine.close_login(profile);
    }

    /// Opens the interactive login window for `opts.profile` (at most one at a time).
    pub fn open_login(&self, opts: &LoginOptions) -> Result<String, String> {
        self.engine.open_login(opts)
    }

    /// Clears cookies, storage and cache of one account and reloads only its open pages.
    /// Refused while a page of that account is on air; another account on air is untouched.
    pub fn sign_out_profile(&self, profile: &str) -> Result<(), String> {
        if self.profile_on_air(profile) {
            return Err(LOG_OUT_ACCOUNT_LIVE.into());
        }
        let events = {
            let mut g = self
                .inner
                .lock()
                .map_err(|_| "web host poisoned".to_string())?;
            let mut events = Vec::new();
            for (id, p) in &mut g.pages {
                if p.profile == profile {
                    p.loaded = false;
                    p.failed = None;
                    if let Some(ev) = Self::refresh(id, p) {
                        events.push(ev);
                    }
                }
            }
            events
        };
        self.emit(events);
        self.engine.sign_out(profile)
    }

    /// Reopens an off-air deck's page in another account (used by Edit URL when Account changes).
    pub fn reopen_deck_profile(
        &self,
        deck_id: &str,
        url: &str,
        new_profile: &str,
    ) -> Result<(), String> {
        if self.deps.live(deck_id) {
            return Err(CHANGE_ACCOUNT_LIVE.into());
        }
        let event = {
            let mut g = self
                .inner
                .lock()
                .map_err(|_| "web host poisoned".to_string())?;
            let Some(p) = g.pages.get_mut(deck_id) else {
                return Ok(());
            };
            p.url = url.to_string();
            p.profile = new_profile.to_string();
            p.loaded = false;
            p.frame_seen = false;
            p.failed = None;
            p.warning = None;
            p.watcher = None;
            p.status = "loading";
            Some(p.event(deck_id))
        };
        self.emit(event.into_iter().collect());
        let _ = self.engine.close(deck_id);
        self.deps.page_changed(deck_id);
        self.arm_stall(deck_id);
        self.open_page(deck_id);
        Ok(())
    }

    /// Moves every open off-air page of `old_profile` to the `"default"` folder, without
    /// touching pages of any other account.
    pub fn migrate_profile_to_default(&self, old_profile: &str) {
        let (moved, events) = {
            let Ok(mut g) = self.inner.lock() else { return };
            let mut moved = Vec::new();
            let mut events = Vec::new();
            for (id, p) in &mut g.pages {
                if p.profile == old_profile && !self.deps.live(id) {
                    p.profile = "default".to_string();
                    p.loaded = false;
                    p.frame_seen = false;
                    p.failed = None;
                    p.warning = None;
                    p.watcher = None;
                    p.status = "loading";
                    events.push(p.event(id));
                    moved.push(id.clone());
                }
            }
            (moved, events)
        };
        self.emit(events);
        for id in &moved {
            let _ = self.engine.close(id);
            self.deps.page_changed(id);
        }
        let Some(host) = self.this() else { return };
        for id in moved {
            self.arm_stall(&id);
            let host = Arc::clone(&host);
            std::thread::spawn(move || host.open_page(&id));
        }
    }

    /// The helper process died: every page stops (HOLD while one is on air), a new helper starts
    /// in the background and reopens every page at its last address.
    pub fn kill_engine(&self) {
        self.engine.kill();
    }

    /// `{ ready, kills }` of the page helper (tests).
    pub fn engine_info(&self) -> Value {
        self.engine.info()
    }

    /// Page state per deck (`PPT_OUTPUT_DUMP`).
    pub fn debug(&self) -> Value {
        let pages: Vec<(String, &'static str, bool, String, String)> = self
            .inner
            .lock()
            .map(|g| {
                g.pages
                    .iter()
                    .map(|(id, p)| {
                        (
                            id.clone(),
                            p.status,
                            p.frame_seen,
                            p.url.clone(),
                            p.profile.clone(),
                        )
                    })
                    .collect()
            })
            .unwrap_or_default();
        let (w, h) = self.deps.canvas();
        let held = self.deps.held();
        let mut out = serde_json::Map::new();
        for (id, status, frame_seen, url, profile) in pages {
            out.insert(
                id.clone(),
                json!({
                    "status": status,
                    "webHold": self.deps.live(&id) && held,
                    "windowOpen": self.window_id(&id).is_some(),
                    "frameSeen": frame_seen,
                    "contentSize": [w, h],
                    "sizeOk": true,
                    "url": url,
                    "profile": profile,
                    "audioPipe": self.audio_pipe(&id)
                }),
            );
        }
        Value::Object(out)
    }

    /// Quit: every page goes.
    pub fn shutdown(&self) {
        self.deps.login_focus(false);
        if let Ok(mut g) = self.inner.lock() {
            g.closed = true;
            g.pages.clear();
        }
        self.engine.shutdown();
    }
}

/// The operator copy for a page that stopped (same as the Electron host).
pub fn load_failed_text(url: &str) -> String {
    let domain = url
        .split("://")
        .nth(1)
        .unwrap_or(url)
        .split(['/', '?', '#'])
        .next()
        .unwrap_or(url)
        .trim_start_matches("www.");
    format!("Could not open {domain}. Check the internet connection, then Reload.")
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use engine::{EventSink, FakeEngine, Opened};
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

    pub(crate) struct TestDeps {
        live: Mutex<Option<String>>,
        held: AtomicBool,
        frozen: AtomicBool,
        level: Mutex<f64>,
        holds: AtomicU64,
        statuses: Mutex<Vec<PageStatus>>,
        names: Mutex<Vec<(String, String)>>,
        snapshots: Mutex<Vec<(String, Vec<u8>)>>,
        login_focused: AtomicBool,
        login_events: Mutex<Vec<String>>,
    }

    impl TestDeps {
        pub(crate) fn new() -> Arc<Self> {
            Arc::new(Self {
                live: Mutex::new(None),
                held: AtomicBool::new(false),
                frozen: AtomicBool::new(false),
                level: Mutex::new(1.0),
                holds: AtomicU64::new(0),
                statuses: Mutex::new(Vec::new()),
                names: Mutex::new(Vec::new()),
                snapshots: Mutex::new(Vec::new()),
                login_focused: AtomicBool::new(false),
                login_events: Mutex::new(Vec::new()),
            })
        }
    }

    impl WebDeps for TestDeps {
        fn live(&self, deck_id: &str) -> bool {
            self.live.lock().unwrap().as_deref() == Some(deck_id)
        }
        fn any_web_live(&self) -> bool {
            self.live.lock().unwrap().is_some()
        }
        fn frozen(&self) -> bool {
            self.frozen.load(Ordering::SeqCst)
        }
        fn held(&self) -> bool {
            self.held.load(Ordering::SeqCst)
        }
        fn hold(&self) {
            self.held.store(true, Ordering::SeqCst);
            self.holds.fetch_add(1, Ordering::SeqCst);
        }
        fn canvas(&self) -> (i64, i64) {
            (1920, 1080)
        }
        fn level(&self, _deck_id: &str) -> f64 {
            *self.level.lock().unwrap()
        }
        fn status_changed(&self, s: &PageStatus) {
            self.statuses.lock().unwrap().push(s.clone());
        }
        fn name_deck(&self, deck_id: &str, name: &str) {
            let call = (deck_id.to_string(), name.to_string());
            self.names.lock().unwrap().push(call);
        }
        fn save_snapshot(&self, deck_id: &str, png: &[u8]) {
            let call = (deck_id.to_string(), png.to_vec());
            self.snapshots.lock().unwrap().push(call);
        }
        fn login_focus(&self, focused: bool) {
            self.login_focused.store(focused, Ordering::SeqCst);
        }
        fn login_finished(&self, profile: &str) {
            let mut events = self.login_events.lock().unwrap();
            events.push(format!("finished {profile}"));
        }
        fn login_named(&self, profile: &str, name: &str) {
            let mut events = self.login_events.lock().unwrap();
            events.push(format!("named {profile} {name}"));
        }
        fn login_ended(&self, profile: Option<&str>) {
            let mut events = self.login_events.lock().unwrap();
            events.push(format!("ended {}", profile.unwrap_or("-")));
        }
    }

    fn deck(id: &str, url: &str) -> Value {
        json!({ "id": id, "source": "web", "web": { "url": url } })
    }

    fn wait(what: &str, mut f: impl FnMut() -> bool) {
        for _ in 0..100 {
            if f() {
                return;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("timed out: {what}");
    }

    /// A helper that records what each page is told. Like the app before its helper runs, it
    /// drops what is said about a page whose `open` it has not answered, and says it went fine.
    /// The page reports `ready` before that answer, as a quick page does.
    #[derive(Default)]
    struct Recorder {
        sink: Mutex<Option<EventSink>>,
        /// While set, `open` does not answer.
        stuck: AtomicBool,
        opened: AtomicBool,
        dropped: AtomicU64,
        told: Mutex<Vec<String>>,
    }

    impl Recorder {
        fn tell(&self, what: String) {
            if self.opened.load(Ordering::SeqCst) {
                self.told.lock().unwrap().push(what);
            } else {
                self.dropped.fetch_add(1, Ordering::SeqCst);
            }
        }
        fn heard(&self) -> Vec<String> {
            self.told.lock().unwrap().clone()
        }
        fn last(&self, key: &str) -> Option<String> {
            self.heard().into_iter().rfind(|t| t.starts_with(key))
        }
    }

    impl PageEngine for Recorder {
        fn subscribe(&self, sink: EventSink) {
            *self.sink.lock().unwrap() = Some(sink);
        }
        fn running(&self) -> bool {
            true
        }
        fn open(&self, deck_id: &str, o: &OpenOptions) -> Result<Opened, String> {
            let sink = self.sink.lock().unwrap().clone().unwrap();
            for status in ["loading", "ready"] {
                sink(PageEvent::Status {
                    deck_id: deck_id.to_string(),
                    status,
                    message: None,
                });
            }
            while self.stuck.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(5));
            }
            self.told
                .lock()
                .unwrap()
                .push(format!("open level {}", o.level));
            self.opened.store(true, Ordering::SeqCst);
            Ok(Opened {
                window_id: "1".into(),
                audio_pipe: None,
            })
        }
        fn navigate(&self, _d: &str, _u: &str) -> Result<(), String> {
            Ok(())
        }
        fn reload(&self, _d: &str) -> Result<(), String> {
            Ok(())
        }
        fn back(&self, _d: &str) -> Result<(), String> {
            Ok(())
        }
        fn forward(&self, _d: &str) -> Result<(), String> {
            Ok(())
        }
        fn stop(&self, _d: &str) {}
        fn set_zoom(&self, _d: &str, _z: f64) -> Result<(), String> {
            Ok(())
        }
        fn resize(&self, _d: &str, _w: i64, _h: i64) -> Result<(), String> {
            Ok(())
        }
        fn input(&self, _d: &str, _e: &Value) {}
        fn snapshot(&self, _d: &str) -> Result<Option<String>, String> {
            Ok(None)
        }
        fn set_muted(&self, _d: &str, muted: bool) -> Result<(), String> {
            self.tell(format!("muted {muted}"));
            Ok(())
        }
        fn set_level(&self, _d: &str, level: f64) -> Result<(), String> {
            self.tell(format!("level {level}"));
            Ok(())
        }
        fn set_live(&self, _d: &str, live: bool) {
            self.tell(format!("live {live}"));
        }
        fn sign_out(&self, _p: &str) -> Result<(), String> {
            Ok(())
        }
        fn open_login(&self, _o: &LoginOptions) -> Result<String, String> {
            Ok("login".into())
        }
        fn close(&self, _d: &str) -> Result<(), String> {
            Ok(())
        }
        fn ping(&self) -> Result<(), String> {
            Ok(())
        }
        fn shutdown(&self) {}
        fn window_id(&self, _d: &str) -> Option<String> {
            None
        }
        fn audio_pipe(&self, _d: &str) -> Option<String> {
            None
        }
    }

    #[test]
    fn a_page_ready_before_open_is_answered_is_ready_and_loses_nothing_said_meanwhile() {
        let deps = TestDeps::new();
        let engine = Arc::new(Recorder::default());
        engine.stuck.store(true, Ordering::SeqCst);
        let host = WebHost::new(deps.clone(), engine.clone());
        host.sync(&[deck("a", "https://a.example/")], None);
        wait("loaded", || host.inner.lock().unwrap().pages["a"].loaded);
        host.frame_seen("a");
        assert!(host.ready("a"), "ready before open was answered");

        *deps.live.lock().unwrap() = Some("a".into());
        host.apply_sound(Some("a"), false);
        wait("said while opening", || engine.dropped.load(Ordering::SeqCst) > 0);
        engine.stuck.store(false, Ordering::SeqCst);

        wait("told after open", || engine.last("live").is_some());
        assert_eq!(engine.last("muted").as_deref(), Some("muted false"));
        assert_eq!(engine.last("live").as_deref(), Some("live true"));
    }

    #[test]
    fn a_page_is_told_its_level_before_it_is_unmuted_and_is_muted_off_air() {
        let deps = TestDeps::new();
        *deps.level.lock().unwrap() = 0.5;
        let engine = Arc::new(Recorder::default());
        let host = WebHost::new(deps.clone(), engine.clone());
        host.sync(&[deck("a", "https://a.example/")], None);
        host.apply_sound(None, true);
        wait("muted off air", || engine.last("live").is_some());
        assert_eq!(engine.heard()[0], "open level 0.5");
        assert_eq!(engine.last("muted").as_deref(), Some("muted true"));

        *deps.level.lock().unwrap() = 0.25;
        host.apply_sound(Some("a"), false);
        wait("unmuted", || engine.last("muted").as_deref() == Some("muted false"));
        let heard = engine.heard();
        let level = heard.iter().position(|t| t == "level 0.25").unwrap();
        let unmuted = heard.iter().position(|t| t == "muted false").unwrap();
        assert!(level < unmuted, "{heard:?}");

        *deps.level.lock().unwrap() = 0.1;
        host.apply_sound(Some("a"), false);
        wait("level while on air", || engine.last("level").as_deref() == Some("level 0.1"));
        // Black, a KV, a Mute or level 0.
        host.apply_sound(Some("a"), true);
        wait("muted on air", || engine.last("muted").as_deref() == Some("muted true"));
        assert_eq!(engine.last("live").as_deref(), Some("live true"));
    }

    #[test]
    fn a_deck_added_without_a_name_is_named_after_its_first_loaded_page() {
        let deps = TestDeps::new();
        let host = WebHost::new(deps.clone(), FakeEngine::new());
        host.sync(&[deck("a", "https://a.example/")], None);
        host.name_from_title("a");
        wait("named", || !deps.names.lock().unwrap().is_empty());
        host.reload("a").unwrap();
        wait("loaded again", || host.inner.lock().unwrap().pages["a"].loaded);
        assert_eq!(
            *deps.names.lock().unwrap(),
            vec![("a".to_string(), "Bridge Page".to_string())]
        );
    }

    #[test]
    fn a_page_is_captured_on_load_and_after_it_left_air() {
        let deps = TestDeps::new();
        let engine = FakeEngine::new();
        *engine.png.lock().unwrap() = Some("AQID".into());
        let host = WebHost::new(deps.clone(), engine);
        let decks = [deck("a", "https://a.example/")];
        host.sync(&decks, Some("a"));
        wait("captured on load", || deps.snapshots.lock().unwrap().len() == 1);
        host.sync(&decks, None);
        std::thread::sleep(LEAVE_SNAPSHOT_DELAY);
        wait("captured after leaving", || {
            deps.snapshots.lock().unwrap().len() == 2
        });
        assert_eq!(deps.snapshots.lock().unwrap()[1], ("a".into(), vec![1, 2, 3]));
    }

    #[test]
    fn a_canvas_change_resizes_the_open_pages() {
        let engine = FakeEngine::new();
        let host = WebHost::new(TestDeps::new(), engine.clone());
        host.sync(&[deck("a", "https://a.example/")], None);
        host.set_canvas(1920, 1080);
        host.set_canvas(1920, 1080);
        assert!(engine.sizes.lock().unwrap().is_empty(), "no change yet");
        host.set_canvas(3840, 2160);
        wait("resized", || {
            engine.sizes.lock().unwrap().get("a") == Some(&(3840, 2160))
        });
    }

    #[test]
    fn a_page_without_a_frame_warns_until_the_frame_arrives() {
        let deps = TestDeps::new();
        let host = WebHost::new(deps, FakeEngine::new());
        host.stall_ms.store(100, Ordering::SeqCst);
        host.sync(&[deck("a", "https://a.example/")], None);
        wait("warned", || host.statuses()[0].warning == Some(STALL_WARNING));
        host.frame_seen("a");
        assert_eq!(host.statuses()[0].warning, None);
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(host.statuses()[0].warning, None, "the watcher ended");
    }

    #[test]
    fn googles_wall_page_is_an_error_that_holds_and_ends_on_the_next_address() {
        let deps = TestDeps::new();
        let host = WebHost::new(deps.clone(), FakeEngine::new());
        host.sync(&[deck("a", "https://a.example/")], Some("a"));
        *deps.live.lock().unwrap() = Some("a".into());
        wait("loaded", || host.inner.lock().unwrap().pages["a"].loaded);
        let at = |url: &str| NavState {
            deck_id: "a".into(),
            url: url.into(),
            title: String::new(),
            can_go_back: false,
            can_go_forward: false,
            loading: true,
            zoom: 1.0,
            cursor: "default".into(),
        };
        host.nav(at("https://www.google.com/sorry/index"));
        assert_eq!(host.statuses()[0].status, "error");
        assert_eq!(deps.holds.load(Ordering::SeqCst), 1);
        host.nav(at("https://www.google.com/search?q=a"));
        assert!(host.statuses()[0].message.is_none());
    }

    #[test]
    fn a_restart_after_a_crash_opens_each_page_where_it_was() {
        let decks = [deck("a", "https://a.example/"), deck("b", "https://b.example/")];
        let before = WebHost::new(TestDeps::new(), FakeEngine::new());
        before.sync(&decks, Some("a"));
        wait("loaded", || before.inner.lock().unwrap().pages["a"].loaded);
        before.nav(NavState {
            deck_id: "a".into(),
            url: "https://a.example/page-2".into(),
            title: String::new(),
            can_go_back: true,
            can_go_forward: false,
            loading: false,
            zoom: 1.0,
            cursor: "default".into(),
        });
        let mut addresses = before.addresses();
        addresses.sort();
        let was = |id: &str, url: &str| (id.to_string(), url.to_string());
        assert_eq!(
            addresses,
            [
                was("a", "https://a.example/page-2"),
                was("b", "https://b.example/")
            ]
        );
        let after = WebHost::new(TestDeps::new(), FakeEngine::new());
        after.reopen_at(addresses);
        after.sync(&decks, Some("a"));
        assert_eq!(after.page_url("a").unwrap(), "https://a.example/page-2");
    }

    #[test]
    fn a_page_is_ready_only_after_load_and_a_frame() {
        let deps = TestDeps::new();
        let host = WebHost::new(deps.clone(), FakeEngine::new());
        host.sync(&[deck("a", "https://a.example/")], None);
        assert!(!host.ready("a"));
        wait("loaded", || host.inner.lock().unwrap().pages["a"].loaded);
        assert!(!host.ready("a"), "loaded alone is not ready");
        host.frame_seen("a");
        assert!(host.ready("a"));
        assert_eq!(host.statuses()[0].status, "ready");
    }

    #[test]
    fn a_killed_helper_holds_the_page_on_air_and_reopens_it() {
        let deps = TestDeps::new();
        let host = WebHost::new(deps.clone(), FakeEngine::new());
        host.sync(&[deck("a", "https://a.example/")], Some("a"));
        *deps.live.lock().unwrap() = Some("a".into());
        wait("loaded", || host.inner.lock().unwrap().pages["a"].loaded);
        host.frame_seen("a");
        host.navigate("a", "https://a.example/other").unwrap();
        host.kill_engine();
        assert!(deps.holds.load(Ordering::SeqCst) >= 1);
        assert_eq!(host.statuses()[0].status, "error");
        assert!(!host.ready("a"));
        wait("helper back", || host.engine_info()["ready"] == json!(true));
        wait("page loading again", || {
            let g = host.inner.lock().unwrap();
            g.pages["a"].loaded && g.pages["a"].failed.is_none()
        });
        assert_eq!(host.page_url("a").unwrap(), "https://a.example/other");
        assert!(!host.ready("a"), "no frame yet after the reopen");
        host.frame_seen("a");
        assert!(host.ready("a"));
    }

    #[test]
    fn a_page_in_a_new_window_is_ready_only_after_a_picture_of_it() {
        let host = WebHost::new(TestDeps::new(), FakeEngine::new());
        host.sync(&[deck("a", "https://a.example/")], None);
        wait("loaded", || host.inner.lock().unwrap().pages["a"].loaded);
        host.frame_seen("a");
        assert!(host.ready("a"));
        // A helper that hung was replaced: no crash was reported in between.
        host.on_engine(PageEvent::Reopened("a".into()));
        assert!(!host.ready("a"), "that was a picture of the old window");
        host.frame_seen("a");
        assert!(host.ready("a"));
    }

    #[test]
    fn pages_follow_the_decks_of_the_event_except_the_one_on_air() {
        let deps = TestDeps::new();
        let host = WebHost::new(deps, FakeEngine::new());
        host.sync(
            &[
                deck("a", "https://a.example/"),
                deck("b", "https://b.example/"),
            ],
            None,
        );
        assert_eq!(host.statuses().len(), 2);
        host.sync(&[], Some("a"));
        let left: Vec<String> = host.statuses().into_iter().map(|s| s.deck_id).collect();
        assert_eq!(
            left,
            vec!["a".to_string()],
            "the page on air stays until it leaves"
        );
        host.sync(&[], None);
        assert!(host.statuses().is_empty());
    }

    #[test]
    fn next_and_prev_send_one_key_down_and_one_key_up_to_the_page() {
        let deps = TestDeps::new();
        let engine = FakeEngine::new();
        let host = WebHost::new(deps, engine.clone());
        host.sync(&[deck("a", "https://a.example/")], Some("a"));
        host.key("a", "ArrowRight");
        host.key("a", "ArrowLeft");
        host.key("nope", "ArrowRight");
        let sent: Vec<(String, String, String)> = engine
            .inputs()
            .into_iter()
            .map(|(id, ev)| {
                (
                    id,
                    ev["type"].as_str().unwrap_or("").to_string(),
                    ev["keyCode"].as_str().unwrap_or("").to_string(),
                )
            })
            .collect();
        let want = |t: &str, k: &str| ("a".to_string(), t.to_string(), k.to_string());
        assert_eq!(
            sent,
            vec![
                want("keyDown", "ArrowRight"),
                want("keyUp", "ArrowRight"),
                want("keyDown", "ArrowLeft"),
                want("keyUp", "ArrowLeft"),
            ]
        );
    }

    #[test]
    fn navigating_a_page_on_air_holds_first() {
        let deps = TestDeps::new();
        let host = WebHost::new(deps.clone(), FakeEngine::new());
        host.sync(&[deck("a", "https://a.example/")], Some("a"));
        *deps.live.lock().unwrap() = Some("a".into());
        host.navigate("a", "https://a.example/next").unwrap();
        assert!(deps.held.load(Ordering::SeqCst));
        assert!(host.navigate("zzz", "https://x.example/").is_err());
    }

    #[test]
    fn interact_lets_the_operator_drive_the_page_on_air_and_ends_with_it() {
        let deps = TestDeps::new();
        let engine = FakeEngine::new();
        let host = WebHost::new(deps.clone(), engine.clone());
        let click = json!({ "kind": "mouse", "type": "mouseDown", "x": 0.5, "y": 0.5, "button": "left", "clickCount": 1 });
        host.sync(&[deck("a", "https://a.example/"), deck("b", "https://b.example/")], None);
        // not on air: input goes through, Interact cannot be turned on
        assert!(host.prepare_input("a", &click));
        assert!(host.set_interact("a", true, "main").unwrap_err().contains("on air"));
        // on air, not frozen: refused until Interact is on
        host.sync(&[deck("a", "https://a.example/")], Some("a"));
        *deps.live.lock().unwrap() = Some("a".into());
        assert!(!host.prepare_input("a", &click));
        host.set_interact("a", true, "prepare-a").unwrap();
        assert!(host.prepare_input("a", &click));
        host.set_interact("a", false, "prepare-a").unwrap();
        assert!(!host.prepare_input("a", &click));
        // frozen: input is allowed without Interact
        deps.frozen.store(true, Ordering::SeqCst);
        assert!(host.prepare_input("a", &click));
        deps.frozen.store(false, Ordering::SeqCst);
        // closing the owner window drops its Interact switch
        host.set_interact("a", true, "prepare-a").unwrap();
        assert!(host.interacting("a"));
        host.release_interact_owner("prepare-a");
        assert!(!host.interacting("a"));
        // the switch ends when the page leaves air
        host.set_interact("a", true, "main").unwrap();
        *deps.live.lock().unwrap() = None;
        host.sync(&[deck("a", "https://a.example/")], None);
        *deps.live.lock().unwrap() = Some("a".into());
        assert!(!host.interacting("a"));
        assert!(host.set_interact("nope", false, "main").is_err(), "no such page");
        assert_eq!(engine.inputs().len(), 3);
    }

    #[test]
    fn sign_out_is_refused_while_a_web_page_is_on_air_and_reloads_when_off_air() {
        let deps = TestDeps::new();
        let host = WebHost::new(deps.clone(), FakeEngine::new());
        host.sync(&[deck("a", "https://a.example/")], None);
        wait("loaded", || host.inner.lock().unwrap().pages["a"].loaded);
        host.frame_seen("a");
        assert!(host.ready("a"));
        *deps.live.lock().unwrap() = Some("a".into());
        assert_eq!(host.sign_out_all().unwrap_err(), SIGN_OUT_LIVE);
        assert!(host.ready("a"));
        *deps.live.lock().unwrap() = None;
        host.sign_out_all().unwrap();
        assert!(!host.ready("a"));
    }

    #[test]
    fn held_acks_waits_for_every_role_and_times_out_when_missing() {
        let acks = Arc::new(HeldAcks::new());
        // An ack before wait does not count.
        acks.ack("w", "hdmi");
        assert!(!acks.wait("w", vec!["hdmi".into()], Duration::from_millis(40)));

        let acks2 = Arc::clone(&acks);
        let t = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(20));
            acks2.ack("w", "hdmi");
            acks2.ack("other", "omt");
            acks2.ack("w", "prepare");
            std::thread::sleep(Duration::from_millis(20));
            acks2.ack("w", "omt");
        });
        assert!(acks.wait(
            "w",
            vec!["hdmi".into(), "omt".into()],
            Duration::from_millis(500)
        ));
        t.join().unwrap();
    }

    #[test]
    fn sign_out_profile_only_blocks_its_own_live_account_and_propagates_errors() {
        let deps = TestDeps::new();
        let engine = FakeEngine::new();
        let host = WebHost::new(deps.clone(), engine.clone());
        let deck_a = json!({ "id": "a", "source": "web", "web": { "url": "https://a.example/", "profile": "acc-a" } });
        let deck_b = json!({ "id": "b", "source": "web", "web": { "url": "https://b.example/", "profile": "acc-b" } });
        host.sync(&[deck_a, deck_b], None);
        wait("both loaded", || {
            let g = host.inner.lock().unwrap();
            g.pages["a"].loaded && g.pages["b"].loaded
        });
        host.frame_seen("a");
        host.frame_seen("b");

        // Deck A (acc-a) is on air: logging out acc-a is refused, acc-b is allowed and A stays ready.
        *deps.live.lock().unwrap() = Some("a".into());
        assert_eq!(host.sign_out_profile("acc-a").unwrap_err(), LOG_OUT_ACCOUNT_LIVE);
        host.sign_out_profile("acc-b").unwrap();
        assert!(host.ready("a"), "other account on air stays untouched");
        assert!(!host.ready("b"), "logged-out account reloads");
        assert_eq!(*engine.signed_out.lock().unwrap(), vec!["acc-b".to_string()]);

        // Failure from helper is propagated, never silently swallowed.
        *engine.sign_out_error.lock().unwrap() = Some("Could not log out.".into());
        assert_eq!(
            host.sign_out_profile("acc-b").unwrap_err(),
            "Could not log out."
        );
    }

    #[test]
    fn closing_login_window_reloads_only_off_air_pages_of_that_profile() {
        let deps = TestDeps::new();
        let engine = FakeEngine::new();
        let host = WebHost::new(deps.clone(), engine.clone());
        let d1 = json!({ "id": "d1", "source": "web", "web": { "url": "https://a.example/", "profile": "acc-a" } });
        let d2 = json!({ "id": "d2", "source": "web", "web": { "url": "https://b.example/", "profile": "acc-a" } });
        host.sync(&[d1, d2], None);
        wait("loaded", || {
            let g = host.inner.lock().unwrap();
            g.pages["d1"].loaded && g.pages["d2"].loaded
        });
        host.frame_seen("d1");
        host.frame_seen("d2");
        assert!(host.ready("d1") && host.ready("d2"));
        *deps.live.lock().unwrap() = Some("d1".into());
        engine.emit_login_closed("acc-a");
        wait("off-air page reloaded after login closed", || {
            deps.statuses
                .lock()
                .unwrap()
                .iter()
                .filter(|s| s.deck_id == "d2" && s.status == "loading")
                .count()
                >= 2
        });
        assert_eq!(
            deps.statuses
                .lock()
                .unwrap()
                .iter()
                .filter(|s| s.deck_id == "d1" && s.status == "loading")
                .count(),
            1,
            "on-air page was not reloaded"
        );
    }

    #[test]
    fn reopen_deck_profile_and_migrate_profile_update_off_air_pages_only() {
        let deps = TestDeps::new();
        let host = WebHost::new(deps.clone(), FakeEngine::new());
        let d1 = json!({ "id": "d1", "source": "web", "web": { "url": "https://a.example/", "profile": "acc-a" } });
        let d2 = json!({ "id": "d2", "source": "web", "web": { "url": "https://b.example/", "profile": "acc-b" } });
        host.sync(&[d1, d2], None);
        wait("loaded", || {
            let g = host.inner.lock().unwrap();
            g.pages["d1"].loaded && g.pages["d2"].loaded
        });
        *deps.live.lock().unwrap() = Some("d1".into());
        assert_eq!(
            host.reopen_deck_profile("d1", "https://a.example/", "acc-b")
                .unwrap_err(),
            CHANGE_ACCOUNT_LIVE
        );
        *deps.live.lock().unwrap() = None;
        host.reopen_deck_profile("d1", "https://a.example/new", "acc-b")
            .unwrap();
        assert_eq!(host.debug()["d1"]["profile"], json!("acc-b"));
        host.migrate_profile_to_default("acc-b");
        assert_eq!(host.debug()["d1"]["profile"], json!("default"));
        assert_eq!(host.debug()["d2"]["profile"], json!("default"));
    }

    #[test]
    fn login_events_reach_the_app_with_their_profile() {
        let deps = TestDeps::new();
        let host = WebHost::new(deps.clone(), FakeEngine::new());
        host.on_engine(PageEvent::LoginFinished("a".into()));
        host.on_engine(PageEvent::LoginName("a".into(), "Test Person".into()));
        host.on_engine(PageEvent::LoginClosed("a".into()));
        host.on_engine(PageEvent::Exited);
        assert_eq!(
            *deps.login_events.lock().unwrap(),
            ["finished a", "named a Test Person", "ended a", "ended -"]
        );
    }

    #[test]
    fn helper_window_focus_stays_with_a_popup_of_a_closed_login_and_ends_with_the_helper() {
        let deps = TestDeps::new();
        let engine = FakeEngine::new();
        let host = WebHost::new(deps.clone(), engine.clone());

        engine.emit_login_focus(true);
        assert!(deps.login_focused.load(Ordering::SeqCst));
        engine.emit_login_closed("default");
        assert!(deps.login_focused.load(Ordering::SeqCst));
        host.on_engine(PageEvent::Exited);
        assert!(!deps.login_focused.load(Ordering::SeqCst));
    }
}
