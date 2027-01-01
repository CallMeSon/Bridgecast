//! The presentation clicker: the picked keys step the Program while something is on air and
//! Bridgecast is in the background (port of `src/main/clicker.ts` and the `KeyHookSupervisor` of
//! `src/main/key-hook.ts`; the rules are `clicker-rs`, the port of `src/shared/clicker.ts`).
//!
//! One actor thread owns the claimed shortcuts and the key helper. Other threads only send
//! events and read the last status, so a slow helper never blocks the app.

pub mod hook;
pub mod output;

use hook::{FakeHookControl, KeyHook};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const RESTART_DELAY: Duration = Duration::from_millis(1000);
const PING_EVERY: Duration = Duration::from_millis(1000);
const MAX_RESTARTS: u32 = 3;
const HELPER_PROBLEM: &str = "The key helper could not start. Some apps may still get these keys.";

/// A key a presentation clicker can drive (the table of `CLICKER_KEYS`).
pub struct ClickerKey {
    pub id: &'static str,
    /// Windows virtual-key code (what key-bridge speaks).
    pub vk: u32,
    pub accelerator: &'static str,
    pub label: &'static str,
    /// The Program action it fires: `next`, `prev` or `toggleBlack`.
    pub action: &'static str,
}

pub const CLICKER_KEYS: [ClickerKey; 10] = [
    key("pagedown", 0x22, "PageDown", "PageDown", "next"),
    key("right", 0x27, "Right", "Right", "next"),
    key("down", 0x28, "Down", "Down", "next"),
    key("pageup", 0x21, "PageUp", "PageUp", "prev"),
    key("left", 0x25, "Left", "Left", "prev"),
    key("up", 0x26, "Up", "Up", "prev"),
    key("b", 0x42, "B", "B", "toggleBlack"),
    key("period", 0xbe, ".", ".", "toggleBlack"),
    key("f5", 0x74, "F5", "F5", "toggleBlack"),
    key("escape", 0x1b, "Escape", "Esc", "toggleBlack"),
];

const fn key(
    id: &'static str,
    vk: u32,
    accelerator: &'static str,
    label: &'static str,
    action: &'static str,
) -> ClickerKey {
    ClickerKey {
        id,
        vk,
        accelerator,
        label,
        action,
    }
}

/// What the actor reads from the app each time it syncs.
#[derive(Clone, Debug, Default)]
pub struct Inputs {
    pub enabled: bool,
    pub operator_open: bool,
    /// Any Bridgecast window has focus (it then handles the keys itself).
    pub bridgecast_focused: bool,
    /// A deck is shown on Program (STANDBY is off air).
    pub on_air: bool,
    /// The keys the operator picked.
    pub keys: Vec<String>,
}

pub enum Event {
    /// Something changed (focus, windows, air state, settings): look again. The reply carries
    /// the new status.
    Sync(Option<Sender<Value>>),
    /// A key the hook took.
    Key { generation: u64, vk: u32 },
    /// The helper went away without being asked to.
    HookExit { generation: u64 },
    /// A claimed shortcut was pressed.
    Shortcut(String),
    /// Test hook: runs the callback claimed for an accelerator, as a key press would.
    Press(String, Sender<bool>),
    /// App quit: release only our own keys.
    Shutdown(Sender<()>),
}

/// What the actor needs from the rest of the app (faked in the unit tests).
pub trait ClickerDeps: Send {
    fn inputs(&mut self) -> Inputs;
    /// The same path as the operator window's own Next/Prev.
    fn dispatch(&mut self, action: &str) -> Result<(), String>;
    fn on_change(&mut self, status: &Value);
    fn warn(&mut self, message: &str);
    /// Whether a key hook exists at all on this machine (none in tests unless faked).
    fn has_hook(&self) -> bool;
    fn create_hook(&mut self, generation: u64, events: Sender<Event>) -> Box<dyn KeyHook>;
    /// The globalShortcut path. False when another app keeps the key.
    fn register(&mut self, accelerator: &str, events: Sender<Event>) -> bool;
    fn unregister(&mut self, accelerator: &str);
    fn wayland(&self) -> bool {
        false
    }
}

/// Which Bridgecast windows have focus, plus the test override.
#[derive(Default)]
pub struct Focus {
    focused: Mutex<HashSet<String>>,
    forced: Mutex<Option<bool>>,
}

impl Focus {
    pub fn window(&self, label: &str, on: bool) {
        if let Ok(mut s) = self.focused.lock() {
            if on {
                s.insert(label.to_string());
            } else {
                s.remove(label);
            }
        }
    }

    /// Tests cannot move OS focus reliably: they force what the app reports.
    pub fn force(&self, on: Option<bool>) {
        if let Ok(mut f) = self.forced.lock() {
            *f = on;
        }
    }

    pub fn any(&self) -> bool {
        if let Some(f) = self.forced.lock().ok().and_then(|f| *f) {
            return f;
        }
        self.focused.lock().is_ok_and(|s| !s.is_empty())
    }
}

#[derive(Clone)]
pub struct ClickerHandle {
    tx: Sender<Event>,
    status: Arc<Mutex<Value>>,
    pub focus: Arc<Focus>,
    pub fake_hook: Option<FakeHookControl>,
}

impl ClickerHandle {
    /// Look again; returns at once.
    pub fn sync(&self) {
        let _ = self.tx.send(Event::Sync(None));
    }

    /// Look again and answer with the new status (commands that change a setting).
    pub fn sync_wait(&self) -> Value {
        let (tx, rx) = channel();
        if self.tx.send(Event::Sync(Some(tx))).is_ok()
            && let Ok(v) = rx.recv_timeout(Duration::from_secs(5))
        {
            return v;
        }
        self.status()
    }

    pub fn status(&self) -> Value {
        self.status.lock().map(|s| s.clone()).unwrap_or(Value::Null)
    }

    /// Test hook: presses a claimed shortcut. False when none is claimed for it.
    pub fn press(&self, accelerator: &str) -> bool {
        let (tx, rx) = channel();
        self.tx
            .send(Event::Press(accelerator.to_string(), tx))
            .is_ok()
            && rx.recv_timeout(Duration::from_secs(5)).unwrap_or(false)
    }

    /// Test hook: a key through the fake hook; false when it is not taken.
    pub fn key_hook_press(&self, vk: u32) -> bool {
        self.fake_hook
            .as_ref()
            .is_some_and(|f| hook::fake_press(f, vk))
    }

    /// Waits for the key helper to stop, not for keys held as shortcuts: giving those back needs
    /// the main thread, which stands here at quit. Windows frees them with the process.
    pub fn shutdown(&self) {
        let helper = self.status()["mode"] == "exclusive";
        let (tx, rx) = channel();
        if self.tx.send(Event::Shutdown(tx)).is_ok() && helper {
            let _ = rx.recv_timeout(Duration::from_secs(8));
        }
    }
}

pub struct Clicker<D: ClickerDeps> {
    d: D,
    events: Sender<Event>,
    status_out: Arc<Mutex<Value>>,
    /// Accelerators claimed with the shortcut path.
    claimed: Vec<String>,
    failed: Vec<String>,
    /// The status last sent.
    sent: String,
    // The key hook supervisor.
    wanted_run: bool,
    ready: bool,
    hook_failed: bool,
    hook: Option<(u64, Box<dyn KeyHook>)>,
    generation: u64,
    vks: Vec<u32>,
    restarts: u32,
    launch_at: Option<Instant>,
    ping_at: Option<Instant>,
    resync: bool,
}

pub fn new<D: ClickerDeps + 'static>(
    d: D,
    focus: Arc<Focus>,
    fake_hook: Option<FakeHookControl>,
) -> (Clicker<D>, ClickerHandle, Receiver<Event>) {
    let (tx, rx) = channel();
    let status = Arc::new(Mutex::new(Value::Null));
    let handle = ClickerHandle {
        tx: tx.clone(),
        status: Arc::clone(&status),
        focus,
        fake_hook,
    };
    (
        Clicker {
            d,
            events: tx,
            status_out: status,
            claimed: Vec::new(),
            failed: Vec::new(),
            sent: String::new(),
            wanted_run: false,
            ready: false,
            hook_failed: false,
            hook: None,
            generation: 0,
            vks: Vec::new(),
            restarts: 0,
            launch_at: None,
            ping_at: None,
            resync: false,
        },
        handle,
        rx,
    )
}

impl<D: ClickerDeps> Clicker<D> {
    pub fn run(mut self, rx: Receiver<Event>) {
        self.sync();
        loop {
            let now = Instant::now();
            let next = [self.launch_at, self.ping_at].into_iter().flatten().min();
            let ev = match next {
                None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
                Some(t) => rx.recv_timeout(t.saturating_duration_since(now)),
            };
            match ev {
                Ok(Event::Shutdown(reply)) => {
                    self.dispose();
                    let _ = reply.send(());
                    return;
                }
                Ok(ev) => self.handle(ev),
                Err(RecvTimeoutError::Timeout) => self.timers(),
                Err(RecvTimeoutError::Disconnected) => {
                    self.dispose();
                    return;
                }
            }
            if self.resync {
                self.resync = false;
                self.sync();
            }
        }
    }

    fn handle(&mut self, ev: Event) {
        match ev {
            Event::Sync(reply) => {
                self.sync();
                if let Some(r) = reply {
                    let _ = r.send(self.status_value());
                }
            }
            Event::Key { generation, vk } => {
                if self.hook.as_ref().is_some_and(|(g, _)| *g == generation) {
                    self.hook_key(vk);
                }
            }
            Event::HookExit { generation } => self.lost(generation, "exited"),
            Event::Shortcut(accelerator) => self.shortcut(&accelerator),
            Event::Press(accelerator, reply) => {
                let claimed = self.claimed.contains(&accelerator);
                self.shortcut(&accelerator);
                let _ = reply.send(claimed);
            }
            Event::Shutdown(_) => {}
        }
    }

    fn timers(&mut self) {
        let now = Instant::now();
        if self.launch_at.is_some_and(|t| t <= now) {
            self.launch_at = None;
            self.launch();
        }
        if self.ping_at.is_some_and(|t| t <= now) {
            self.ping_at = Some(now + PING_EVERY);
            let generation = self.hook.as_ref().map(|(g, _)| *g);
            let result = self.hook.as_mut().map(|(_, h)| h.ping());
            if let (Some(g), Some(Err(e))) = (generation, result) {
                self.lost(g, &e);
            }
        }
    }

    // ---- the clicker ----

    fn picked(&self, inputs: &Inputs) -> Vec<&'static ClickerKey> {
        CLICKER_KEYS
            .iter()
            .filter(|k| inputs.keys.iter().any(|id| id == k.id))
            .collect()
    }

    fn wanted(&self, i: &Inputs) -> bool {
        clicker_rs::port::should_register_clicker(json!({
            "enabled": i.enabled,
            "operatorOpen": i.operator_open,
            "bridgecastFocused": i.bridgecast_focused,
            "onAir": i.on_air
        })) == Ok(Value::Bool(true))
    }

    fn status_for(&self, i: &Inputs) -> Value {
        let hook_ready = self.d.has_hook() && self.ready;
        let active = if hook_ready {
            self.wanted(i) && !self.picked(i).is_empty()
        } else {
            !self.claimed.is_empty()
        };
        json!({
            "enabled": i.enabled,
            "active": active,
            "failed": self.failed,
            "wayland": self.d.wayland(),
            "onAir": i.on_air,
            "keys": i.keys,
            "mode": if hook_ready { "exclusive" } else { "shortcut" },
            "problem": if self.hook_failed { json!(HELPER_PROBLEM) } else { Value::Null }
        })
    }

    fn status_value(&mut self) -> Value {
        let i = self.d.inputs();
        self.status_for(&i)
    }

    fn sync(&mut self) {
        let i = self.d.inputs();
        if self.d.has_hook() {
            self.hook_run(i.enabled && i.operator_open);
        }
        let want = self.wanted(&i);
        let picked = self.picked(&i);
        if self.d.has_hook() {
            let vks: Vec<u32> = if want {
                picked.iter().map(|k| k.vk).collect()
            } else {
                Vec::new()
            };
            self.hook_take(vks);
        }
        if want && !(self.d.has_hook() && self.ready) {
            self.claim(&picked);
        } else {
            self.release();
        }
        let status = self.status_for(&i);
        if let Ok(mut s) = self.status_out.lock() {
            *s = status.clone();
        }
        let text = status.to_string();
        if text == self.sent {
            return;
        }
        self.sent = text;
        self.d.on_change(&status);
    }

    fn dispose(&mut self) {
        self.release();
        self.hook_run(false);
    }

    /// A key the hook took. Late ones (focus or air changed meanwhile) do nothing.
    fn hook_key(&mut self, vk: u32) {
        let i = self.d.inputs();
        if let Some(k) = self.picked(&i).into_iter().find(|k| k.vk == vk)
            && self.wanted(&i)
        {
            self.step(k);
        }
    }

    fn shortcut(&mut self, accelerator: &str) {
        // A press can land between a state change and the next sync(): same gate as hook_key.
        let i = self.d.inputs();
        if let Some(k) = self
            .picked(&i)
            .into_iter()
            .find(|k| k.accelerator == accelerator)
            && self.claimed.iter().any(|a| a == accelerator)
            && self.wanted(&i)
        {
            self.step(k);
        }
    }

    fn claim(&mut self, keys: &[&'static ClickerKey]) {
        let mut failed: Vec<String> = Vec::new();
        for accelerator in self.claimed.clone() {
            if !keys.iter().any(|k| k.accelerator == accelerator) {
                self.unclaim(&accelerator);
            }
        }
        for k in keys {
            if self.claimed.iter().any(|a| a == k.accelerator) {
                continue;
            }
            if self.d.register(k.accelerator, self.events.clone()) {
                self.claimed.push(k.accelerator.to_string());
            } else {
                failed.push(k.label.to_string());
            }
        }
        if !failed.is_empty() && failed.join(",") != self.failed.join(",") {
            self.d.warn(&format!(
                "[clicker] keys kept by another app or the system: {}",
                failed.join(", ")
            ));
        }
        self.failed = failed;
    }

    fn step(&mut self, k: &ClickerKey) {
        if let Err(e) = self.d.dispatch(k.action) {
            self.d.warn(&format!(
                "[clicker] {} could not step the Program: {e}",
                k.label
            ));
        }
    }

    fn release(&mut self) {
        for accelerator in self.claimed.clone() {
            self.unclaim(&accelerator);
        }
        self.failed.clear();
    }

    fn unclaim(&mut self, accelerator: &str) {
        self.d.unregister(accelerator);
        self.claimed.retain(|a| a != accelerator);
    }

    // ---- the key hook supervisor ----
    // Keeps one key helper alive while wanted: pings it, restarts it after an exit or a hang,
    // and gives up after three restarts (until `run(false)`, then `run(true)`).

    fn hook_run(&mut self, on: bool) {
        if on == self.wanted_run {
            return;
        }
        self.wanted_run = on;
        if on {
            self.restarts = 0;
            self.launch_at = Some(Instant::now());
            return;
        }
        self.launch_at = None;
        self.drop_hook();
        self.ready = false;
        self.hook_failed = false;
    }

    /// Remembered, and sent again to a restarted helper.
    fn hook_take(&mut self, vks: Vec<u32>) {
        if vks == self.vks {
            return;
        }
        self.vks = vks;
        if !self.ready {
            return;
        }
        let vks = self.vks.clone();
        if let Some((g, h)) = self.hook.as_mut()
            && let Err(e) = h.set(&vks)
        {
            let g = *g;
            self.lost(g, &e);
        }
    }

    fn launch(&mut self) {
        if !self.wanted_run {
            return;
        }
        self.generation += 1;
        let g = self.generation;
        let hook = self.d.create_hook(g, self.events.clone());
        self.hook = Some((g, hook));
        let vks = self.vks.clone();
        let result = match self.hook.as_mut() {
            Some((_, h)) => h.start().and_then(|()| h.set(&vks)),
            None => return,
        };
        match result {
            Ok(()) => {
                self.ready = true;
                self.ping_at = Some(Instant::now() + PING_EVERY);
                self.resync = true;
            }
            Err(e) => self.lost(g, &e),
        }
    }

    fn drop_hook(&mut self) {
        self.ping_at = None;
        if let Some((_, mut h)) = self.hook.take() {
            h.stop();
        }
    }

    fn lost(&mut self, generation: u64, reason: &str) {
        if self.hook.as_ref().map(|(g, _)| *g) != Some(generation) {
            return;
        }
        self.d.warn(&format!("[clicker] key helper lost: {reason}"));
        self.drop_hook();
        let was_ready = self.ready;
        self.ready = false;
        if self.restarts < MAX_RESTARTS {
            self.restarts += 1;
            self.launch_at = Some(Instant::now() + RESTART_DELAY);
        } else {
            self.hook_failed = true;
        }
        if was_ready || self.hook_failed {
            self.resync = true;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    #[derive(Default)]
    struct World {
        inputs: Mutex<Inputs>,
        dispatched: Mutex<Vec<String>>,
        statuses: Mutex<Vec<Value>>,
        registered: Mutex<Vec<String>>,
        refuse: Mutex<Vec<String>>,
        starts: AtomicUsize,
        hook_taken: Mutex<Vec<u32>>,
        hook_missing: AtomicBool,
        hook_dies: AtomicBool,
    }

    struct Hook(Arc<World>);
    impl KeyHook for Hook {
        fn start(&mut self) -> Result<(), String> {
            self.0.starts.fetch_add(1, Ordering::SeqCst);
            if self.0.hook_missing.load(Ordering::SeqCst) {
                Err("missing".into())
            } else {
                Ok(())
            }
        }
        fn set(&mut self, vks: &[u32]) -> Result<(), String> {
            *self.0.hook_taken.lock().unwrap() = vks.to_vec();
            Ok(())
        }
        fn ping(&mut self) -> Result<(), String> {
            if self.0.hook_dies.load(Ordering::SeqCst) {
                Err("hung".into())
            } else {
                Ok(())
            }
        }
        fn stop(&mut self) {
            self.0.hook_taken.lock().unwrap().clear();
        }
    }

    struct Deps {
        w: Arc<World>,
        has_hook: bool,
    }
    impl ClickerDeps for Deps {
        fn inputs(&mut self) -> Inputs {
            self.w.inputs.lock().unwrap().clone()
        }
        fn dispatch(&mut self, action: &str) -> Result<(), String> {
            self.w.dispatched.lock().unwrap().push(action.into());
            Ok(())
        }
        fn on_change(&mut self, status: &Value) {
            self.w.statuses.lock().unwrap().push(status.clone());
        }
        fn warn(&mut self, _: &str) {}
        fn has_hook(&self) -> bool {
            self.has_hook
        }
        fn create_hook(&mut self, _: u64, _: Sender<Event>) -> Box<dyn KeyHook> {
            Box::new(Hook(Arc::clone(&self.w)))
        }
        fn register(&mut self, a: &str, _: Sender<Event>) -> bool {
            if self.w.refuse.lock().unwrap().iter().any(|r| r == a) {
                return false;
            }
            self.w.registered.lock().unwrap().push(a.into());
            true
        }
        fn unregister(&mut self, a: &str) {
            self.w.registered.lock().unwrap().retain(|x| x != a);
        }
    }

    fn start(has_hook: bool, inputs: Inputs) -> (Arc<World>, ClickerHandle) {
        let w = Arc::new(World::default());
        *w.inputs.lock().unwrap() = inputs;
        let (actor, handle, rx) = new(
            Deps {
                w: Arc::clone(&w),
                has_hook,
            },
            Arc::new(Focus::default()),
            None,
        );
        std::thread::spawn(move || actor.run(rx));
        handle.sync_wait();
        (w, handle)
    }

    fn live() -> Inputs {
        Inputs {
            enabled: true,
            operator_open: true,
            bridgecast_focused: false,
            on_air: true,
            keys: vec!["pagedown".into(), "pageup".into()],
        }
    }

    #[test]
    fn claims_keys_only_in_the_background_on_air_and_a_press_steps() {
        let (w, h) = start(false, live());
        assert_eq!(*w.registered.lock().unwrap(), ["PageDown", "PageUp"]);
        assert!(h.press("PageDown"));
        assert_eq!(*w.dispatched.lock().unwrap(), ["next"]);
        // Focus again: released, and a late press does nothing.
        w.inputs.lock().unwrap().bridgecast_focused = true;
        let st = h.sync_wait();
        assert!(w.registered.lock().unwrap().is_empty());
        assert_eq!(st["active"], json!(false));
        assert!(!h.press("PageDown"));
    }

    #[test]
    fn login_window_focus_counts_as_bridgecast_focus() {
        let focus = Focus::default();
        assert!(!focus.any());
        focus.window("web-login", true);
        assert!(focus.any(), "focused login window keeps clicker keys released");
        focus.window("web-login", false);
        assert!(!focus.any(), "losing login window focus allows background clicker again");
    }

    #[test]
    fn keys_another_app_keeps_are_reported_by_label() {
        let mut i = live();
        i.keys = vec!["escape".into(), "pagedown".into()];
        let w = Arc::new(World::default());
        w.refuse.lock().unwrap().push("Escape".into());
        *w.inputs.lock().unwrap() = i;
        let (actor, handle, rx) = new(
            Deps {
                w: Arc::clone(&w),
                has_hook: false,
            },
            Arc::new(Focus::default()),
            None,
        );
        std::thread::spawn(move || actor.run(rx));
        let st = handle.sync_wait();
        assert_eq!(st["failed"], json!(["Esc"]));
        assert_eq!(st["active"], json!(true));
    }

    #[test]
    fn a_ready_hook_takes_the_keys_and_shortcuts_stay_unused() {
        let (w, h) = start(true, live());
        let mut st = h.status();
        for _ in 0..50 {
            if st["mode"] == json!("exclusive") {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
            st = h.sync_wait();
        }
        assert_eq!(st["mode"], json!("exclusive"));
        assert_eq!(st["active"], json!(true));
        assert_eq!(*w.hook_taken.lock().unwrap(), [0x22, 0x21]);
        assert!(w.registered.lock().unwrap().is_empty());
        // Off air: nothing is taken any more.
        w.inputs.lock().unwrap().on_air = false;
        h.sync_wait();
        assert!(w.hook_taken.lock().unwrap().is_empty());
    }

    #[test]
    fn a_missing_helper_falls_back_to_shortcuts_after_three_restarts() {
        let w = Arc::new(World::default());
        w.hook_missing.store(true, Ordering::SeqCst);
        *w.inputs.lock().unwrap() = live();
        let (actor, handle, rx) = new(
            Deps {
                w: Arc::clone(&w),
                has_hook: true,
            },
            Arc::new(Focus::default()),
            None,
        );
        std::thread::spawn(move || actor.run(rx));
        let mut st = handle.sync_wait();
        for _ in 0..80 {
            if !st["problem"].is_null() {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
            st = handle.sync_wait();
        }
        assert_eq!(st["problem"], json!(HELPER_PROBLEM));
        assert_eq!(st["mode"], json!("shortcut"));
        assert_eq!(st["active"], json!(true));
        // One launch plus three restarts.
        assert_eq!(w.starts.load(Ordering::SeqCst), 4);
    }
}
