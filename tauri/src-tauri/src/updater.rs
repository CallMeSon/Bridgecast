//! Auto-update state machine and Tauri updater engine (port of `src/main/updater/manager.ts`
//! and `electron-engine.ts`).
//!
//! Tauri test releases live on GitHub Releases (`CallMeSon/Bridgecast`) as prereleases with the
//! `tauri-v` tag prefix and a `latest-tauri.json` updater manifest (never marked Latest, never
//! carrying `latest.yml` or `latest-linux.yml`), so the installed Electron app never picks them
//! up and Tauri never picks up Electron releases.
//!
//! The signing public key is read from `tauri.conf.json` (`plugins.updater.pubkey`). When empty,
//! updates stay disabled (`unsupported`) with a clear log message and no network traffic.

use crate::state::AppState;
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Runtime};
use tauri_plugin_updater::{Update, UpdaterExt};
use url::Url;

const DOWNLOAD_FAILED_MESSAGE: &str = "Download failed. Check your connection and try again.";
const GITHUB_RELEASES_API: &str = "https://api.github.com";
const GITHUB_REPO: &str = "CallMeSon/Bridgecast";
/// Total limit for the small requests: the releases listing and the `latest-tauri.json` manifest.
/// Never applied to the installer download, which can legitimately take minutes.
const HTTP_TIMEOUT: Duration = Duration::from_secs(15);
/// A download that receives no bytes for this long is dead (connect and each body read).
const STALL_TIMEOUT: Duration = Duration::from_secs(30);
const RELEASES_PAGE_SIZE: usize = 100;
/// 500 releases is far more than this repo will ever hold; a hard cap keeps a bad feed bounded.
const MAX_RELEASE_PAGES: usize = 5;
/// The shipped Electron 0.6.1 reads only `releases?per_page=30`. If more than this many Tauri
/// test releases pile up, its newest stable release can fall off that page and Electron users
/// stop seeing updates. Old `tauri-v*` releases must be deleted before that happens.
pub const TAURI_RELEASES_KEEP: usize = 20;

/// Tag prefix that identifies a Tauri test release on GitHub (`tauri-v0.2.0` or `tauri-v0.2.0-test.1`).
pub const TAURI_TAG_PREFIX: &str = "tauri-v";
/// Static updater manifest asset attached to Tauri releases (distinct from Electron's `latest.yml`).
pub const TAURI_FEED_ASSET: &str = "latest-tauri.json";
/// Message logged when `plugins.updater.pubkey` is empty in `tauri.conf.json`.
pub const NO_PUBKEY_MESSAGE: &str =
    "updates disabled: no public key configured in tauri.conf.json (plugins.updater.pubkey)";

/// What an engine found: `(version, notes)`.
pub type Found = (String, String);

pub trait UpdateEngine: Send + Sync {
    fn check(&self) -> Result<Option<Found>, String>;
    fn download(&self, on_progress: &dyn Fn(i64)) -> Result<(), String>;
    /// Asks the app to quit normally, so every quit cleanup runs. Does not install.
    fn request_quit(&self);
    /// Starts the downloaded installer. On Windows this ends the process, so it must be the last
    /// thing the quit does.
    fn install_now(&self);
}

#[derive(Clone, Debug, Deserialize)]
pub struct GithubAsset {
    pub name: String,
    pub browser_download_url: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct GithubRelease {
    pub tag_name: String,
    pub draft: bool,
    pub prerelease: bool,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub assets: Vec<GithubAsset>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SelectedTauriRelease {
    pub tag: String,
    pub version: String,
    pub feed_url: String,
    pub body: String,
}

fn is_valid_semver(version: &str) -> bool {
    version == "0.0.0"
        || update_rs::port::is_newer_version(version.to_string(), "0.0.0-0".to_string())
            .unwrap_or(false)
}

/// Picks the newest Tauri test prerelease from a GitHub Releases listing.
///
/// Requires `draft == false`, `prerelease == true`, a `tauri-v<semver>` tag, and a
/// `latest-tauri.json` asset with a download URL. Every Electron release (`vX.Y.Z`, stable,
/// `latest.yml` / `latest-linux.yml`) is ignored.
pub fn newest_tauri_release(releases: &[GithubRelease]) -> Option<SelectedTauriRelease> {
    let mut best: Option<SelectedTauriRelease> = None;
    for r in releases {
        if r.draft || !r.prerelease {
            continue;
        }
        let Some(version) = r.tag_name.strip_prefix(TAURI_TAG_PREFIX) else {
            continue;
        };
        if !is_valid_semver(version) {
            continue;
        }
        let Some(asset) = r
            .assets
            .iter()
            .find(|a| a.name == TAURI_FEED_ASSET && !a.browser_download_url.trim().is_empty())
        else {
            continue;
        };
        let is_better = match &best {
            None => true,
            Some(prev) => {
                update_rs::port::is_newer_version(version.to_string(), prev.version.clone())
                    .unwrap_or(false)
            }
        };
        if is_better {
            best = Some(SelectedTauriRelease {
                tag: r.tag_name.clone(),
                version: version.to_string(),
                feed_url: asset.browser_download_url.clone(),
                body: r.body.clone().unwrap_or_default(),
            });
        }
    }
    best
}

/// Warns when so many `tauri-v*` releases exist that Electron 0.6.1 (newest 30 only) could lose
/// sight of its own newest release.
pub fn tauri_release_pile_warning(releases: &[GithubRelease]) -> Option<String> {
    let count = releases
        .iter()
        .filter(|r| r.tag_name.starts_with(TAURI_TAG_PREFIX))
        .count();
    (count > TAURI_RELEASES_KEEP).then(|| {
        format!(
            "{count} tauri-v releases exist (keep at most {TAURI_RELEASES_KEEP}): delete the old ones, \
             or Electron 0.6.1, which reads only the newest 30 releases, can stop seeing its updates"
        )
    })
}

/// Returns the trimmed public key when configured, or `None` when empty/missing.
pub fn configured_pubkey(raw: Option<&str>) -> Option<String> {
    raw.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

/// Real update engine backed by `tauri-plugin-updater` against GitHub test prereleases.
pub struct TauriUpdateEngine<R: Runtime> {
    app: AppHandle<R>,
    pubkey: String,
    api_base: String,
    pending: Mutex<Option<Update>>,
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    check_timeout: Duration,
    stall_timeout: Duration,
    #[cfg(test)]
    dry_run_install: bool,
    #[cfg(test)]
    install_calls: Arc<std::sync::atomic::AtomicUsize>,
}

impl<R: Runtime> TauriUpdateEngine<R> {
    pub fn new(app: AppHandle<R>, pubkey: String, api_base: String) -> Self {
        Self {
            app,
            pubkey,
            api_base,
            pending: Mutex::new(None),
            ready: Mutex::new(None),
            check_timeout: HTTP_TIMEOUT,
            stall_timeout: STALL_TIMEOUT,
            #[cfg(test)]
            dry_run_install: false,
            #[cfg(test)]
            install_calls: Arc::new(std::sync::atomic::AtomicUsize::new(0)),
        }
    }

    /// Reads every page of the releases listing (newest first), up to `MAX_RELEASE_PAGES`.
    async fn fetch_releases(&self) -> Result<Vec<GithubRelease>, String> {
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            // Match tauri-plugin-updater's ring provider without pulling in aws-lc-rs.
            #[allow(deprecated)]
            let _ = rustls::crypto::ring::default_provider().install_default();
        }
        let base = self.api_base.trim_end_matches('/');
        let client = reqwest::Client::builder()
            .timeout(self.check_timeout)
            .user_agent("Bridgecast-Tauri")
            .build()
            .map_err(|e| format!("http client: {e}"))?;
        let mut all = Vec::new();
        for page in 1..=MAX_RELEASE_PAGES {
            let url = format!(
                "{base}/repos/{GITHUB_REPO}/releases?per_page={RELEASES_PAGE_SIZE}&page={page}"
            );
            let resp = client
                .get(&url)
                .header("Accept", "application/vnd.github+json")
                .send()
                .await
                .map_err(|e| format!("github releases: {e}"))?;
            if !resp.status().is_success() {
                return Err(format!("GitHub releases: HTTP {}", resp.status().as_u16()));
            }
            let batch = resp
                .json::<Vec<GithubRelease>>()
                .await
                .map_err(|e| format!("github releases json: {e}"))?;
            let last = batch.len() < RELEASES_PAGE_SIZE;
            all.extend(batch);
            if last {
                break;
            }
        }
        Ok(all)
    }

    /// Runs the installer. On Windows `tauri-plugin-updater` starts it and then calls
    /// `std::process::exit(0)`, so nothing after this call runs: only call it once every quit
    /// cleanup has finished.
    fn run_install(&self) {
        let taken = self.ready.lock().ok().and_then(|mut g| g.take());
        let Some((update, bytes)) = taken else {
            return;
        };
        #[cfg(test)]
        if self.dry_run_install {
            self.install_calls.fetch_add(1, Ordering::SeqCst);
            return;
        }
        if let Err(e) = update.install(bytes) {
            eprintln!("[update] install failed: {e}");
        }
    }
}

impl<R: Runtime> UpdateEngine for TauriUpdateEngine<R> {
    fn check(&self) -> Result<Option<Found>, String> {
        tauri::async_runtime::block_on(async {
            let releases = self.fetch_releases().await?;
            if let Some(warning) = tauri_release_pile_warning(&releases) {
                eprintln!("[update] {warning}");
            }
            let Some(selected) = newest_tauri_release(&releases) else {
                return Ok(None);
            };
            let feed_url =
                Url::parse(&selected.feed_url).map_err(|e| format!("invalid feed url: {e}"))?;
            let stall = self.stall_timeout;
            let updater = self
                .app
                .updater_builder()
                .endpoints(vec![feed_url])
                .map_err(|e| e.to_string())?
                .pubkey(&self.pubkey)
                // Total limit for the manifest request only (the plugin does not pass it on to the
                // download).
                .timeout(self.check_timeout)
                // Applies to the manifest and the download: no connection or no bytes for
                // `stall`, not a cap on the whole transfer.
                .configure_client(move |c| c.connect_timeout(stall).read_timeout(stall))
                .build()
                .map_err(|e| e.to_string())?;
            let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
                return Ok(None);
            };
            // tauri-plugin-updater 2.14.1 builds `Update` with `timeout: None`, so the total
            // limit above never reaches the download. The slow-download unit test pins that: it fails if a
            // plugin upgrade starts applying it.
            let version = update.version.clone();
            let raw_notes = if !selected.body.trim().is_empty() {
                selected.body
            } else {
                update.body.clone().unwrap_or_default()
            };
            let notes = update_rs::port::release_notes_text(raw_notes.clone()).unwrap_or(raw_notes);
            if let Ok(mut slot) = self.pending.lock() {
                *slot = Some(update);
            }
            Ok(Some((version, notes)))
        })
    }

    fn download(&self, on_progress: &dyn Fn(i64)) -> Result<(), String> {
        let update = self
            .pending
            .lock()
            .map_err(|_| "updater lock poisoned".to_string())?
            .clone()
            .ok_or_else(|| "no pending update to download".to_string())?;
        tauri::async_runtime::block_on(async {
            let mut downloaded: u64 = 0;
            let mut last_percent: i64 = -1;
            let result = update
                .download(
                    |chunk_len, content_len| {
                        downloaded = downloaded.saturating_add(chunk_len as u64);
                        if let Some(total) = content_len
                            && total > 0
                        {
                            let pct = ((downloaded as f64 / total as f64) * 100.0)
                                .round()
                                .clamp(0.0, 100.0) as i64;
                            if pct != last_percent {
                                last_percent = pct;
                                on_progress(pct);
                            }
                        }
                    },
                    || on_progress(100),
                )
                .await;
            match result {
                Ok(bytes) => {
                    if let Ok(mut slot) = self.ready.lock() {
                        *slot = Some((update, bytes));
                    }
                    Ok(())
                }
                Err(e) => {
                    if let Ok(mut slot) = self.ready.lock() {
                        *slot = None;
                    }
                    Err(e.to_string())
                }
            }
        })
    }

    fn request_quit(&self) {
        #[cfg(test)]
        if self.dry_run_install {
            return;
        }
        self.app.exit(0);
    }

    fn install_now(&self) {
        self.run_install();
    }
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
        std::thread::sleep(Duration::from_millis(50));
        Ok(Some((self.version.clone(), self.notes.clone())))
    }

    fn download(&self, on_progress: &dyn Fn(i64)) -> Result<(), String> {
        for percent in [25, 50, 100] {
            std::thread::sleep(Duration::from_millis(20));
            on_progress(percent);
        }
        Ok(())
    }

    fn request_quit(&self) {
        println!("[update] fake engine: requestQuit()");
    }

    fn install_now(&self) {
        println!("[update] fake engine: installNow()");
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
    /// The installer runs at the very end of the quit (`finish_quit`), after all cleanup.
    install_on_exit: bool,
}

/// What holds back an update, and the close of the console window.
pub fn program_on_air(program: &Value) -> bool {
    !update_rs::port::can_install_now(program.clone()).unwrap_or(false)
}

pub struct UpdateManager {
    engine: Arc<dyn UpdateEngine>,
    deps: Arc<dyn UpdateDeps>,
    current_version: String,
    allow_prerelease: bool,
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
        Self::new_for_channel(engine, deps, current_version, false)
    }

    pub fn new_for_channel(
        engine: Arc<dyn UpdateEngine>,
        deps: Arc<dyn UpdateDeps>,
        current_version: &str,
        allow_prerelease: bool,
    ) -> Arc<Self> {
        Arc::new(Self {
            engine,
            deps,
            current_version: current_version.to_string(),
            allow_prerelease,
            inner: Mutex::new(Inner {
                status: json!({ "kind": "idle" }),
                installed: false,
                install_on_exit: false,
            }),
            on_air: AtomicBool::new(false),
        })
    }

    pub fn status(&self) -> Value {
        self.lock().status.clone()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn set(&self, status: Value) {
        self.lock().status = status.clone();
        self.deps.on_status(&status);
    }

    /// The Program changed: a version found during a show starts downloading once it is off air.
    pub fn program_changed(self: &Arc<Self>, program: &Value) {
        self.on_air.store(program_on_air(program), Ordering::SeqCst);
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
        let prerelease = !self.allow_prerelease
            && update_rs::port::is_prerelease(version.clone()).unwrap_or(false);
        let newer =
            update_rs::port::is_newer_version(version.clone(), self.current_version.clone())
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

    /// "Restart and install": quits the app normally; the installer starts in `finish_quit`.
    pub fn install(&self) -> bool {
        {
            let mut g = self.lock();
            if g.installed || kind(&g.status) != "ready" || self.is_on_air() {
                return false;
            }
            g.installed = true;
            g.install_on_exit = true;
        }
        self.engine.request_quit();
        true
    }

    /// Call at the start of a quit: decides whether the downloaded update installs at its end.
    /// Never when something is on air. Does not install by itself.
    pub fn prepare_quit(&self) -> bool {
        let mut g = self.lock();
        let install =
            g.install_on_exit || (!g.installed && kind(&g.status) == "ready" && !self.is_on_air());
        g.install_on_exit = install;
        install
    }

    /// Call as the very last step of a quit, after every cleanup (PowerPoint volume, slide show,
    /// helpers, lock file). On Windows the installer ends the process, so nothing runs after it.
    /// Checks the air once more: nothing installs on air.
    pub fn finish_quit(&self) {
        {
            let mut g = self.lock();
            if !g.install_on_exit || self.is_on_air() {
                return;
            }
            g.install_on_exit = false;
            g.installed = true;
        }
        self.engine.install_now();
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
            std::thread::sleep(Duration::from_secs(15));
            loop {
                me.check(false);
                std::thread::sleep(Duration::from_secs(6 * 60 * 60));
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
            let _ = st
                .settings
                .save_updates(json!({ "skippedVersion": version }));
        }
    }

    fn on_status(&self, status: &Value) {
        let _ = self.app.emit("update:status", status);
    }
}

/// Starts the update manager for this run.
///
/// Returns `(manager, disabled_reason)`:
/// - Under `e2e` with `PPT_UPDATE_FAKE=1`: runs the in-memory `FakeUpdateEngine` (never touches
///   the network).
/// - With `BRIDGECAST_NO_UPDATE_CHECK=1` or in a dev build without `custom-protocol`: returns
///   `(None, None)` (updates off, no UI).
/// - Without a configured `plugins.updater.pubkey` in `tauri.conf.json`: logs a clear message and
///   returns `(None, Some(NO_PUBKEY_MESSAGE))` so updates stay off with a clear reason.
/// - When configured: runs `TauriUpdateEngine` against GitHub test prereleases (`tauri-v*` +
///   `latest-tauri.json`); an `e2e` build only against a feed on 127.0.0.1, else `(None, None)`.
pub fn spawn(
    app: &AppHandle,
    state: &Arc<Mutex<AppState>>,
) -> (Option<Arc<UpdateManager>>, Option<String>) {
    let deps = Arc::new(RealDeps {
        app: app.clone(),
        state: Arc::clone(state),
    });
    let version = app.package_info().version.to_string();

    if cfg!(feature = "e2e") && std::env::var("PPT_UPDATE_FAKE").as_deref() == Ok("1") {
        let manager = UpdateManager::new(Arc::new(FakeUpdateEngine::default()), deps, &version);
        manager.schedule_checks();
        return (Some(manager), None);
    }

    if std::env::var("BRIDGECAST_NO_UPDATE_CHECK").as_deref() == Ok("1")
        || !cfg!(feature = "custom-protocol")
    {
        return (None, None);
    }

    // Never contact the internet during automated E2E runs unless explicitly using fake/local feed.
    // Several suites run without PPT_OUTPUT_DUMP, so the e2e build itself counts.
    let under_e2e = cfg!(feature = "e2e") || std::env::var("PPT_OUTPUT_DUMP").is_ok();
    let env_pubkey = if cfg!(feature = "e2e") {
        std::env::var("BRIDGECAST_TAURI_UPDATER_PUBKEY").ok()
    } else {
        None
    };
    let config_pubkey = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|v| v.get("pubkey"))
        .and_then(Value::as_str);

    let Some(pubkey) = configured_pubkey(env_pubkey.as_deref().or(config_pubkey)) else {
        eprintln!("[update] {NO_PUBKEY_MESSAGE}");
        return (None, Some(NO_PUBKEY_MESSAGE.to_string()));
    };

    let api_base = if cfg!(feature = "e2e") {
        std::env::var("BRIDGECAST_TAURI_UPDATER_API")
            .unwrap_or_else(|_| GITHUB_RELEASES_API.to_string())
    } else {
        GITHUB_RELEASES_API.to_string()
    };
    if under_e2e && !api_base.starts_with("http://127.0.0.1") {
        return (None, None);
    }

    let engine = Arc::new(TauriUpdateEngine::new(app.clone(), pubkey, api_base));
    let manager = UpdateManager::new_for_channel(engine, deps, &version, true);
    manager.schedule_checks();
    (Some(manager), None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine as _;
    use ring::rand::SystemRandom;
    use ring::signature::{Ed25519KeyPair, KeyPair};
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::AtomicUsize;

    struct Deps {
        skipped: Mutex<Option<String>>,
        seen: Mutex<Vec<String>>,
    }

    impl Deps {
        fn new() -> Arc<Self> {
            Arc::new(Self {
                skipped: Mutex::new(None),
                seen: Mutex::new(Vec::new()),
            })
        }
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
        let deps = Deps::new();
        let m = UpdateManager::new(Arc::new(FakeUpdateEngine::default()), deps.clone(), "0.1.0");
        (m, deps)
    }

    fn wait_kind(m: &UpdateManager, want: &str) {
        for _ in 0..300 {
            if kind(&m.status()) == want {
                return;
            }
            std::thread::sleep(Duration::from_millis(15));
        }
        panic!("never reached {want}: {}", m.status());
    }

    /// Generates a throwaway Minisign Ed25519 keypair in a temporary directory deleted on drop.
    /// Never writes into the repo and never prints secret key bytes.
    struct ThrowawaySigner {
        _dir: tempfile::TempDir,
        keypair: Ed25519KeyPair,
        key_id: [u8; 8],
        tauri_pubkey: String,
    }

    impl ThrowawaySigner {
        fn generate() -> Self {
            let dir = tempfile::tempdir().expect("temp dir for throwaway signing key");
            let rng = SystemRandom::new();
            let pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).expect("ed25519 keygen");
            std::fs::write(dir.path().join("throwaway.key"), pkcs8.as_ref())
                .expect("write throwaway key");
            let keypair = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).expect("parse keypair");
            let key_id = *b"TESTKEY1";
            let mut pub_bin = Vec::with_capacity(42);
            pub_bin.extend_from_slice(b"Ed");
            pub_bin.extend_from_slice(&key_id);
            pub_bin.extend_from_slice(keypair.public_key().as_ref());
            let pub_b64 = base64::engine::general_purpose::STANDARD.encode(&pub_bin);
            let pub_text = format!("untrusted comment: throwaway test key\n{pub_b64}\n");
            std::fs::write(dir.path().join("throwaway.pub"), &pub_text)
                .expect("write throwaway pub");
            let tauri_pubkey =
                base64::engine::general_purpose::STANDARD.encode(pub_text.as_bytes());
            Self {
                _dir: dir,
                keypair,
                key_id,
                tauri_pubkey,
            }
        }

        /// `version`: the version that the signature names, as the Tauri CLI writes it.
        fn sign(&self, payload: &[u8], version: Option<&str>) -> String {
            let sig = self.keypair.sign(payload);
            let mut sig_bin = Vec::with_capacity(74);
            sig_bin.extend_from_slice(b"Ed");
            sig_bin.extend_from_slice(&self.key_id);
            sig_bin.extend_from_slice(sig.as_ref());
            let sig_b64 = base64::engine::general_purpose::STANDARD.encode(&sig_bin);
            let version = version.map_or(String::new(), |v| format!("\tversion:{v}"));
            let trusted = format!("timestamp:0\tfile:test-installer.exe{version}");
            let mut global_msg = Vec::with_capacity(64 + trusted.len());
            global_msg.extend_from_slice(sig.as_ref());
            global_msg.extend_from_slice(trusted.as_bytes());
            let global_sig = self.keypair.sign(&global_msg);
            let global_b64 = base64::engine::general_purpose::STANDARD.encode(global_sig.as_ref());
            let full_sig = format!(
                "untrusted comment: signature from throwaway test key\n{sig_b64}\ntrusted comment: {trusted}\n{global_b64}\n"
            );
            base64::engine::general_purpose::STANDARD.encode(full_sig.as_bytes())
        }
    }

    struct LocalFeed {
        base_url: String,
        stop: Arc<AtomicBool>,
    }

    impl Drop for LocalFeed {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::SeqCst);
        }
    }

    /// Serves HTTP on 127.0.0.1 from a background thread. `handler` gets the request path and
    /// writes the whole response itself, so a test can send a body slowly or stop halfway.
    fn serve(
        handler: impl Fn(&str, &mut std::net::TcpStream, &AtomicBool) + Send + 'static,
    ) -> LocalFeed {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind 127.0.0.1");
        let port = listener.local_addr().unwrap().port();
        listener.set_nonblocking(true).unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_bg = Arc::clone(&stop);
        std::thread::spawn(move || {
            while !stop_bg.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let _ = stream.set_nonblocking(false);
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                        let mut buf = [0u8; 4096];
                        let n = stream.read(&mut buf).unwrap_or(0);
                        let req = String::from_utf8_lossy(&buf[..n]).to_string();
                        let path = req
                            .lines()
                            .next()
                            .and_then(|l| l.split_whitespace().nth(1))
                            .unwrap_or("")
                            .to_string();
                        handler(&path, &mut stream, &stop_bg);
                        let _ = stream.flush();
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(10));
                    }
                    Err(_) => break,
                }
            }
        });
        LocalFeed {
            base_url: format!("http://127.0.0.1:{port}"),
            stop,
        }
    }

    fn respond(stream: &mut std::net::TcpStream, status: u16, ctype: &str, body: &[u8]) {
        let reason = match status {
            200 => "OK",
            404 => "Not Found",
            _ => "Internal Server Error",
        };
        let hdr = format!(
            "HTTP/1.1 {status} {reason}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        let _ = stream.write_all(hdr.as_bytes());
        let _ = stream.write_all(body);
    }

    /// How the feed delivers the installer.
    #[derive(Clone, Copy)]
    enum Artifact {
        Normal,
        /// `chunk` bytes at a time with `delay` between chunks.
        Slow {
            chunk: usize,
            delay: Duration,
        },
        /// Sends `after` bytes of the promised length, then goes silent.
        Stall {
            after: usize,
        },
    }

    fn start_local_feed(
        version: &str,
        signature: &str,
        artifact_status: u16,
        artifact_body: Vec<u8>,
    ) -> LocalFeed {
        start_feed(
            version,
            signature,
            artifact_status,
            artifact_body,
            Artifact::Normal,
        )
    }

    fn start_feed(
        version: &str,
        signature: &str,
        artifact_status: u16,
        artifact_body: Vec<u8>,
        artifact: Artifact,
    ) -> LocalFeed {
        // The port is only known after bind, so the JSON urls are filled in per request.
        let version = version.to_string();
        let signature = signature.to_string();
        serve(move |path, stream, stop| {
            let host = stream
                .local_addr()
                .map(|a| format!("http://{a}"))
                .unwrap_or_default();
            if path.starts_with("/repos/") {
                let releases = json!([
                    {
                        "tag_name": "v9.9.9",
                        "draft": false,
                        "prerelease": false,
                        "body": "Electron stable release (must be ignored by Tauri)",
                        "assets": [
                            { "name": "latest.yml", "browser_download_url": format!("{host}/electron/latest.yml") }
                        ]
                    },
                    {
                        "tag_name": format!("tauri-v{version}"),
                        "draft": false,
                        "prerelease": true,
                        "body": "### Tauri Test\n- Signed local test release",
                        "assets": [
                            { "name": TAURI_FEED_ASSET, "browser_download_url": format!("{host}/download/{TAURI_FEED_ASSET}") }
                        ]
                    }
                ]);
                respond(
                    stream,
                    200,
                    "application/json",
                    releases.to_string().as_bytes(),
                );
            } else if path.ends_with(TAURI_FEED_ASSET) {
                let platform_entry = json!({
                    "signature": signature,
                    "url": format!("{host}/download/installer.exe")
                });
                let manifest = json!({
                    "version": version,
                    "notes": "Manifest notes",
                    "pub_date": "2026-12-21T00:00:00Z",
                    "platforms": {
                        "windows-x86_64": platform_entry,
                        "windows-x86_64-nsis": platform_entry,
                        "windows-aarch64": platform_entry,
                        "windows-aarch64-nsis": platform_entry,
                        "linux-x86_64": platform_entry,
                        "darwin-aarch64": platform_entry,
                        "darwin-x86_64": platform_entry
                    }
                });
                respond(
                    stream,
                    200,
                    "application/json",
                    manifest.to_string().as_bytes(),
                );
            } else if path.ends_with("installer.exe") {
                match artifact {
                    Artifact::Normal => respond(
                        stream,
                        artifact_status,
                        "application/octet-stream",
                        &artifact_body,
                    ),
                    Artifact::Slow { chunk, delay } => {
                        let hdr = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            artifact_body.len()
                        );
                        let _ = stream.write_all(hdr.as_bytes());
                        for part in artifact_body.chunks(chunk) {
                            let _ = stream.write_all(part);
                            let _ = stream.flush();
                            std::thread::sleep(delay);
                        }
                    }
                    Artifact::Stall { after } => {
                        let hdr = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            artifact_body.len()
                        );
                        let _ = stream.write_all(hdr.as_bytes());
                        let _ = stream.write_all(&artifact_body[..after.min(artifact_body.len())]);
                        let _ = stream.flush();
                        while !stop.load(Ordering::SeqCst) {
                            std::thread::sleep(Duration::from_millis(20));
                        }
                    }
                }
            } else {
                respond(stream, 404, "text/plain", b"not found");
            }
        })
    }

    fn mock_updater_app() -> tauri::App<tauri::test::MockRuntime> {
        let mut ctx = tauri::test::mock_context(tauri::test::noop_assets());
        // The settings that ship; the engine brings the test's own key.
        let conf: Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("parse tauri.conf.json");
        ctx.config_mut()
            .plugins
            .0
            .insert("updater".into(), conf["plugins"]["updater"].clone());
        tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(ctx)
            .expect("build mock tauri app with updater plugin")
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

    #[test]
    fn tauri_release_selector_ignores_electron_releases_and_picks_newest_tauri_prerelease() {
        let rel = |tag: &str, prerelease: bool, draft: bool, asset: &str| GithubRelease {
            tag_name: tag.into(),
            draft,
            prerelease,
            body: Some(format!("notes for {tag}")),
            assets: vec![GithubAsset {
                name: asset.into(),
                browser_download_url: format!("https://example.invalid/{tag}/{asset}"),
            }],
        };

        // Pure Electron releases are always ignored.
        let electron_only = vec![
            rel("v0.6.1", false, false, "latest.yml"),
            rel("v1.0.0", false, false, "latest-linux.yml"),
            rel("v2.0.0-beta.1", true, false, "latest.yml"),
        ];
        assert_eq!(newest_tauri_release(&electron_only), None);

        // Picks the highest valid non-draft Tauri prerelease carrying latest-tauri.json.
        let mixed = vec![
            rel("v9.9.9", false, false, "latest.yml"),
            rel("tauri-v9.0.0", false, false, TAURI_FEED_ASSET), // not a prerelease -> ignored
            rel("tauri-v8.0.0", true, true, TAURI_FEED_ASSET),   // draft -> ignored
            rel("tauri-v7.0.0", true, false, "latest.yml"),      // wrong feed asset -> ignored
            rel("tauri-v0.2.0-test.1", true, false, TAURI_FEED_ASSET),
            rel("tauri-v0.2.0-test.2", true, false, TAURI_FEED_ASSET),
            rel("tauri-v0.1.9", true, false, TAURI_FEED_ASSET),
        ];
        let picked = newest_tauri_release(&mixed).expect("should pick newest tauri prerelease");
        assert_eq!(picked.tag, "tauri-v0.2.0-test.2");
        assert_eq!(picked.version, "0.2.0-test.2");
    }

    #[test]
    fn unconfigured_pubkey_disables_updates() {
        assert_eq!(configured_pubkey(None), None);
        assert_eq!(configured_pubkey(Some("")), None);
        assert_eq!(configured_pubkey(Some("   \n\t ")), None);
        assert_eq!(
            configured_pubkey(Some("  dW50cnVzdGVk  ")).as_deref(),
            Some("dW50cnVzdGVk")
        );
    }

    #[test]
    fn tauri_installer_identity_and_name_are_separate_from_electron() {
        let tauri_conf: Value = serde_json::from_str(
            &std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tauri.conf.json"))
                .expect("read tauri.conf.json"),
        )
        .expect("parse tauri.conf.json");
        let electron_yml = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../electron-builder.yml"
        ))
        .expect("read electron-builder.yml");

        let tauri_id = tauri_conf["identifier"].as_str().unwrap_or("");
        let tauri_name = tauri_conf["productName"].as_str().unwrap_or("");
        assert_eq!(tauri_id, "com.bridgecast.tauri");
        assert_eq!(tauri_name, "Bridgecast Tauri");
        assert!(electron_yml.contains("appId: com.bridgecast.app"));
        assert!(
            electron_yml.contains("productName: Bridgecast\n")
                || electron_yml.contains("productName: Bridgecast\r\n")
        );
        assert_ne!(tauri_id, "com.bridgecast.app");
        assert_ne!(tauri_name, "Bridgecast");
    }

    #[test]
    fn the_committed_update_key_is_a_public_key_and_holds_no_secret() {
        let tauri_conf: Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("parse tauri.conf.json");
        let base64 = base64::engine::general_purpose::STANDARD;
        let text = base64
            .decode(tauri_conf["plugins"]["updater"]["pubkey"].as_str().unwrap())
            .expect("the key is base64");
        let text = String::from_utf8(text).expect("the key is text");
        let [comment, key] = text.lines().collect::<Vec<_>>()[..] else {
            panic!("a comment and one key expected, got {} lines", text.lines().count());
        };
        assert!(comment.starts_with("untrusted comment: minisign public key"));
        // "Ed", 8 bytes key id and the 32 bytes of the public key. A secret key has 158 bytes.
        let key = base64.decode(key).expect("the key's second line is base64");
        assert_eq!((key.len(), &key[..2]), (42, &b"Ed"[..]));
    }

    #[test]
    fn local_feed_good_update_verifies_signature_and_blocks_install_on_air() {
        let signer = ThrowawaySigner::generate();
        let payload = b"throwaway signed installer payload for Bridgecast Tauri".to_vec();
        let sig = signer.sign(&payload, Some("99.0.0-test.1"));
        let feed = start_local_feed("99.0.0-test.1", &sig, 200, payload);
        let app = mock_updater_app();
        let installs = Arc::new(AtomicUsize::new(0));
        let mut engine = TauriUpdateEngine::new(
            app.handle().clone(),
            signer.tauri_pubkey.clone(),
            feed.base_url.clone(),
        );
        engine.dry_run_install = true;
        engine.install_calls = Arc::clone(&installs);

        let deps = Deps::new();
        let manager = UpdateManager::new_for_channel(Arc::new(engine), deps.clone(), "0.1.0", true);

        // On air: announces available, refuses auto-download.
        manager.program_changed(&json!({ "shown": { "deckId": "d1" }, "kv": false }));
        manager.check(false);
        assert_eq!(kind(&manager.status()), "available");
        assert_eq!(manager.status()["version"].as_str(), Some("99.0.0-test.1"));

        // Off air: downloads automatically, verifies real Minisign signature, reaches ready.
        manager.program_changed(&json!({ "shown": null, "kv": false }));
        wait_kind(&manager, "ready");
        assert_eq!(installs.load(Ordering::SeqCst), 0);

        // Back on air: install and prepare_quit are both refused.
        manager.program_changed(&json!({ "shown": { "deckId": "d1" }, "kv": false }));
        assert!(!manager.install());
        assert!(!manager.prepare_quit());
        assert_eq!(installs.load(Ordering::SeqCst), 0);

        // Off air: "install" only asks the app to quit; the installer starts in finish_quit.
        manager.program_changed(&json!({ "shown": null, "kv": false }));
        assert!(manager.install());
        assert_eq!(installs.load(Ordering::SeqCst), 0);
        manager.finish_quit();
        assert_eq!(installs.load(Ordering::SeqCst), 1);
    }

    /// Refused: another file, the signature of an older version, one that names no version.
    #[test]
    fn local_feed_bad_signature_is_refused() {
        const VERSION: &str = "99.0.0-test.2";
        let signer = ThrowawaySigner::generate();
        let payload = b"legitimate payload bytes".to_vec();
        let tampered = b"TAMPERED payload bytes!!".to_vec();
        for (signed_version, served) in [
            (Some(VERSION), &tampered),
            (Some("0.2.0"), &payload),
            (None, &payload),
        ] {
            let sig = signer.sign(&payload, signed_version);
            let feed = start_local_feed(VERSION, &sig, 200, served.clone());
            let app = mock_updater_app();
            let installs = Arc::new(AtomicUsize::new(0));
            let mut engine = TauriUpdateEngine::new(
                app.handle().clone(),
                signer.tauri_pubkey.clone(),
                feed.base_url.clone(),
            );
            engine.dry_run_install = true;
            engine.install_calls = Arc::clone(&installs);

            let deps = Deps::new();
            let manager = UpdateManager::new_for_channel(Arc::new(engine), deps, "0.1.0", true);
            manager.check(false);
            wait_kind(&manager, "error");
            assert!(!manager.install());
            assert!(!manager.prepare_quit());
            assert_eq!(installs.load(Ordering::SeqCst), 0);
        }
    }

    #[test]
    fn local_feed_broken_download_reports_error() {
        let signer = ThrowawaySigner::generate();
        let payload = b"unused".to_vec();
        let sig = signer.sign(&payload, Some("99.0.0-test.3"));
        let feed = start_local_feed("99.0.0-test.3", &sig, 500, b"server error".to_vec());
        let app = mock_updater_app();
        let mut engine = TauriUpdateEngine::new(
            app.handle().clone(),
            signer.tauri_pubkey.clone(),
            feed.base_url.clone(),
        );
        engine.dry_run_install = true;

        let deps = Deps::new();
        let manager = UpdateManager::new_for_channel(Arc::new(engine), deps, "0.1.0", true);
        manager.check(false);
        wait_kind(&manager, "error");
        assert!(!manager.install());
    }

    #[test]
    fn local_feed_no_network_reports_check_failed() {
        let signer = ThrowawaySigner::generate();
        // Bind and immediately drop a port so connecting to it fails immediately.
        let port = {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        let app = mock_updater_app();
        let mut engine = TauriUpdateEngine::new(
            app.handle().clone(),
            signer.tauri_pubkey.clone(),
            format!("http://127.0.0.1:{port}"),
        );
        engine.dry_run_install = true;

        let deps = Deps::new();
        let manager = UpdateManager::new_for_channel(Arc::new(engine), deps, "0.1.0", true);
        manager.check(true);
        let st = manager.status();
        assert_eq!(st["kind"].as_str(), Some("idle"));
        assert_eq!(st["checkFailed"].as_bool(), Some(true));
    }

    /// Records the order of quit steps next to the engine calls.
    struct OrderEngine {
        log: Arc<Mutex<Vec<&'static str>>>,
    }

    impl UpdateEngine for OrderEngine {
        fn check(&self) -> Result<Option<Found>, String> {
            Ok(Some(("99.0.0".into(), String::new())))
        }
        fn download(&self, _on_progress: &dyn Fn(i64)) -> Result<(), String> {
            Ok(())
        }
        fn request_quit(&self) {
            self.log.lock().unwrap().push("request_quit");
        }
        fn install_now(&self) {
            self.log.lock().unwrap().push("install_now");
        }
    }

    fn ready_order_rig() -> (Arc<UpdateManager>, Arc<Mutex<Vec<&'static str>>>) {
        let log = Arc::new(Mutex::new(Vec::new()));
        let m = UpdateManager::new(
            Arc::new(OrderEngine {
                log: Arc::clone(&log),
            }),
            Deps::new(),
            "0.1.0",
        );
        m.check(false);
        wait_kind(&m, "ready");
        (m, log)
    }

    #[test]
    fn restart_and_install_runs_the_installer_only_after_the_quit_cleanup() {
        let (m, log) = ready_order_rig();
        assert!(m.install());
        // Asking to quit must not start the installer: it would end the process uncleaned.
        assert_eq!(*log.lock().unwrap(), ["request_quit"]);
        log.lock().unwrap().push("cleanup");
        m.finish_quit();
        assert_eq!(
            *log.lock().unwrap(),
            ["request_quit", "cleanup", "install_now"]
        );
        m.finish_quit();
        assert_eq!(log.lock().unwrap().len(), 3, "installs once");
    }

    #[test]
    fn a_normal_quit_installs_a_ready_update_only_at_the_very_end() {
        let (m, log) = ready_order_rig();
        assert!(m.prepare_quit());
        assert!(
            log.lock().unwrap().is_empty(),
            "prepare_quit never installs"
        );
        log.lock().unwrap().push("cleanup");
        m.finish_quit();
        assert_eq!(*log.lock().unwrap(), ["cleanup", "install_now"]);
    }

    #[test]
    fn nothing_installs_when_the_show_goes_on_air_before_the_end_of_the_quit() {
        let (m, log) = ready_order_rig();
        assert!(m.prepare_quit());
        m.program_changed(&json!({ "shown": { "deckId": "a" }, "kv": false }));
        m.finish_quit();
        assert!(log.lock().unwrap().is_empty());

        // On air at the start of the quit: refused from the start.
        let (m, log) = ready_order_rig();
        m.program_changed(&json!({ "shown": { "deckId": "a" }, "kv": false }));
        assert!(!m.install());
        assert!(!m.prepare_quit());
        m.finish_quit();
        assert!(log.lock().unwrap().is_empty());
    }

    #[test]
    fn nothing_installs_without_a_ready_update_or_after_a_skip() {
        let (m, log) = ready_order_rig();
        m.skip();
        assert!(!m.prepare_quit());
        m.finish_quit();
        assert!(log.lock().unwrap().is_empty());
        let fresh = UpdateManager::new(
            Arc::new(OrderEngine {
                log: Arc::clone(&log),
            }),
            Deps::new(),
            "0.1.0",
        );
        assert!(!fresh.prepare_quit());
        fresh.finish_quit();
        assert!(log.lock().unwrap().is_empty());
    }

    /// The Exit handler in lib.rs must call `finish_quit` after every cleanup step: the Windows
    /// installer ends the process, so anything after it never runs. The steps are in
    /// `stop_services`, which a crash restart shares.
    #[test]
    fn lib_exit_handler_finishes_the_quit_before_the_installer_starts() {
        let whole = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs"))
            .expect("read lib.rs")
            .replace("\r\n", "\n");
        let once = |src: &str, needle: &str| {
            let hits: Vec<_> = src.match_indices(needle).collect();
            assert_eq!(hits.len(), 1, "`{needle}` must appear exactly once");
            hits[0].0
        };
        let start = once(&whole, "RunEvent::Exit = event");
        let exit = &whole[start..];
        let finish = once(exit, "u.finish_quit()");
        for step in ["stop_services(", "release_data_lock()"] {
            assert!(once(exit, step) < finish, "`{step}` must run before finish_quit");
        }
        let services = &whole[once(&whole, "fn stop_services(")..];
        let services = &services[..services.find("\n}\n").expect("end of stop_services")];
        for step in [
            "u.prepare_quit()",
            "editor.dispose()",
            " w.shutdown()",
            "pp.engine.set_sound(None)",
            "pp.sound.dispose()",
            "pp.frames.release_all()",
            "slideshow.shutdown()",
            "clicker.shutdown()",
            "net.shutdown()",
        ] {
            once(services, step);
        }
        assert!(
            !whole.contains("install_now") && !whole.contains("run_install"),
            "lib.rs must not start the installer itself"
        );
    }

    /// `n` plain releases (no Tauri tag) as one JSON page.
    fn filler_page(n: usize, tag_prefix: &str) -> String {
        let items: Vec<Value> = (0..n)
            .map(|i| {
                json!({
                    "tag_name": format!("{tag_prefix}{i}"),
                    "draft": false,
                    "prerelease": false,
                    "assets": []
                })
            })
            .collect();
        Value::Array(items).to_string()
    }

    fn engine_for(
        app: &tauri::App<tauri::test::MockRuntime>,
        base: &str,
    ) -> TauriUpdateEngine<tauri::test::MockRuntime> {
        let mut engine = TauriUpdateEngine::new(app.handle().clone(), "unused".into(), base.into());
        engine.dry_run_install = true;
        engine
    }

    #[test]
    fn releases_are_read_page_by_page_until_a_short_page() {
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_srv = Arc::clone(&hits);
        let tauri_page = json!([{
            "tag_name": "tauri-v0.3.0", "draft": false, "prerelease": true,
            "assets": [{ "name": TAURI_FEED_ASSET, "browser_download_url": "http://x/f" }]
        }])
        .to_string();
        let full = filler_page(RELEASES_PAGE_SIZE, "v0.0.");
        let feed = serve(move |path, stream, _| {
            hits_srv.fetch_add(1, Ordering::SeqCst);
            let body = if path.contains("&page=1") {
                &full
            } else {
                &tauri_page
            };
            respond(stream, 200, "application/json", body.as_bytes());
        });
        let app = mock_updater_app();
        let all = tauri::async_runtime::block_on(engine_for(&app, &feed.base_url).fetch_releases())
            .expect("releases");
        assert_eq!(all.len(), RELEASES_PAGE_SIZE + 1);
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        assert_eq!(
            newest_tauri_release(&all).map(|r| r.version).as_deref(),
            Some("0.3.0"),
            "a Tauri release beyond the first page is still found"
        );
    }

    #[test]
    fn paging_stops_at_the_page_cap() {
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_srv = Arc::clone(&hits);
        let full = filler_page(RELEASES_PAGE_SIZE, "v0.0.");
        let feed = serve(move |_, stream, _| {
            hits_srv.fetch_add(1, Ordering::SeqCst);
            respond(stream, 200, "application/json", full.as_bytes());
        });
        let app = mock_updater_app();
        let all = tauri::async_runtime::block_on(engine_for(&app, &feed.base_url).fetch_releases())
            .expect("releases");
        assert_eq!(hits.load(Ordering::SeqCst), MAX_RELEASE_PAGES);
        assert_eq!(all.len(), RELEASES_PAGE_SIZE * MAX_RELEASE_PAGES);
    }

    #[test]
    fn a_failing_page_fails_the_whole_listing() {
        let feed = serve(|_, stream, _| respond(stream, 500, "text/plain", b"boom"));
        let app = mock_updater_app();
        let err = tauri::async_runtime::block_on(engine_for(&app, &feed.base_url).fetch_releases())
            .expect_err("a 500 must fail");
        assert!(err.contains("HTTP 500"), "{err}");
    }

    fn tauri_release(i: usize) -> GithubRelease {
        GithubRelease {
            tag_name: format!("{TAURI_TAG_PREFIX}0.2.{i}"),
            draft: false,
            prerelease: true,
            body: None,
            assets: vec![],
        }
    }

    /// Electron 0.6.1 reads `releases?per_page=30` and nothing else. Mirrors the shipped read:
    /// only the 30 newest releases are visible, so too many Tauri releases hide its own.
    #[test]
    fn too_many_tauri_releases_are_reported_before_they_hide_the_electron_release() {
        const ELECTRON_WINDOW: usize = 30;
        const { assert!(TAURI_RELEASES_KEEP < ELECTRON_WINDOW) };
        let few: Vec<_> = (0..TAURI_RELEASES_KEEP).map(tauri_release).collect();
        assert_eq!(tauri_release_pile_warning(&few), None);
        let many: Vec<_> = (0..=TAURI_RELEASES_KEEP).map(tauri_release).collect();
        let warning = tauri_release_pile_warning(&many).expect("warning");
        assert!(warning.contains("delete the old ones"), "{warning}");
    }

    #[test]
    fn a_download_longer_than_the_check_timeout_still_completes() {
        let signer = ThrowawaySigner::generate();
        let payload = vec![7u8; 48];
        let sig = signer.sign(&payload, Some("99.0.0-test.4"));
        // 12 chunks x 80 ms = ~1 s, far over the 300 ms check timeout.
        let feed = start_feed(
            "99.0.0-test.4",
            &sig,
            200,
            payload,
            Artifact::Slow {
                chunk: 4,
                delay: Duration::from_millis(80),
            },
        );
        let app = mock_updater_app();
        let mut engine = engine_for(&app, &feed.base_url);
        engine.pubkey = signer.tauri_pubkey.clone();
        engine.check_timeout = Duration::from_millis(300);
        let manager = UpdateManager::new_for_channel(Arc::new(engine), Deps::new(), "0.1.0", true);
        manager.check(false);
        wait_kind(&manager, "ready");
    }

    #[test]
    fn a_download_that_stops_sending_fails_after_the_stall_timeout() {
        let signer = ThrowawaySigner::generate();
        let payload = vec![7u8; 48];
        let sig = signer.sign(&payload, Some("99.0.0-test.5"));
        let feed = start_feed(
            "99.0.0-test.5",
            &sig,
            200,
            payload,
            Artifact::Stall { after: 10 },
        );
        let app = mock_updater_app();
        let mut engine = engine_for(&app, &feed.base_url);
        engine.pubkey = signer.tauri_pubkey.clone();
        engine.stall_timeout = Duration::from_millis(300);
        let manager = UpdateManager::new_for_channel(Arc::new(engine), Deps::new(), "0.1.0", true);
        manager.check(false);
        wait_kind(&manager, "error");
    }
}
