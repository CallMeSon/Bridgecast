//! Auto-update state machine (port of `src/main/updater/manager.ts`).
//!
//! Only the state machine and a fake engine exist. The Tauri app has no real update engine yet:
//! it never checks, downloads or installs anything outside tests, and it never touches the
//! installed Electron Bridgecast (the Electron app and this app use different folders and
//! different installers). A real engine needs an owner decision on the feed and the signing key.

use crate::state::AppState;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

const DOWNLOAD_FAILED_MESSAGE: &str = "Download failed. Check your connection and try again.";

/// What an engine found: `(version, notes)`.
pub type Found = (String, String);

pub trait UpdateEngine: Send + Sync {
    fn check(&self) -> Result<Option<Found>, String>;
    fn download(&self, on_progress: &dyn Fn(i64)) -> Result<(), String>;
    fn quit_and_install(&self);
    /// Whether a downloaded update is installed when the app quits normally.
    fn set_install_on_quit(&self, enabled: bool);
}

/// Stands in for a real engine under test: never touches the network or the disk.
pub struct FakeUpdateEngine {
    pub version: String,
    pub notes: String,
}

impl Default for FakeUpdateEngine {
    fn default() -> Self {
        Self {
            version: "99.0.0".into(),
            notes: "## Fake update\n- Nothing to see here".into(),
        }
    }
}

impl UpdateEngine for FakeUpdateEngine {
    fn check(&self) -> Result<Option<Found>, String> {
        std::thread::sleep(std::time::Duration::from_millis(50));
        Ok(Some((self.version.clone(), self.notes.clone())))
    }

    fn download(&self, on_progress: &dyn Fn(i64)) -> Result<(), String> {
        for percent in [25, 50, 100] {
            std::thread::sleep(std::time::Duration::from_millis(20));
            on_progress(percent);
        }
        Ok(())
    }

    fn quit_and_install(&self) {
        println!("[update] fake engine: quitAndInstall()");
    }

    fn set_install_on_quit(&self, enabled: bool) {
        println!("[update] fake engine: setInstallOnQuit({enabled})");
    }
}

/// The app side of the manager.
pub trait UpdateDeps: Send + Sync {
    fn skipped(&self) -> Option<String>;
    fn set_skipped(&self, version: Option<String>);
    fn on_status(&self, status: &Value);
}

struct Inner {
    status: Value,
    installed: bool,
}

pub struct UpdateManager {
    engine: Arc<dyn UpdateEngine>,
    deps: Arc<dyn UpdateDeps>,
    current_version: String,
    inner: Mutex<Inner>,
    on_air: AtomicBool,
}

fn kind(status: &Value) -> &str {
    status["kind"].as_str().unwrap_or("")
}

impl UpdateManager {
    pub fn new(
        engine: Arc<dyn UpdateEngine>,
        deps: Arc<dyn UpdateDeps>,
        current_version: &str,
    ) -> Arc<Self> {
        Arc::new(Self {
            engine,
            deps,
            current_version: current_version.to_string(),
            inner: Mutex::new(Inner {
                status: json!({ "kind": "idle" }),
                installed: false,
            }),
            on_air: AtomicBool::new(false),
        })
    }

    pub fn status(&self) -> Value {
        self.lock().status.clone()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn set(&self, status: Value) {
        self.lock().status = status.clone();
        self.deps.on_status(&status);
    }

    /// The Program changed: a version found during a show starts downloading once it is off air.
    pub fn program_changed(self: &Arc<Self>, program: &Value) {
        let air = !update_rs::port::can_install_now(program.clone()).unwrap_or(false);
        self.on_air.store(air, Ordering::SeqCst);
        self.auto_download();
    }

    fn is_on_air(&self) -> bool {
        self.on_air.load(Ordering::SeqCst)
    }

    /// A manual check (Settings > About) brings a skipped version back; scheduled checks honor the skip.
    pub fn check(self: &Arc<Self>, manual: bool) {
        let current = self.status();
        match kind(&current) {
            "available" => {
                self.auto_download();
                return;
            }
            "downloading" | "ready" => return,
            _ => {}
        }
        // A failed download keeps its version and "Try again" unless this check finds something.
        let failed_download = (kind(&current) == "error").then(|| current.clone());
        if failed_download.is_none() {
            self.set(json!({ "kind": "checking" }));
        }
        let result = match self.engine.check() {
            Ok(r) => r,
            Err(e) => {
                eprintln!("[update] check failed: {e}");
                if failed_download.is_none() {
                    self.set(json!({ "kind": "idle", "checkFailed": true }));
                }
                return;
            }
        };
        let Some((version, notes)) = result else {
            if failed_download.is_none() {
                self.set(json!({ "kind": "idle" }));
            }
            return;
        };
        if failed_download
            .as_ref()
            .is_some_and(|f| f["version"].as_str() == Some(version.as_str()))
        {
            return;
        }
        let prerelease = update_rs::port::is_prerelease(version.clone()).unwrap_or(false);
        let newer = update_rs::port::is_newer_version(version.clone(), self.current_version.clone())
            .unwrap_or(false);
        if prerelease || !newer {
            self.set(json!({ "kind": "idle" }));
            return;
        }
        if self.deps.skipped().as_deref() == Some(version.as_str()) {
            if !manual {
                self.set(json!({ "kind": "idle" }));
                return;
            }
            self.deps.set_skipped(None);
        }
        self.set(json!({ "kind": "available", "version": version, "notes": notes }));
        self.auto_download();
    }

    /// Starts the download of an announced version by itself, but never during a show. It does
    /// not wait for the download to finish.
    pub fn auto_download(self: &Arc<Self>) {
        if kind(&self.status()) != "available" || self.is_on_air() {
            return;
        }
        let me = Arc::clone(self);
        std::thread::spawn(move || me.download());
    }

    pub fn download(self: &Arc<Self>) {
        let start = self.status();
        if kind(&start) != "available" && kind(&start) != "error" {
            return;
        }
        let version = start["version"].clone();
        let notes = start.get("notes").cloned().unwrap_or(Value::Null);
        self.set(json!({
            "kind": "downloading", "version": version, "notes": notes, "percent": 0
        }));
        let me = Arc::clone(self);
        let (v, n) = (version.clone(), notes.clone());
        let result = self.engine.download(&move |percent| {
            me.set(json!({
                "kind": "downloading", "version": v, "notes": n, "percent": percent
            }));
        });
        if let Err(e) = result {
            eprintln!("[update] download failed: {e}");
            self.set(json!({
                "kind": "error", "version": version, "notes": notes,
                "message": DOWNLOAD_FAILED_MESSAGE
            }));
            return;
        }
        self.set(json!({ "kind": "ready", "version": version, "notes": notes }));
    }

    pub fn install(&self) -> bool {
        {
            let mut g = self.lock();
            if g.installed || kind(&g.status) != "ready" || self.is_on_air() {
                return false;
            }
            g.installed = true;
        }
        self.engine.quit_and_install();
        true
    }

    /// Call when the app is quitting: never installs while something is on air.
    pub fn prepare_quit(&self) -> bool {
        let g = self.lock();
        let install = !g.installed && kind(&g.status) == "ready" && !self.is_on_air();
        drop(g);
        self.engine.set_install_on_quit(install);
        install
    }

    /// Skips the announced version, also after it was downloaded: it is then never installed.
    pub fn skip(&self) {
        let status = self.status();
        if kind(&status) != "available" && kind(&status) != "ready" {
            return;
        }
        self.deps
            .set_skipped(status["version"].as_str().map(str::to_string));
        self.set(json!({ "kind": "idle" }));
    }

    /// Checks 15 s from now, then every 6 hours.
    pub fn schedule_checks(self: &Arc<Self>) {
        let me = Arc::clone(self);
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(15));
            loop {
                me.check(false);
                std::thread::sleep(std::time::Duration::from_secs(6 * 60 * 60));
            }
        });
    }
}

struct RealDeps {
    app: AppHandle,
    state: Arc<Mutex<AppState>>,
}

impl UpdateDeps for RealDeps {
    fn skipped(&self) -> Option<String> {
        let st = self.state.lock().ok()?;
        st.settings.get()["updates"]["skippedVersion"]
            .as_str()
            .map(str::to_string)
    }

    fn set_skipped(&self, version: Option<String>) {
        if let Ok(mut st) = self.state.lock() {
            let _ = st.settings.save_updates(json!({ "skippedVersion": version }));
        }
    }

    fn on_status(&self, status: &Value) {
        let _ = self.app.emit("update:status", status);
    }
}

/// The manager, only under test with `PPT_UPDATE_FAKE=1` in a build with the `e2e` feature. A
/// normal build has no engine, so the app reports `unsupported` and shows no update control.
pub fn spawn(app: &AppHandle, state: &Arc<Mutex<AppState>>) -> Option<Arc<UpdateManager>> {
    if !cfg!(feature = "e2e") || std::env::var("PPT_UPDATE_FAKE").as_deref() != Ok("1") {
        return None;
    }
    let deps = Arc::new(RealDeps {
        app: app.clone(),
        state: Arc::clone(state),
    });
    let manager = UpdateManager::new(
        Arc::new(FakeUpdateEngine::default()),
        deps,
        &app.package_info().version.to_string(),
    );
    manager.schedule_checks();
    Some(manager)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Deps {
        skipped: Mutex<Option<String>>,
        seen: Mutex<Vec<String>>,
    }

    impl UpdateDeps for Deps {
        fn skipped(&self) -> Option<String> {
            self.skipped.lock().unwrap().clone()
        }
        fn set_skipped(&self, v: Option<String>) {
            *self.skipped.lock().unwrap() = v;
        }
        fn on_status(&self, s: &Value) {
            self.seen.lock().unwrap().push(kind(s).to_string());
        }
    }

    fn rig() -> (Arc<UpdateManager>, Arc<Deps>) {
        let deps = Arc::new(Deps {
            skipped: Mutex::new(None),
            seen: Mutex::new(Vec::new()),
        });
        let m = UpdateManager::new(Arc::new(FakeUpdateEngine::default()), deps.clone(), "0.1.0");
        (m, deps)
    }

    fn wait_kind(m: &UpdateManager, want: &str) {
        for _ in 0..200 {
            if kind(&m.status()) == want {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        panic!("never {want}: {}", m.status());
    }

    #[test]
    fn a_newer_version_downloads_by_itself_and_installs_off_air() {
        let (m, _) = rig();
        m.check(false);
        wait_kind(&m, "ready");
        assert!(m.install());
        assert!(!m.install(), "installs once");
    }

    #[test]
    fn nothing_downloads_or_installs_while_on_air() {
        let (m, _) = rig();
        m.program_changed(&json!({ "shown": { "deckId": "a" }, "kv": false }));
        m.check(false);
        assert_eq!(kind(&m.status()), "available");
        m.program_changed(&json!({ "shown": null, "kv": false }));
        wait_kind(&m, "ready");
        m.program_changed(&json!({ "shown": { "deckId": "a" }, "kv": false }));
        assert!(!m.install());
        assert!(!m.prepare_quit());
    }

    #[test]
    fn skip_hides_the_version_until_a_manual_check() {
        let (m, deps) = rig();
        m.check(false);
        wait_kind(&m, "ready");
        m.skip();
        assert_eq!(kind(&m.status()), "idle");
        assert_eq!(deps.skipped().as_deref(), Some("99.0.0"));
        m.check(false);
        assert_eq!(kind(&m.status()), "idle");
        m.check(true);
        wait_kind(&m, "ready");
        assert_eq!(deps.skipped(), None);
    }
}
