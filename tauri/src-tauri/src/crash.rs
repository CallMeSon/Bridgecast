//! The WebView2 browser process takes every window of the app with it when it dies. The app then
//! starts itself again and puts the same thing back on air. Until the new process has its output on
//! screen, this one keeps a picture of the slide on the second display.
//!
//! What was on air goes to the new process in an environment variable, not in a file: it can only
//! come from this crash and it is used once. A start by the operator has none, so it is off air.

#[cfg(windows)]
mod cover;

use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(windows)]
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
#[cfg(windows)]
use tauri::{AppHandle, Manager};
#[cfg(windows)]
use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED;

use crate::data_safety::DataDirLock;
use crate::library::now_ms;
use crate::state::AppState;

const ENV: &str = "BRIDGECAST_RESUME";
const LOOP_WINDOW_MS: i64 = 120_000;
const LOOP_LIMIT: usize = 3;
const LOG_NAME: &str = "crash.log";
const LOG_LIMIT: usize = 64 * 1024;

/// What a crashed process hands to the one it starts.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Handoff {
    /// When each crash restart of the last two minutes happened (ms since epoch), this one last.
    pub crashes: Vec<i64>,
    pub event: Option<String>,
    /// Operator position of every event visited: event, deck, slide.
    pub positions: Vec<(String, Option<String>, i64)>,
    pub program: Value,
    /// Every open web page and the address it showed: deck, address. Never written to a file.
    pub pages: Vec<(String, String)>,
    /// Named Windows event the new process sets once its output is on screen.
    pub ready: String,
}

/// The crash times to hand on, or `None` when the app has restarted too often to try again.
pub fn allow_restart(previous: &[i64], now: i64) -> Option<Vec<i64>> {
    let mut recent: Vec<i64> = previous
        .iter()
        .copied()
        .filter(|at| now.saturating_sub(*at) < LOOP_WINDOW_MS)
        .collect();
    if recent.len() >= LOOP_LIMIT {
        return None;
    }
    recent.push(now);
    Some(recent)
}

/// Stops a playing video clock at where it is `now`, so the restart does not count as play time.
pub fn freeze_clock(program: &mut Value, now: i64) {
    let Some(media) = program.get_mut("media").filter(|m| m["playing"] == true) else {
        return;
    };
    let played = (now as f64 - media["since"].as_f64().unwrap_or(now as f64)).max(0.0) / 1000.0;
    media["at"] = (media["at"].as_f64().unwrap_or(0.0) + played).into();
    media["since"] = now.into();
}

/// One line in the app's own log of process failures. Only times, kinds and numbers go in.
pub fn log(data_root: &Path, line: &str) {
    // Read, add, write: two threads at once would lose a line.
    static WRITING: Mutex<()> = Mutex::new(());
    let _writing = WRITING.lock();
    let path = data_root.join(LOG_NAME);
    let mut text = std::fs::read_to_string(&path).unwrap_or_default();
    text.push_str(&format!("{} {line}\n", utc_now()));
    if text.len() > LOG_LIMIT {
        let cut = text.len() - LOG_LIMIT / 2;
        let from = text.as_bytes()[cut..]
            .iter()
            .position(|b| *b == b'\n')
            .map_or(text.len(), |i| cut + i + 1);
        text.drain(..from);
    }
    if let Err(e) = std::fs::write(&path, text) {
        eprintln!("[crash] cannot write {}: {e}", path.display());
    }
}

/// Writes one log line and then runs `then`, on a thread of its own: finding the data folder may
/// have to wait for the app state.
#[cfg(any(windows, test))]
fn report(
    data_root: impl FnOnce() -> Option<std::path::PathBuf> + Send + 'static,
    line: String,
    then: impl FnOnce() + Send + 'static,
) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        if let Some(root) = data_root() {
            log(&root, &line);
        }
        then();
    })
}

fn utc_now() -> String {
    #[cfg(windows)]
    {
        // SAFETY: a plain call that returns a value.
        let t = unsafe { windows::Win32::System::SystemInformation::GetSystemTime() };
        format!(
            "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
            t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond, t.wMilliseconds
        )
    }
    #[cfg(not(windows))]
    {
        now_ms().to_string()
    }
}

/// What the crashed process left for this one. Call first in `main`, before any thread starts.
pub fn take_handoff() -> Option<Handoff> {
    let text = std::env::var(ENV).ok()?;
    // SAFETY: no other thread exists yet. Removed so that nothing this app starts later resumes.
    unsafe { std::env::remove_var(ENV) };
    serde_json::from_str(&text).ok()
}

static CRASHING: AtomicBool = AtomicBool::new(false);

// One test can act as a crashed process without stopping the saves of the tests beside it.
#[cfg(test)]
thread_local!(static TEST_CRASHING: std::cell::Cell<bool> = const { std::cell::Cell::new(false) });

/// True from the moment the browser process died: no window is built or moved after it.
pub fn crashing() -> bool {
    #[cfg(test)]
    if TEST_CRASHING.get() {
        return true;
    }
    CRASHING.load(Ordering::SeqCst)
}

/// The crash restarts that led to this process.
static HISTORY: Mutex<Vec<i64>> = Mutex::new(Vec::new());
/// The event the process that started this one waits on, until this one's output is on screen.
static READY: Mutex<Option<String>> = Mutex::new(None);
/// Held for as long as this process owns the data folder.
pub static DATA_LOCK: Mutex<Option<DataDirLock>> = Mutex::new(None);

pub fn release_data_lock() {
    let _ = DATA_LOCK.lock().map(|mut lock| lock.take());
}

/// Puts back what was on air. Call once, before the first window is built.
pub fn resume(state: &mut AppState, handoff: &Handoff) {
    if let Ok(mut history) = HISTORY.lock() {
        history.clone_from(&handoff.crashes);
    }
    if let Ok(mut ready) = READY.lock() {
        *ready = Some(handoff.ready.clone());
    }
    state.resume(handoff);
}

/// Logs one WebView2 process failure and, when it was the browser process, starts the recovery.
/// Every window reports the shared processes, so the same failure within a moment counts once.
/// Called on the UI thread, which must stay free for the cover window: nothing here waits.
#[cfg(windows)]
pub fn process_failed(app: &AppHandle, kind: i32, reason: i32, exit: i32) {
    static LAST: Mutex<Option<(i32, i32, i32, Instant)>> = Mutex::new(None);
    let Some(state) = app.try_state::<crate::ManagedState>() else {
        return;
    };
    let state = std::sync::Arc::clone(&state.0);
    let again = LAST.lock().is_ok_and(|mut last| {
        let again = last.is_some_and(|(k, r, e, at)| {
            (k, r, e) == (kind, reason, exit) && at.elapsed() < Duration::from_secs(2)
        });
        *last = Some((kind, reason, exit, Instant::now()));
        again
    });
    if again {
        return;
    }
    // Set before the thread starts: no window is built and nothing is saved from now on.
    let died = kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED.0
        && !CRASHING.swap(true, Ordering::SeqCst);
    let name = [
        "browser process exited",
        "render process exited",
        "render process unresponsive",
        "frame render process exited",
        "utility process exited",
        "sandbox helper process exited",
        "GPU process exited",
        "plugin process exited",
        "plugin broker process exited",
    ]
    .get(kind as usize)
    .copied()
    .unwrap_or("unknown process exited");
    let why = [
        "unexpected",
        "unresponsive",
        "terminated",
        "crashed",
        "launch-failed",
        "out-of-memory",
        "profile-deleted",
    ]
    .get(reason as usize)
    .copied()
    .unwrap_or("unknown");
    let app = app.clone();
    report(
        move || state.lock().ok().map(|st| st.data_root.clone()),
        format!("{name} reason={why} exit={exit}"),
        move || {
            if died {
                recover(&app);
            }
        },
    );
}

#[cfg(windows)]
fn recover(app: &AppHandle) {
    let Some(state) = app.try_state::<crate::ManagedState>() else {
        return app.exit(1);
    };
    let state = std::sync::Arc::clone(&state.0);
    let now = now_ms();
    let previous = HISTORY.lock().map(|h| h.clone()).unwrap_or_default();
    // A crash before this process was on screen leaves the first cover in charge.
    let ready = READY
        .lock()
        .ok()
        .and_then(|r| r.clone())
        .unwrap_or_else(|| format!("Local\\BridgecastTauri-ready-{}-{now}", std::process::id()));
    hold_web_picture(&state);
    let (data_root, mut handoff, output) = {
        let st = state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut handoff = st.handoff();
        freeze_clock(&mut handoff.program, now);
        (st.data_root.clone(), handoff, cover::of(&st))
    };
    if let Some(output) = output {
        cover::show(app, output);
    }
    for window in app.webview_windows().values() {
        let _ = window.hide();
    }
    let Some(crashes) = allow_restart(&previous, now) else {
        log(&data_root, "no restart: too many crashes in two minutes");
        // The cover keeps the slide on the second display until this box is answered.
        crate::startup::notice(
            &format!(
                "Bridgecast's display engine (Microsoft Edge WebView2) stopped {} times in two \
                 minutes, so Bridgecast will not start again by itself. Restart this computer, \
                 then open Bridgecast. If it happens again, repair \"Microsoft Edge WebView2 \
                 Runtime\" in Windows Settings, Apps.\n\nDetails: {}",
                previous.len() + 1,
                data_root.join(LOG_NAME).display()
            ),
            false,
        );
        return app.exit(1);
    };
    handoff.crashes = crashes;
    handoff.ready.clone_from(&ready);
    // The new process takes the data folder, the network names, the clicker keys and PowerPoint.
    crate::stop_services(&state);
    release_data_lock();
    let waiter = crate::startup::ReadyEvent::new(&ready);
    let started = std::env::current_exe().and_then(|exe| {
        std::process::Command::new(exe)
            .args(std::env::args_os().skip(1))
            .env(ENV, serde_json::to_string(&handoff)?)
            .spawn()
    });
    // The cover stays for as long as the new process needs, and through every restart after it:
    // each process of the chain lives until the one it started is on screen or has ended.
    match started {
        Ok(child) => {
            if !waiter.wait_or_exit(&child) {
                log(
                    &data_root,
                    "the new process ended before it showed its output",
                );
            }
        }
        Err(e) => log(&data_root, &format!("restart failed: {:?}", e.kind())),
    }
    // Not `app.exit`: the clean-up is done, and the windows go with the process.
    std::process::exit(0);
}

/// False only while the output window is still coming. A display that is gone or unusable also
/// leaves the output `hidden`, and then the cover has to go: Windows moves it to another display.
fn nothing_left_to_cover(hdmi: &Value) -> bool {
    hdmi["state"] != "hidden"
        || !hdmi["message"]
            .as_str()
            .is_some_and(|m| m.starts_with("Preparing"))
}

/// The web helper has its own browser, which is still running: what the page on air shows now
/// becomes the deck's picture, the one that is held until the operator lets the page go on again.
/// Not for a page already on HOLD or Freeze, whose audience has not seen what it shows now.
#[cfg(windows)]
fn hold_web_picture(state: &Mutex<AppState>) {
    let Some((web, deck_id)) = state.lock().ok().and_then(|st| {
        if st.program["webHold"] == true || st.program["frozen"] == true {
            return None;
        }
        let deck_id = st.program["shown"]["web"]["deckId"].as_str()?.to_string();
        Some((st.web.clone()?, deck_id))
    }) else {
        return;
    };
    let (done, taken) = std::sync::mpsc::channel();
    let id = deck_id.clone();
    // A helper that does not answer must not hold up the cover.
    std::thread::spawn(move || done.send(web.snapshot(&id)));
    let Ok(Ok(Some(b64))) = taken.recv_timeout(Duration::from_secs(2)) else {
        return;
    };
    use base64::Engine as _;
    if let Ok(png) = base64::engine::general_purpose::STANDARD.decode(b64)
        && let Ok(mut st) = state.lock()
        && let Err(e) = st.lib.update_web_snapshot(&deck_id, &png)
    {
        eprintln!("[crash] page picture not saved: {e}");
    }
}

/// In the new process: tells the old one that the output is on screen (or that there is none to
/// show), so it takes its cover away.
pub fn output_is_up(data_root: &Path, hdmi: &Value) {
    if !nothing_left_to_cover(hdmi) {
        return;
    }
    let hdmi_status = hdmi["state"].as_str().unwrap_or("off");
    let Some(ready) = READY.lock().ok().and_then(|mut r| r.take()) else {
        return;
    };
    #[cfg(windows)]
    crate::startup::set_ready(&ready);
    let crashed = HISTORY.lock().ok().and_then(|h| h.last().copied());
    if let Some(at) = crashed {
        log(
            data_root,
            &format!(
                "back after {} ms, output {hdmi_status}",
                now_ms().saturating_sub(at)
            ),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn restarts_stop_after_three_in_two_minutes() {
        assert_eq!(allow_restart(&[], 1_000_000), Some(vec![1_000_000]));
        assert_eq!(
            allow_restart(&[990_000, 995_000], 1_000_000),
            Some(vec![990_000, 995_000, 1_000_000])
        );
        assert_eq!(allow_restart(&[980_000, 990_000, 995_000], 1_000_000), None);
        // The first one is more than two minutes old.
        assert_eq!(
            allow_restart(&[870_000, 990_000, 995_000], 1_000_000),
            Some(vec![990_000, 995_000, 1_000_000])
        );
    }

    #[test]
    fn the_cover_waits_only_for_an_output_that_is_still_coming() {
        let preparing = json!({ "state": "hidden", "message": "Preparing HDMI output\u{2026}" });
        assert!(!nothing_left_to_cover(&preparing));
        for state in [
            json!({ "state": "showing" }),
            json!({ "state": "off" }),
            // The chosen display is gone or unusable: no output is coming.
            json!({ "state": "hidden" }),
            json!({ "state": "hidden", "message": "The selected HDMI display is now the Windows main display" }),
        ] {
            assert!(nothing_left_to_cover(&state), "{state}");
        }
    }

    /// An import that ends while the app restarts must not put the old event list back.
    #[test]
    fn a_crashed_process_saves_nothing_more() {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join("events.json");
        std::fs::write(&path, "[]").expect("events");
        TEST_CRASHING.set(true);
        let saved = crate::settings::write_json_atomic(&path, &json!([{ "id": "old" }]));
        TEST_CRASHING.set(false);
        assert!(saved.is_err());
        assert_eq!(std::fs::read_to_string(&path).expect("events"), "[]");
    }

    /// The event arrives on the UI thread, which paints the cover: a held state lock (a large
    /// file being copied) must not stop it.
    #[test]
    fn reporting_a_failure_does_not_wait_for_the_app_state() {
        let dir = tempfile::tempdir().expect("temp dir");
        let state = std::sync::Arc::new(Mutex::new(dir.path().to_path_buf()));
        let held = state.lock().expect("lock");
        let (returned, back) = std::sync::mpsc::channel();
        let theirs = std::sync::Arc::clone(&state);
        let caller = std::thread::spawn(move || {
            let root = move || theirs.lock().ok().map(|r| r.clone());
            let job = report(root, "gone".into(), || ());
            returned.send(()).expect("send");
            job
        });
        let free = back.recv_timeout(std::time::Duration::from_secs(2)).is_ok();
        drop(held);
        caller.join().expect("caller").join().expect("report");
        assert!(free, "the caller waited for the state lock");
        let text = std::fs::read_to_string(dir.path().join(LOG_NAME)).expect("log");
        assert!(text.ends_with(" gone\n"), "{text}");
    }

    #[test]
    fn a_playing_video_is_held_where_it_was() {
        let mut p = json!({ "media": { "playing": true, "at": 2.0, "since": 1000 } });
        freeze_clock(&mut p, 4000);
        assert_eq!(p["media"]["at"], json!(5.0));
        assert_eq!(p["media"]["since"], json!(4000));
        let mut paused = json!({ "media": { "playing": false, "at": 2.0, "since": 1000 } });
        freeze_clock(&mut paused, 9000);
        assert_eq!(paused["media"]["at"], json!(2.0));
        let mut none = json!({ "shown": null });
        freeze_clock(&mut none, 9000);
        assert_eq!(none, json!({ "shown": null }));
    }

    #[test]
    fn the_log_keeps_its_newest_lines_within_its_limit() {
        let dir = tempfile::tempdir().expect("temp dir");
        for i in 0..3000 {
            log(dir.path(), &format!("line {i}"));
        }
        let text = std::fs::read_to_string(dir.path().join(LOG_NAME)).expect("log");
        assert!(text.len() <= LOG_LIMIT, "{} bytes", text.len());
        assert!(text.ends_with("line 2999\n"));
        assert!(text.starts_with("20"), "starts with a whole line");
    }
}
