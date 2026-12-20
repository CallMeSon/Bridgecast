//! Web decks: the operator rules of `src/main/web/web-host.ts` (ready gate, HOLD, status, restart
//! of the page helper), over a page engine.
//!
//! Only the in-memory engine exists so far (`PPT_ENGINE_FAKE=1` under `PPT_OUTPUT_DUMP`); no real
//! page is ever opened, so outside tests a web deck never becomes ready and never goes on air
//! (never black, never desktop). The WebView2 `web-bridge.exe` backend is not ported yet.
//!
//! Locking rule: `WebHost` never calls `WebDeps` while its own lock is held, and `AppState` may
//! call `ready` (host lock only) while it holds its own lock.

pub mod output;

use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;

const NOT_OPEN: &str = "The web page is not open. Reload the deck, then try again.";
const HELPER_STOPPED: &str = "The web page helper stopped.";
/// A page on air waits this long for the outputs to hold their last frame before it navigates.
const HOLD_SETTLE_MS: u64 = 300;
/// The fake helper reports its events this long after a request.
const FAKE_EVENT_MS: u64 = 20;
/// The fake helper comes back this long after it was killed.
const FAKE_RESTART_MS: u64 = 0;

/// What the host needs from the app (Program state, the status broadcast).
pub trait WebDeps: Send + Sync + 'static {
    /// The deck's page is on the output.
    fn live(&self, deck_id: &str) -> bool;
    /// The output is frozen.
    fn frozen(&self) -> bool;
    /// HOLD is on.
    fn held(&self) -> bool;
    /// HOLD the page on air (no-op when nothing web is on air).
    fn hold(&self);
    /// Canvas pixels (the page window size).
    fn canvas(&self) -> (i64, i64);
    /// A page's status changed.
    fn status_changed(&self, s: &PageStatus);
}

#[derive(Clone, Debug, PartialEq)]
pub struct PageStatus {
    pub deck_id: String,
    /// `loading`, `ready` or `error`.
    pub status: &'static str,
    pub message: Option<String>,
}

impl PageStatus {
    pub fn to_value(&self) -> Value {
        let mut v = json!({ "deckId": self.deck_id, "status": self.status });
        if let Some(m) = &self.message {
            v["message"] = json!(m);
        }
        v
    }
}

struct Page {
    /// Last address asked for (a restart reopens there).
    url: String,
    loaded: bool,
    frame_seen: bool,
    failed: Option<String>,
    status: &'static str,
}

impl Page {
    fn new(url: String) -> Self {
        Self {
            url,
            loaded: false,
            frame_seen: false,
            failed: None,
            status: "loading",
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
    /// Decks whose HOLD before navigating still waits for the outputs to pause.
    holding: HashMap<String, ()>,
    closed: bool,
}

/// The in-memory page helper: opens pages instantly, never renders anything. A test kills it.
struct FakeEngine {
    alive: Mutex<bool>,
    /// Bumped by every kill: events of an older helper are dropped.
    epoch: AtomicU64,
    kills: AtomicU64,
}

pub struct WebHost {
    inner: Mutex<Inner>,
    deps: Arc<dyn WebDeps>,
    engine: FakeEngine,
    me: Weak<WebHost>,
}

impl WebHost {
    pub fn new(deps: Arc<dyn WebDeps>) -> Arc<Self> {
        Arc::new_cyclic(|me| Self {
            inner: Mutex::new(Inner {
                pages: HashMap::new(),
                on_air: None,
                holding: HashMap::new(),
                closed: false,
            }),
            deps,
            engine: FakeEngine {
                alive: Mutex::new(true),
                epoch: AtomicU64::new(0),
                kills: AtomicU64::new(0),
            },
            me: me.clone(),
        })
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
        Some(PageStatus {
            deck_id: deck_id.to_string(),
            status,
            message: p.failed.clone(),
        })
    }

    /// Opens pages for the web decks that have none and closes pages of decks no longer listed,
    /// except the one on air (`syncPlan`). Called under the app lock: it only sends status events (a broadcast), never reads app state.
    pub fn sync(&self, decks: &[Value], shown_deck: Option<&str>) {
        let mut events = Vec::new();
        let mut to_open = Vec::new();
        {
            let Ok(mut g) = self.inner.lock() else { return };
            if g.closed {
                return;
            }
            g.on_air = shown_deck.map(ToString::to_string);
            let wanted: Vec<(&str, &str)> = decks
                .iter()
                .filter(|d| d.get("source").and_then(Value::as_str) == Some("web"))
                .filter_map(|d| Some((d.get("id")?.as_str()?, d.get("web")?.get("url")?.as_str()?)))
                .collect();
            let keep: Vec<&str> = wanted.iter().map(|(id, _)| *id).collect();
            let gone: Vec<String> = g
                .pages
                .keys()
                .filter(|id| !keep.contains(&id.as_str()) && Some(id.as_str()) != shown_deck)
                .cloned()
                .collect();
            for id in gone {
                g.pages.remove(&id);
            }
            for (id, url) in wanted {
                if !g.pages.contains_key(id) {
                    let page = Page::new(url.to_string());
                    events.push(PageStatus {
                        deck_id: id.to_string(),
                        status: "loading",
                        message: None,
                    });
                    g.pages.insert(id.to_string(), page);
                    to_open.push(id.to_string());
                }
            }
        }
        // Status events only go through the broadcast, never into the app state.
        self.emit(events);
        for id in to_open {
            self.engine_open(&id);
        }
    }

    /// Fake helper: `navStarted`, then `loaded`, a moment after the request.
    fn engine_open(&self, deck_id: &str) {
        let epoch = self.engine.epoch.load(Ordering::SeqCst);
        let Some(host) = self.this() else { return };
        let deck = deck_id.to_string();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(FAKE_EVENT_MS));
            if host.engine.epoch.load(Ordering::SeqCst) != epoch {
                return;
            }
            host.nav_started(&deck);
            host.loaded(&deck);
        });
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
        let event = {
            let Ok(mut g) = self.inner.lock() else { return };
            let Some(p) = g.pages.get_mut(deck_id) else {
                return;
            };
            p.loaded = true;
            if p.failed.is_some() {
                return;
            }
            Self::refresh(deck_id, p)
        };
        self.emit(event.into_iter().collect());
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
        if self.deps.live(deck_id) {
            self.deps.hold();
        }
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

    /// An app window received a captured frame of the page (ready gate).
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
            Self::refresh(deck_id, p)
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
            .map(|(id, p)| PageStatus {
                deck_id: id.clone(),
                status: p.status,
                message: p.failed.clone(),
            })
            .collect();
        out.sort_by(|a, b| a.deck_id.cmp(&b.deck_id));
        out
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
        if !self.deps.live(deck_id) || self.deps.frozen() || self.deps.held() {
            return;
        }
        if let Ok(mut g) = self.inner.lock() {
            g.holding.insert(deck_id.to_string(), ());
        }
        self.deps.hold();
        std::thread::sleep(Duration::from_millis(HOLD_SETTLE_MS));
        if let Ok(mut g) = self.inner.lock() {
            g.holding.remove(deck_id);
        }
    }

    pub fn reload(&self, deck_id: &str) -> Result<(), String> {
        let url = self.page_url(deck_id)?;
        self.hold_first(deck_id);
        self.page_url(deck_id)?;
        self.guard()?;
        self.engine_open_url(deck_id, url);
        Ok(())
    }

    pub fn navigate(&self, deck_id: &str, url: &str) -> Result<(), String> {
        self.page_url(deck_id)?;
        self.hold_first(deck_id);
        self.page_url(deck_id)?;
        self.guard()?;
        self.engine_open_url(deck_id, url.to_string());
        Ok(())
    }

    fn engine_open_url(&self, deck_id: &str, url: String) {
        if let Ok(mut g) = self.inner.lock()
            && let Some(p) = g.pages.get_mut(deck_id)
        {
            p.url = url;
        }
        self.engine_open(deck_id);
    }

    fn guard(&self) -> Result<(), String> {
        if self.engine.alive.lock().is_ok_and(|a| *a) {
            Ok(())
        } else {
            Err(HELPER_STOPPED.to_string())
        }
    }

    /// Stops a load in progress. Allowed on air: it only ends a load.
    pub fn stop(&self, deck_id: &str) -> Result<(), String> {
        self.page_url(deck_id).map(|_| ())
    }

    /// The helper process died: every page stops (HOLD while one is on air), a new helper starts
    /// in the background and reopens every page at its last address.
    pub fn kill_engine(&self) {
        if let Ok(mut a) = self.engine.alive.lock() {
            *a = false;
        }
        self.engine.epoch.fetch_add(1, Ordering::SeqCst);
        self.engine.kills.fetch_add(1, Ordering::SeqCst);
        let decks: Vec<String> = self
            .inner
            .lock()
            .map(|g| g.pages.keys().cloned().collect())
            .unwrap_or_default();
        for id in &decks {
            self.crashed(id, HELPER_STOPPED);
        }
        let Some(host) = self.this() else { return };
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(FAKE_RESTART_MS));
            if host.inner.lock().is_ok_and(|g| g.closed) {
                return;
            }
            if let Ok(mut a) = host.engine.alive.lock() {
                *a = true;
            }
            let reopen: Vec<String> = host
                .inner
                .lock()
                .map(|g| g.pages.keys().cloned().collect())
                .unwrap_or_default();
            for id in reopen {
                // The helper reports the new document at once, the load a moment later.
                host.nav_started(&id);
                host.engine_open(&id);
            }
        });
    }

    /// `{ ready, kills }` of the page helper (tests).
    pub fn engine_info(&self) -> Value {
        json!({
            "ready": self.engine.alive.lock().is_ok_and(|a| *a),
            "kills": self.engine.kills.load(Ordering::SeqCst)
        })
    }

    /// Page state per deck (`PPT_OUTPUT_DUMP`).
    pub fn debug(&self) -> Value {
        let pages: Vec<(String, &'static str, bool, String)> = self
            .inner
            .lock()
            .map(|g| {
                g.pages
                    .iter()
                    .map(|(id, p)| (id.clone(), p.status, p.frame_seen, p.url.clone()))
                    .collect()
            })
            .unwrap_or_default();
        let (w, h) = self.deps.canvas();
        let held = self.deps.held();
        let mut out = serde_json::Map::new();
        for (id, status, frame_seen, url) in pages {
            out.insert(
                id.clone(),
                json!({
                    "status": status,
                    "webHold": self.deps.live(&id) && held,
                    "windowOpen": false,
                    "frameSeen": frame_seen,
                    "contentSize": [w, h],
                    "sizeOk": true,
                    "url": url
                }),
            );
        }
        Value::Object(out)
    }

    /// Quit: every page goes.
    pub fn shutdown(&self) {
        if let Ok(mut g) = self.inner.lock() {
            g.closed = true;
            g.pages.clear();
        }
        self.engine.epoch.fetch_add(1, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    struct TestDeps {
        live: Mutex<Option<String>>,
        held: AtomicBool,
        holds: AtomicU64,
        statuses: Mutex<Vec<PageStatus>>,
    }

    impl TestDeps {
        fn new() -> Arc<Self> {
            Arc::new(Self {
                live: Mutex::new(None),
                held: AtomicBool::new(false),
                holds: AtomicU64::new(0),
                statuses: Mutex::new(Vec::new()),
            })
        }
    }

    impl WebDeps for TestDeps {
        fn live(&self, deck_id: &str) -> bool {
            self.live.lock().unwrap().as_deref() == Some(deck_id)
        }
        fn frozen(&self) -> bool {
            false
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
        fn status_changed(&self, s: &PageStatus) {
            self.statuses.lock().unwrap().push(s.clone());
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

    #[test]
    fn a_page_is_ready_only_after_load_and_a_frame() {
        let deps = TestDeps::new();
        let host = WebHost::new(deps.clone());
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
        let host = WebHost::new(deps.clone());
        host.sync(&[deck("a", "https://a.example/")], Some("a"));
        *deps.live.lock().unwrap() = Some("a".into());
        wait("loaded", || host.inner.lock().unwrap().pages["a"].loaded);
        host.frame_seen("a");
        host.navigate("a", "https://a.example/other").unwrap();
        host.kill_engine();
        assert_eq!(deps.holds.load(Ordering::SeqCst) >= 1, true);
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
    fn pages_follow_the_decks_of_the_event_except_the_one_on_air() {
        let deps = TestDeps::new();
        let host = WebHost::new(deps);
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
    fn navigating_a_page_on_air_holds_first() {
        let deps = TestDeps::new();
        let host = WebHost::new(deps.clone());
        host.sync(&[deck("a", "https://a.example/")], Some("a"));
        *deps.live.lock().unwrap() = Some("a".into());
        host.navigate("a", "https://a.example/next").unwrap();
        assert!(deps.held.load(Ordering::SeqCst));
        assert!(host.navigate("zzz", "https://x.example/").is_err());
    }
}
