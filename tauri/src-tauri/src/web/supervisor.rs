//! Keeps the web-bridge helper alive (port of `web-engine-supervisor.ts`): pings it, and when it
//! hangs or dies it holds the pages on air, starts a new helper in the background and reopens
//! every page at its last address. After `max_failures` restarts in a short time it gives up: the
//! pages show an error and keep their last picture, never black, never desktop, until Reload or a
//! new address starts it again.
//!
//! It is itself the `PageEngine` the host uses, so the host keeps one stable reference while the
//! helper process behind it is replaced.

use super::engine::{EventSink, LoginOptions, OpenOptions, Opened, PageEngine, PageEvent};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, Weak};
use std::thread;
use std::time::{Duration, Instant};

/// Copy for the operator when the helper has been restarted too many times.
pub const WEB_ENGINE_FALLBACK: &str = "The web page helper keeps stopping, so this page is showing its last picture. Press Reload to try again.";

pub struct SupervisorOptions {
    /// Starts a fresh helper (a new `BridgeEngine`).
    pub create: Box<dyn Fn() -> Arc<dyn PageEngine> + Send + Sync>,
    /// HOLD the deck on air (the supervisor only knows deck ids).
    pub on_hold: Box<dyn Fn(&str) + Send + Sync>,
    /// Too many failures, or a helper that cannot start at all.
    pub on_fallback: Box<dyn Fn(&str) + Send + Sync>,
    pub ping: Duration,
    /// Give up after this many helper restarts.
    pub max_failures: u32,
    /// The count starts again once the helper has answered pings for this long.
    pub healthy_after: Duration,
    /// The text of a start failure (`BridgeEngine`'s), which gives up at once.
    pub start_failure: &'static str,
}

struct OpenPage {
    options: OpenOptions,
    /// Last address asked for (a navigate updates it, so a restart reopens there).
    url: String,
    /// A new helper refused to open it, so it does not have the page.
    missing: bool,
}

struct Live {
    engine: Arc<dyn PageEngine>,
}

struct Inner {
    opts: SupervisorOptions,
    live: Mutex<Option<Live>>,
    /// Held from the check for a running helper until the new one is in `live`.
    starting: Mutex<()>,
    pages: Mutex<HashMap<String, OpenPage>>,
    sink: Mutex<Option<EventSink>>,
    failures: AtomicU32,
    /// When the helper last died or hung.
    last_trouble: Mutex<Instant>,
    gave_up: AtomicBool,
    generation: AtomicU64,
    stopped: AtomicBool,
    restarting: Mutex<bool>,
    restarted: Condvar,
    heartbeat: AtomicBool,
}

pub struct Supervisor {
    inner: Arc<Inner>,
}

impl Supervisor {
    pub fn new(opts: SupervisorOptions) -> Arc<Self> {
        Arc::new(Self {
            inner: Arc::new(Inner {
                opts,
                live: Mutex::new(None),
                starting: Mutex::new(()),
                pages: Mutex::new(HashMap::new()),
                sink: Mutex::new(None),
                failures: AtomicU32::new(0),
                last_trouble: Mutex::new(Instant::now()),
                gave_up: AtomicBool::new(false),
                generation: AtomicU64::new(0),
                stopped: AtomicBool::new(false),
                restarting: Mutex::new(false),
                restarted: Condvar::new(),
                heartbeat: AtomicBool::new(false),
            }),
        })
    }

    /// True once the supervisor gave up.
    pub fn gave_up(&self) -> bool {
        self.inner.gave_up.load(Ordering::SeqCst)
    }
}

impl Inner {
    fn emit(&self, ev: PageEvent) {
        let sink = self.sink.lock().ok().and_then(|s| s.clone());
        if let Some(s) = sink {
            s(ev);
        }
    }

    fn current(&self) -> Option<Arc<dyn PageEngine>> {
        self.live
            .lock()
            .ok()
            .and_then(|l| l.as_ref().map(|l| Arc::clone(&l.engine)))
    }

    /// The running helper, started on demand. Decks that open at once share one start.
    fn engine(self: &Arc<Self>) -> Result<Arc<dyn PageEngine>, String> {
        let _starting = self.starting.lock();
        if self.stopped.load(Ordering::SeqCst) || self.gave_up.load(Ordering::SeqCst) {
            return Err(WEB_ENGINE_FALLBACK.into());
        }
        if let Some(e) = self.current() {
            return Ok(e);
        }
        Ok(self.start())
    }

    /// Only under `starting`.
    fn start(self: &Arc<Self>) -> Arc<dyn PageEngine> {
        let engine = (self.opts.create)();
        let generation = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let weak = Arc::downgrade(self);
        engine.subscribe(Arc::new(move |ev| {
            let Some(me) = Weak::upgrade(&weak) else { return };
            if me.generation.load(Ordering::SeqCst) != generation {
                return;
            }
            let exited = matches!(ev, PageEvent::Exited);
            me.emit(ev);
            if exited {
                let me = Arc::clone(&me);
                thread::spawn(move || me.restart(false));
            }
        }));
        if let Ok(mut l) = self.live.lock() {
            *l = Some(Live {
                engine: Arc::clone(&engine),
            });
        }
        if !self.heartbeat.swap(true, Ordering::SeqCst) {
            let weak = Arc::downgrade(self);
            let every = self.opts.ping;
            let _ = thread::Builder::new()
                .name("web-heartbeat".into())
                .spawn(move || {
                    loop {
                        thread::sleep(every);
                        let Some(me) = Weak::upgrade(&weak) else { return };
                        if me.stopped.load(Ordering::SeqCst) {
                            return;
                        }
                        me.beat();
                    }
                });
        }
        engine
    }

    /// One heartbeat: an unanswered ping means the helper hangs.
    fn beat(self: &Arc<Self>) {
        if self.restarting.lock().is_ok_and(|r| *r) {
            return;
        }
        let Some(engine) = self.current() else { return };
        if engine.ping().is_err() {
            self.restart(true);
        } else if self
            .last_trouble
            .lock()
            .is_ok_and(|t| t.elapsed() >= self.opts.healthy_after)
        {
            self.failures.store(0, Ordering::SeqCst);
        }
    }

    /// Waits while a replacement helper is coming up.
    fn wait_restart(&self) {
        let Ok(mut r) = self.restarting.lock() else { return };
        while *r {
            r = match self.restarted.wait_timeout(r, Duration::from_secs(120)) {
                Ok((g, _)) => g,
                Err(_) => return,
            };
        }
    }

    /// True when this caller now does the restart; others wait in `wait_restart`.
    fn begin_restart(&self) -> bool {
        let Ok(mut r) = self.restarting.lock() else {
            return false;
        };
        !std::mem::replace(&mut *r, true)
    }

    fn end_restart(&self) {
        if let Ok(mut r) = self.restarting.lock() {
            *r = false;
        }
        self.restarted.notify_all();
    }

    /// The helper hung or died: hold what is on air, replace it, reopen the pages.
    fn restart(self: &Arc<Self>, hung: bool) {
        if self.stopped.load(Ordering::SeqCst)
            || self.gave_up.load(Ordering::SeqCst)
            || !self.begin_restart()
        {
            return;
        }
        if let Ok(mut t) = self.last_trouble.lock() {
            *t = Instant::now();
        }
        if hung {
            let decks: Vec<String> = self
                .pages
                .lock()
                .map(|p| p.keys().cloned().collect())
                .unwrap_or_default();
            for id in &decks {
                (self.opts.on_hold)(id);
            }
        }
        self.drop_helper();
        if !self.stopped.load(Ordering::SeqCst) {
            if self.failures.fetch_add(1, Ordering::SeqCst) + 1 > self.opts.max_failures {
                self.give_up();
            } else {
                self.reopen_pages();
            }
        }
        self.end_restart();
    }

    /// Reload or a new address after giving up: count from zero and start a new helper. True when
    /// it did, so the pages are already loading their latest address.
    fn revive(self: &Arc<Self>) -> bool {
        if !self.gave_up.load(Ordering::SeqCst)
            || self.stopped.load(Ordering::SeqCst)
            || !self.begin_restart()
        {
            return false;
        }
        self.failures.store(0, Ordering::SeqCst);
        if let Ok(mut t) = self.last_trouble.lock() {
            *t = Instant::now();
        }
        self.gave_up.store(false, Ordering::SeqCst);
        self.reopen_pages();
        self.end_restart();
        true
    }

    fn drop_helper(&self) {
        let old = self.live.lock().ok().and_then(|mut l| l.take());
        if let Some(old) = old {
            // Events of the old helper stop counting before it is shut down.
            self.generation.fetch_add(1, Ordering::SeqCst);
            old.engine.shutdown();
        }
    }

    /// Starts a helper and opens every page at its last address.
    fn reopen_pages(self: &Arc<Self>) {
        let Ok(engine) = self.engine() else { return };
        let pages: Vec<(String, OpenOptions)> = self
            .pages
            .lock()
            .map(|p| {
                p.iter()
                    .map(|(id, page)| {
                        (
                            id.clone(),
                            OpenOptions {
                                url: page.url.clone(),
                                ..page.options.clone()
                            },
                        )
                    })
                    .collect()
            })
            .unwrap_or_default();
        for (id, o) in pages {
            let opened = engine.open(&id, &o).is_ok();
            if !opened && (!engine.running() || engine.ping().is_err()) {
                // The new helper did not come up: Reload tries again.
                self.give_up();
                break;
            }
            self.set_missing(&id, !opened);
            // A helper that still answers refused this page only; the others go on.
            self.emit(if opened {
                PageEvent::Reopened(id)
            } else {
                PageEvent::Crashed(id)
            });
        }
    }

    /// The page in the helper that replaced `old` while `old` was opening it.
    fn reopened(&self, deck_id: &str, old: &Arc<dyn PageEngine>) -> Option<Opened> {
        self.wait_restart();
        let new = self.current().filter(|new| !Arc::ptr_eq(new, old))?;
        Some(Opened {
            window_id: new.window_id(deck_id)?,
            audio_pipe: new.audio_pipe(deck_id),
        })
    }

    fn set_missing(&self, deck_id: &str, missing: bool) {
        if let Ok(mut p) = self.pages.lock()
            && let Some(page) = p.get_mut(deck_id)
        {
            page.missing = missing;
        }
    }

    /// Reload or a new address for a page the helper does not have: open it.
    fn open_missing(self: &Arc<Self>, deck_id: &str) -> Option<Result<(), String>> {
        let o = {
            let pages = self.pages.lock().ok()?;
            let page = pages.get(deck_id).filter(|p| p.missing)?;
            OpenOptions {
                url: page.url.clone(),
                ..page.options.clone()
            }
        };
        Some(self.engine().and_then(|e| e.open(deck_id, &o)).map(|_| {
            self.set_missing(deck_id, false);
            self.emit(PageEvent::Reopened(deck_id.to_string()));
        }))
    }

    /// Stop trying and tell the app.
    fn give_up(&self) {
        if self.gave_up.swap(true, Ordering::SeqCst) {
            return;
        }
        self.drop_helper();
        self.emit(PageEvent::GaveUp(WEB_ENGINE_FALLBACK));
        (self.opts.on_fallback)(WEB_ENGINE_FALLBACK);
    }
}

impl PageEngine for Supervisor {
    fn subscribe(&self, sink: EventSink) {
        if let Ok(mut s) = self.inner.sink.lock() {
            *s = Some(sink);
        }
    }

    fn running(&self) -> bool {
        !self.gave_up() && self.inner.current().is_some_and(|e| e.running())
    }

    fn open(&self, deck_id: &str, o: &OpenOptions) -> Result<Opened, String> {
        if let Ok(mut p) = self.inner.pages.lock() {
            p.insert(
                deck_id.to_string(),
                OpenPage {
                    options: o.clone(),
                    url: o.url.clone(),
                    missing: false,
                },
            );
        }
        self.inner.wait_restart();
        let engine = self.inner.engine()?;
        match engine.open(deck_id, o) {
            Ok(r) => Ok(r),
            Err(e) => {
                if let Some(r) = self.inner.reopened(deck_id, &engine) {
                    return Ok(r);
                }
                // A helper that cannot start at all (missing exe, blocked, no DLL) degrades the
                // session the same way three crashes do.
                if e == self.inner.opts.start_failure {
                    self.inner.give_up();
                }
                Err(e)
            }
        }
    }

    fn navigate(&self, deck_id: &str, url: &str) -> Result<(), String> {
        if let Ok(mut p) = self.inner.pages.lock()
            && let Some(page) = p.get_mut(deck_id)
        {
            page.url = url.to_string();
        }
        if self.inner.revive() {
            return Ok(());
        }
        self.inner.wait_restart();
        if let Some(done) = self.inner.open_missing(deck_id) {
            return done;
        }
        self.inner.engine()?.navigate(deck_id, url)
    }

    fn reload(&self, deck_id: &str) -> Result<(), String> {
        if self.inner.revive() {
            return Ok(());
        }
        self.inner.wait_restart();
        if let Some(done) = self.inner.open_missing(deck_id) {
            return done;
        }
        self.inner.engine()?.reload(deck_id)
    }

    fn back(&self, deck_id: &str) -> Result<(), String> {
        self.inner.wait_restart();
        self.inner.engine()?.back(deck_id)
    }

    fn forward(&self, deck_id: &str) -> Result<(), String> {
        self.inner.wait_restart();
        self.inner.engine()?.forward(deck_id)
    }

    fn stop(&self, deck_id: &str) {
        if let Some(e) = self.inner.current() {
            e.stop(deck_id);
        }
    }

    fn set_zoom(&self, deck_id: &str, zoom: f64) -> Result<(), String> {
        if let Ok(mut p) = self.inner.pages.lock()
            && let Some(page) = p.get_mut(deck_id)
        {
            page.options.zoom = zoom;
        }
        self.inner.wait_restart();
        self.inner.engine()?.set_zoom(deck_id, zoom)
    }

    fn resize(&self, deck_id: &str, width: i64, height: i64) -> Result<(), String> {
        if let Ok(mut p) = self.inner.pages.lock()
            && let Some(page) = p.get_mut(deck_id)
        {
            page.options.width = width;
            page.options.height = height;
        }
        self.inner.wait_restart();
        self.inner.engine()?.resize(deck_id, width, height)
    }

    fn input(&self, deck_id: &str, ev: &Value) {
        if let Some(e) = self.inner.current() {
            e.input(deck_id, ev);
        }
    }

    fn snapshot(&self, deck_id: &str) -> Result<Option<String>, String> {
        match self.inner.current() {
            Some(e) => e.snapshot(deck_id),
            None => Ok(None),
        }
    }

    fn set_muted(&self, deck_id: &str, muted: bool) -> Result<(), String> {
        match self.inner.current() {
            Some(e) => e.set_muted(deck_id, muted),
            None => Ok(()),
        }
    }

    fn set_level(&self, deck_id: &str, level: f64) -> Result<(), String> {
        // A restarted helper opens the page at this level again.
        if let Ok(mut p) = self.inner.pages.lock()
            && let Some(page) = p.get_mut(deck_id)
        {
            page.options.level = level;
        }
        match self.inner.current() {
            Some(e) => e.set_level(deck_id, level),
            None => Ok(()),
        }
    }

    fn set_live(&self, deck_id: &str, live: bool) {
        if let Ok(mut p) = self.inner.pages.lock()
            && let Some(page) = p.get_mut(deck_id)
        {
            page.options.live = live;
        }
        if let Some(e) = self.inner.current() {
            e.set_live(deck_id, live);
        }
    }

    fn sign_out(&self, profile: &str) -> Result<(), String> {
        self.inner.wait_restart();
        self.inner.engine()?.sign_out(profile)
    }

    fn open_login(&self, o: &LoginOptions) -> Result<String, String> {
        self.inner.wait_restart();
        self.inner.engine()?.open_login(o)
    }

    fn close_login(&self, profile: &str) {
        if let Some(e) = self.inner.current() {
            e.close_login(profile);
        }
    }

    fn close(&self, deck_id: &str) -> Result<(), String> {
        if let Ok(mut p) = self.inner.pages.lock() {
            p.remove(deck_id);
        }
        match self.inner.current() {
            Some(e) => e.close(deck_id),
            None => Ok(()),
        }
    }

    fn ping(&self) -> Result<(), String> {
        match self.inner.current() {
            Some(e) => e.ping(),
            None => Ok(()),
        }
    }

    fn shutdown(&self) {
        self.inner.stopped.store(true, Ordering::SeqCst);
        if let Ok(mut p) = self.inner.pages.lock() {
            p.clear();
        }
        let old = self.inner.live.lock().ok().and_then(|mut l| l.take());
        self.inner.generation.fetch_add(1, Ordering::SeqCst);
        if let Some(old) = old {
            old.engine.shutdown();
        }
        self.inner.restarted.notify_all();
    }

    fn window_id(&self, deck_id: &str) -> Option<String> {
        self.inner.current().and_then(|e| e.window_id(deck_id))
    }

    fn audio_pipe(&self, deck_id: &str) -> Option<String> {
        self.inner.current().and_then(|e| e.audio_pipe(deck_id))
    }

    fn real(&self) -> bool {
        true
    }

    fn kill(&self) {
        if let Some(e) = self.inner.current() {
            e.kill();
        }
    }

    fn info(&self) -> Value {
        json!({
            "ready": self.running(),
            "restarts": self.inner.failures.load(Ordering::SeqCst),
            "gaveUp": self.gave_up()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    /// A helper that does nothing but answer: tests make it hang or die.
    struct Stub {
        id: usize,
        sink: Mutex<Option<EventSink>>,
        hung: AtomicBool,
        opens: Mutex<Vec<(String, String)>>,
        /// The level each `open` carried.
        levels: Mutex<Vec<f64>>,
        down: AtomicBool,
        /// The first helper fails its `open` of the page "slow" once this is set.
        cut_off: AtomicBool,
    }

    impl Stub {
        fn emit(&self, ev: PageEvent) {
            let s = self.sink.lock().unwrap().clone();
            if let Some(s) = s {
                s(ev);
            }
        }
    }

    impl PageEngine for Stub {
        fn subscribe(&self, sink: EventSink) {
            *self.sink.lock().unwrap() = Some(sink);
        }
        fn running(&self) -> bool {
            !self.down.load(Ordering::SeqCst)
        }
        fn open(&self, deck_id: &str, o: &OpenOptions) -> Result<Opened, String> {
            let mut opens = self.opens.lock().unwrap();
            let first = !opens.iter().any(|(d, _)| d == deck_id);
            opens.push((deck_id.to_string(), o.url.clone()));
            self.levels.lock().unwrap().push(o.level);
            drop(opens);
            if deck_id == "slow" && self.id == 0 {
                while !self.cut_off.load(Ordering::SeqCst) {
                    thread::sleep(Duration::from_millis(5));
                }
                return Err("The web page helper is shutting down.".into());
            }
            // the second helper refuses this page once; it keeps answering
            if deck_id == "broken" && self.id == 1 && first {
                return Err("The web page helper refused the command.".into());
            }
            Ok(Opened {
                window_id: format!("{}{}", 100 + self.id, deck_id.len()),
                audio_pipe: Some(format!("pipe-{}-{deck_id}", self.id)),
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
        fn set_muted(&self, _d: &str, _m: bool) -> Result<(), String> {
            Ok(())
        }
        fn set_level(&self, _d: &str, _l: f64) -> Result<(), String> {
            Ok(())
        }
        fn set_live(&self, _d: &str, _l: bool) {}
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
            if self.hung.load(Ordering::SeqCst) {
                Err("no answer".into())
            } else {
                Ok(())
            }
        }
        fn shutdown(&self) {
            self.down.store(true, Ordering::SeqCst);
        }
        fn window_id(&self, d: &str) -> Option<String> {
            Some(format!("{}{}", 100 + self.id, d.len()))
        }
        fn audio_pipe(&self, d: &str) -> Option<String> {
            Some(format!("pipe-{}-{d}", self.id))
        }
    }

    struct Rig {
        sup: Arc<Supervisor>,
        made: Arc<Mutex<Vec<Arc<Stub>>>>,
        held: Arc<Mutex<Vec<String>>>,
        fallbacks: Arc<AtomicUsize>,
        events: Arc<Mutex<Vec<PageEvent>>>,
    }

    fn rig(max_failures: u32) -> Rig {
        rig_healthy(max_failures, Duration::from_secs(300))
    }

    fn rig_healthy(max_failures: u32, healthy_after: Duration) -> Rig {
        let made: Arc<Mutex<Vec<Arc<Stub>>>> = Arc::new(Mutex::new(Vec::new()));
        let held = Arc::new(Mutex::new(Vec::new()));
        let fallbacks = Arc::new(AtomicUsize::new(0));
        let (m, h, f) = (Arc::clone(&made), Arc::clone(&held), Arc::clone(&fallbacks));
        let sup = Supervisor::new(SupervisorOptions {
            create: Box::new(move || {
                // A real helper takes a moment to start.
                thread::sleep(Duration::from_millis(20));
                let mut made = m.lock().unwrap();
                let s = Arc::new(Stub {
                    id: made.len(),
                    sink: Mutex::new(None),
                    hung: AtomicBool::new(false),
                    opens: Mutex::new(Vec::new()),
                    levels: Mutex::new(Vec::new()),
                    down: AtomicBool::new(false),
                    cut_off: AtomicBool::new(false),
                });
                made.push(Arc::clone(&s));
                s
            }),
            on_hold: Box::new(move |d| h.lock().unwrap().push(d.to_string())),
            on_fallback: Box::new(move |_| {
                f.fetch_add(1, Ordering::SeqCst);
            }),
            ping: Duration::from_millis(30),
            max_failures,
            healthy_after,
            start_failure: "start failed",
        });
        let events = Arc::new(Mutex::new(Vec::new()));
        let e = Arc::clone(&events);
        sup.subscribe(Arc::new(move |ev| e.lock().unwrap().push(ev)));
        Rig {
            sup,
            made,
            held,
            fallbacks,
            events,
        }
    }

    fn opts(url: &str) -> OpenOptions {
        OpenOptions {
            url: url.into(),
            width: 1920,
            height: 1080,
            zoom: 1.0,
            profile: "default".into(),
            live: false,
            x: -5000,
            y: 0,
            level: 1.0,
        }
    }

    fn wait(what: &str, mut f: impl FnMut() -> bool) {
        for _ in 0..200 {
            if f() {
                return;
            }
            thread::sleep(Duration::from_millis(20));
        }
        panic!("timed out: {what}");
    }

    #[test]
    fn a_restarted_helper_opens_the_page_at_the_level_it_was_last_told() {
        let r = rig(3);
        r.sup.open("a", &opts("https://a.example/")).unwrap();
        r.sup.set_level("a", 0.25).unwrap();
        let first = r.made.lock().unwrap()[0].clone();
        first.emit(PageEvent::Exited);
        wait("page reopened", || {
            r.made
                .lock()
                .unwrap()
                .get(1)
                .is_some_and(|s| !s.levels.lock().unwrap().is_empty())
        });
        assert_eq!(*r.made.lock().unwrap()[1].levels.lock().unwrap(), vec![0.25]);
    }

    #[test]
    fn a_helper_that_dies_is_replaced_and_every_page_reopens_at_its_last_address() {
        let r = rig(3);
        r.sup.open("a", &opts("https://a.example/")).unwrap();
        r.sup.open("b", &opts("https://b.example/")).unwrap();
        r.sup.navigate("a", "https://a.example/two").unwrap();
        let first = r.made.lock().unwrap()[0].clone();
        let old_window = r.sup.window_id("a").unwrap();
        first.emit(PageEvent::Exited);
        wait("second helper", || r.made.lock().unwrap().len() == 2);
        wait("pages reopened", || {
            r.made.lock().unwrap()[1].opens.lock().unwrap().len() == 2
        });
        let second = r.made.lock().unwrap()[1].clone();
        let mut opens = second.opens.lock().unwrap().clone();
        opens.sort();
        assert_eq!(
            opens,
            vec![
                ("a".to_string(), "https://a.example/two".to_string()),
                ("b".to_string(), "https://b.example/".to_string())
            ]
        );
        assert_ne!(r.sup.window_id("a").unwrap(), old_window, "the new window is told");
        assert!(r.held.lock().unwrap().is_empty(), "a dead helper is held by the host, not here");
        wait("reopened events", || {
            r.events
                .lock()
                .unwrap()
                .iter()
                .filter(|e| matches!(e, PageEvent::Reopened(_)))
                .count()
                == 2
        });
        assert!(r.events.lock().unwrap().contains(&PageEvent::Exited));
    }

    #[test]
    fn decks_that_open_at_once_share_one_helper_also_after_a_crash() {
        let r = rig(3);
        let open_at_once = |decks: [&str; 4]| {
            let together = std::sync::Barrier::new(decks.len());
            thread::scope(|s| {
                for d in decks {
                    let (sup, together) = (&r.sup, &together);
                    s.spawn(move || {
                        together.wait();
                        sup.open(d, &opts("https://a.example/")).unwrap();
                    });
                }
            });
        };
        let has = |n: usize, d: &str| {
            let helper = r.made.lock().unwrap().get(n).cloned();
            helper.is_some_and(|h| h.opens.lock().unwrap().iter().any(|(id, _)| id == d))
        };
        open_at_once(["a", "b", "c", "d"]);
        assert_eq!(r.made.lock().unwrap().len(), 1, "helpers");
        let first = r.made.lock().unwrap()[0].clone();
        first.emit(PageEvent::Exited);
        wait("the dead helper is dropped", || first.down.load(Ordering::SeqCst));
        open_at_once(["e", "f", "g", "h"]);
        wait("every deck is in the new helper", || {
            ["a", "b", "c", "d", "e", "f", "g", "h"].iter().all(|d| has(1, d))
        });
        assert_eq!(r.made.lock().unwrap().len(), 2, "one helper replaced the dead one");
    }

    #[test]
    fn a_page_that_cannot_reopen_does_not_take_the_others_down() {
        let r = rig(3);
        for id in ["a", "broken", "c"] {
            r.sup.open(id, &opts("https://a.example/")).unwrap();
        }
        let first = r.made.lock().unwrap()[0].clone();
        first.emit(PageEvent::Exited);
        let told = |want: PageEvent| r.events.lock().unwrap().contains(&want);
        wait("settled", || {
            r.sup.gave_up()
                || ["a", "c"]
                    .iter()
                    .all(|d| told(PageEvent::Reopened((*d).into())))
                    && told(PageEvent::Crashed("broken".into()))
        });
        assert!(!r.sup.gave_up() && r.fallbacks.load(Ordering::SeqCst) == 0);
        // the helper does not have that page: Reload opens it instead
        r.sup.reload("broken").unwrap();
        assert!(told(PageEvent::Reopened("broken".into())));
        let second = r.made.lock().unwrap()[1].clone();
        let tries = second.opens.lock().unwrap();
        assert_eq!(tries.iter().filter(|(d, _)| d == "broken").count(), 2);
    }

    #[test]
    fn a_helper_that_stops_answering_holds_the_pages_then_is_replaced() {
        let r = rig(3);
        r.sup.open("a", &opts("https://a.example/")).unwrap();
        r.made.lock().unwrap()[0].hung.store(true, Ordering::SeqCst);
        wait("held", || r.held.lock().unwrap().contains(&"a".to_string()));
        wait("second helper", || r.made.lock().unwrap().len() == 2);
        wait("reopened", || {
            r.made.lock().unwrap()[1].opens.lock().unwrap().len() == 1
        });
        assert!(r.made.lock().unwrap()[0].down.load(Ordering::SeqCst), "the old helper is shut down");
    }

    #[test]
    fn after_three_restarts_it_gives_up_and_pages_stay_closed() {
        let r = rig(3);
        r.sup.open("a", &opts("https://a.example/")).unwrap();
        for n in 1..=3 {
            wait("helper up", || r.made.lock().unwrap().len() == n && r.sup.running());
            wait("page open", || {
                r.made.lock().unwrap()[n - 1].opens.lock().unwrap().len() == 1
            });
            let h = r.made.lock().unwrap()[n - 1].clone();
            h.emit(PageEvent::Exited);
            wait("restarted", || r.made.lock().unwrap().len() == n + 1);
        }
        wait("last page open", || {
            r.made.lock().unwrap()[3].opens.lock().unwrap().len() == 1
        });
        let h = r.made.lock().unwrap()[3].clone();
        h.emit(PageEvent::Exited);
        wait("gave up", || r.sup.gave_up());
        assert_eq!(r.fallbacks.load(Ordering::SeqCst), 1);
        assert_eq!(r.made.lock().unwrap().len(), 4, "no fifth helper");
        assert!(r.sup.open("b", &opts("https://b.example/")).is_err());
        assert!(!r.sup.running());
    }

    /// Lets the newest helper die and waits for what the supervisor does about it.
    fn die(r: &Rig) {
        let n = r.made.lock().unwrap().len();
        wait("page open", || {
            !r.made.lock().unwrap()[n - 1].opens.lock().unwrap().is_empty()
        });
        let h = r.made.lock().unwrap()[n - 1].clone();
        h.emit(PageEvent::Exited);
        wait("replaced or given up", || {
            r.sup.gave_up() || r.made.lock().unwrap().len() == n + 1
        });
    }

    #[test]
    fn failures_hours_apart_do_not_add_up() {
        let r = rig_healthy(3, Duration::from_millis(200));
        r.sup.open("a", &opts("https://a.example/")).unwrap();
        for _ in 0..6 {
            die(&r);
            thread::sleep(Duration::from_millis(400));
        }
        assert!(!r.sup.gave_up());
    }

    #[test]
    fn reload_or_a_new_address_brings_back_a_helper_that_was_given_up() {
        for edit_url in [false, true] {
            let r = rig(1);
            r.sup.open("a", &opts("https://a.example/")).unwrap();
            die(&r);
            die(&r);
            wait("gave up", || r.sup.gave_up());
            let expected = if edit_url {
                r.sup.navigate("a", "https://a.example/new").unwrap();
                "https://a.example/new"
            } else {
                r.sup.reload("a").unwrap();
                "https://a.example/"
            };
            assert!(!r.sup.gave_up());
            assert!(r.sup.running());
            let last = r.made.lock().unwrap().last().unwrap().clone();
            assert_eq!(
                *last.opens.lock().unwrap(),
                vec![("a".to_string(), expected.to_string())]
            );
            // The count started again: one more death is replaced.
            die(&r);
            assert!(!r.sup.gave_up());
        }
    }

    #[test]
    fn a_given_up_page_shows_the_error_and_is_not_ready() {
        let r = rig(1);
        let deps = crate::web::tests::TestDeps::new();
        let host = crate::web::WebHost::new(deps, r.sup.clone());
        host.sync(
            &[json!({ "id": "a", "source": "web", "web": { "url": "https://a.example/" } })],
            None,
        );
        wait("first helper", || r.made.lock().unwrap().len() == 1);
        die(&r);
        // A hang on the last count: the helper is shut down with no page event of its own.
        wait("reopened", || {
            !r.made.lock().unwrap()[1].opens.lock().unwrap().is_empty()
        });
        let h = r.made.lock().unwrap()[1].clone();
        for status in ["loading", "ready"] {
            h.emit(PageEvent::Status {
                deck_id: "a".into(),
                status,
                message: None,
            });
        }
        host.frame_seen("a");
        assert!(host.ready("a"));
        h.hung.store(true, Ordering::SeqCst);
        wait("gave up", || r.sup.gave_up());
        wait("page in error", || !host.ready("a"));
        let status = &host.statuses()[0];
        assert_eq!(status.status, "error");
        assert_eq!(status.message.as_deref(), Some(WEB_ENGINE_FALLBACK));
        assert_eq!(status.warning, Some(WEB_ENGINE_FALLBACK));
    }

    #[test]
    fn a_page_whose_helper_is_replaced_while_it_opens_ends_ready() {
        // The failed `open` returns before, between or after the reports of the new helper.
        for fails_before in 0..3 {
            let r = rig(3);
            let host = crate::web::WebHost::new(crate::web::tests::TestDeps::new(), r.sup.clone());
            host.sync(
                &[json!({ "id": "slow", "source": "web", "web": { "url": "https://a.example/" } })],
                None,
            );
            let opening = |n: usize| {
                let helper = r.made.lock().unwrap().get(n).cloned();
                helper.filter(|h| !h.opens.lock().unwrap().is_empty())
            };
            wait("opening", || opening(0).is_some());
            let first = opening(0).unwrap();
            first.hung.store(true, Ordering::SeqCst);
            wait("reopened", || opening(1).is_some());
            let second = opening(1).unwrap();
            for (n, status) in [Some("loading"), Some("ready"), None].into_iter().enumerate() {
                if n == fails_before {
                    first.cut_off.store(true, Ordering::SeqCst);
                    thread::sleep(Duration::from_millis(100));
                }
                if let Some(status) = status {
                    second.emit(PageEvent::Status {
                        deck_id: "slow".into(),
                        status,
                        message: None,
                    });
                }
            }
            host.frame_seen("slow");
            assert!(host.ready("slow"), "{fails_before}: {:?}", host.statuses());
        }
    }

    #[test]
    fn a_helper_that_cannot_start_gives_up_at_once() {
        let made = Arc::new(AtomicUsize::new(0));
        let fallbacks = Arc::new(AtomicUsize::new(0));
        let (m, f) = (Arc::clone(&made), Arc::clone(&fallbacks));
        struct Dead;
        impl PageEngine for Dead {
            fn subscribe(&self, _s: EventSink) {}
            fn running(&self) -> bool {
                false
            }
            fn open(&self, _d: &str, _o: &OpenOptions) -> Result<Opened, String> {
                Err("start failed".into())
            }
            fn navigate(&self, _d: &str, _u: &str) -> Result<(), String> { Ok(()) }
            fn reload(&self, _d: &str) -> Result<(), String> { Ok(()) }
            fn back(&self, _d: &str) -> Result<(), String> { Ok(()) }
            fn forward(&self, _d: &str) -> Result<(), String> { Ok(()) }
            fn stop(&self, _d: &str) {}
            fn set_zoom(&self, _d: &str, _z: f64) -> Result<(), String> { Ok(()) }
            fn resize(&self, _d: &str, _w: i64, _h: i64) -> Result<(), String> { Ok(()) }
            fn input(&self, _d: &str, _e: &Value) {}
            fn snapshot(&self, _d: &str) -> Result<Option<String>, String> { Ok(None) }
            fn set_muted(&self, _d: &str, _m: bool) -> Result<(), String> { Ok(()) }
            fn set_level(&self, _d: &str, _l: f64) -> Result<(), String> { Ok(()) }
            fn set_live(&self, _d: &str, _l: bool) {}
            fn sign_out(&self, _p: &str) -> Result<(), String> { Ok(()) }
            fn open_login(&self, _o: &LoginOptions) -> Result<String, String> { Ok("login".into()) }
            fn close(&self, _d: &str) -> Result<(), String> { Ok(()) }
            fn ping(&self) -> Result<(), String> { Ok(()) }
            fn shutdown(&self) {}
            fn window_id(&self, _d: &str) -> Option<String> { None }
            fn audio_pipe(&self, _d: &str) -> Option<String> { None }
        }
        let sup = Supervisor::new(SupervisorOptions {
            create: Box::new(move || {
                m.fetch_add(1, Ordering::SeqCst);
                Arc::new(Dead)
            }),
            on_hold: Box::new(|_| {}),
            on_fallback: Box::new(move |_| {
                f.fetch_add(1, Ordering::SeqCst);
            }),
            ping: Duration::from_millis(30),
            max_failures: 3,
            healthy_after: Duration::from_secs(300),
            start_failure: "start failed",
        });
        assert!(sup.open("a", &opts("https://a.example/")).is_err());
        assert!(sup.gave_up());
        assert_eq!(fallbacks.load(Ordering::SeqCst), 1);
        assert_eq!(made.load(Ordering::SeqCst), 1);
    }
}
