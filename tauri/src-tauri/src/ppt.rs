//! Reuses Bridgecast's existing C# native helpers (`ppt-bridge.exe`, `web-bridge.exe`,
//! `key-bridge.exe`) completely unchanged over their UTF-8 JSON-line stdin/stdout protocol.

use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn find_helper_exe(subdir: &str, exe_name: &str) -> Option<PathBuf> {
    bundled_file(
        &format!("{subdir}/{exe_name}"),
        &format!("native/{subdir}/bin/Release/net48/{exe_name}"),
    )
}

/// A file the app ships with: `installed` beside the app, `repo` in a checkout.
pub fn bundled_file(installed: &str, repo: &str) -> Option<PathBuf> {
    let env_root = std::env::var_os("BRIDGECAST_NATIVE_ROOT").map(PathBuf::from);
    let exe = std::env::current_exe().ok();
    let cwd = std::env::current_dir().ok();
    bundled_places(
        env_root.as_deref(),
        exe.as_deref().and_then(Path::parent),
        cwd.as_deref().filter(|_| cfg!(debug_assertions)),
        installed,
        repo,
    )
    .into_iter()
    .find(|p| p.is_file())
}

/// In order: the folder the tests name, then beside the app, where the installer puts it. The
/// checkout around the current folder is for debug builds only: an installed app must not run
/// whatever happens to lie there.
fn bundled_places(
    env_root: Option<&Path>,
    exe_dir: Option<&Path>,
    dev_cwd: Option<&Path>,
    installed: &str,
    repo: &str,
) -> Vec<PathBuf> {
    env_root
        .map(|root| root.join(repo))
        .into_iter()
        .chain(exe_dir.map(|dir| dir.join(installed)))
        .chain(dev_cwd.into_iter().flat_map(|cwd| {
            cwd.ancestors().take(5).map(|root| root.join(repo))
        }))
        .collect()
}

/// Requests take `&self`: several threads may wait on one helper at once (a 60 s `open` must not
/// hold back the 1 s heartbeat ping).
pub struct JsonLineHelper {
    child: Mutex<Child>,
    /// Lines for the writer thread. Dropping it ends the helper's input.
    stdin: Mutex<Option<mpsc::Sender<String>>>,
    next_id: AtomicI64,
    pending: Arc<Mutex<HashMap<i64, mpsc::Sender<Value>>>>,
    pub events: Arc<Mutex<Vec<Value>>>,
    pub exe_path: PathBuf,
}

/// What a helper tells us without being asked, and when it goes away.
pub struct HelperCallbacks {
    /// One event line (a JSON line without an `id`).
    pub on_event: Box<dyn Fn(Value) + Send>,
    /// The helper's stdout ended: it exited or was killed.
    pub on_exit: Box<dyn Fn() + Send>,
}

impl JsonLineHelper {
    pub fn spawn(exe: &Path, args: &[&str]) -> Result<Self, String> {
        Self::spawn_with(exe, args, None)
    }

    pub fn spawn_with(
        exe: &Path,
        args: &[&str],
        callbacks: Option<HelperCallbacks>,
    ) -> Result<Self, String> {
        let mut cmd = Command::new(exe);
        cmd.args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            // Test runs pass WebView2 flags (remote debugging port) and a user data folder through
            // these variables; a helper that hosts its own WebView2 (web-bridge) must not inherit
            // them: the variable beats the folder the helper is given, and a second environment
            // with other flags on the app's own folder fails with 0x8007139F.
            .env_remove("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS")
            .env_remove("WEBVIEW2_USER_DATA_FOLDER");
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("failed to spawn {}: {e}", exe.display()))?;
        let stdin = child.stdin.take();
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "helper stdout unavailable".to_string())?;
        let stderr = child.stderr.take();

        let pending: Arc<Mutex<HashMap<i64, mpsc::Sender<Value>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let events: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));

        // Its own thread: a hung helper stops reading, and a write to a full pipe must not hold
        // whoever asked (the operator's key press, or the state lock).
        let stdin = stdin.map(|mut pipe: ChildStdin| {
            let (lines, queue) = mpsc::channel::<String>();
            let waiting = Arc::clone(&pending);
            thread::spawn(move || {
                for line in queue {
                    if writeln!(pipe, "{line}")
                        .and_then(|()| pipe.flush())
                        .is_err()
                    {
                        if let Ok(mut map) = waiting.lock() {
                            map.clear();
                        }
                        break;
                    }
                }
            });
            lines
        });

        let pending_reader = Arc::clone(&pending);
        let events_reader = Arc::clone(&events);
        thread::spawn(move || {
            let callbacks = callbacks;
            let reader = BufReader::new(stdout);
            for line in reader.lines().map_while(Result::ok) {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
                    continue;
                };
                if let Some(id) = val.get("id").and_then(Value::as_i64) {
                    if let Ok(mut map) = pending_reader.lock()
                        && let Some(tx) = map.remove(&id)
                    {
                        let _ = tx.send(val);
                    }
                } else if let Some(cb) = &callbacks {
                    (cb.on_event)(val);
                } else if let Ok(mut evs) = events_reader.lock() {
                    evs.push(val);
                }
            }
            // Requests still waiting get their answer now: the helper is gone.
            if let Ok(mut map) = pending_reader.lock() {
                map.clear();
            }
            if let Some(cb) = &callbacks {
                (cb.on_exit)();
            }
        });

        if let Some(stderr) = stderr {
            let name = exe
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "helper".into());
            thread::spawn(move || {
                let reader = BufReader::new(stderr);
                for line in reader.lines().map_while(Result::ok) {
                    if !line.trim().is_empty() {
                        eprintln!("[{name}] {line}");
                    }
                }
            });
        }

        Ok(Self {
            child: Mutex::new(child),
            stdin: Mutex::new(stdin),
            next_id: AtomicI64::new(1),
            pending,
            events,
            exe_path: exe.to_path_buf(),
        })
    }

    fn line(&self, cmd: &str, mut body: Value) -> Result<(i64, String), String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        if let Some(obj) = body.as_object_mut() {
            obj.insert("id".into(), json!(id));
            obj.insert("cmd".into(), json!(cmd));
        } else {
            body = json!({ "id": id, "cmd": cmd });
        }
        let line = serde_json::to_string(&body).map_err(|e| e.to_string())?;
        Ok((id, line))
    }

    fn write(&self, line: String) -> Result<(), String> {
        let guard = self.stdin.lock().map_err(|_| "lock poisoned".to_string())?;
        guard
            .as_ref()
            .and_then(|lines| lines.send(line).ok())
            .ok_or_else(|| "helper stdin closed".to_string())
    }

    /// Sends a command without waiting; its reply is dropped.
    pub fn post(&self, cmd: &str, body: Value) -> Result<(), String> {
        let (_, line) = self.line(cmd, body)?;
        self.write(line)
    }

    pub fn request(&self, cmd: &str, body: Value, timeout: Duration) -> Result<Value, String> {
        let (id, line) = self.line(cmd, body)?;
        let (tx, rx) = mpsc::channel();
        {
            let mut map = self
                .pending
                .lock()
                .map_err(|_| "lock poisoned".to_string())?;
            map.insert(id, tx);
        }
        if let Err(e) = self.write(line) {
            if let Ok(mut map) = self.pending.lock() {
                map.remove(&id);
            }
            return Err(e);
        }
        match rx.recv_timeout(timeout) {
            Ok(reply) => Ok(reply),
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                Err(format!("helper stopped during '{cmd}'"))
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if let Ok(mut map) = self.pending.lock() {
                    map.remove(&id);
                }
                Err(format!(
                    "helper command '{cmd}' timed out after {timeout:?}"
                ))
            }
        }
    }

    pub fn latest_events(&self) -> Vec<Value> {
        self.events.lock().map(|e| e.clone()).unwrap_or_default()
    }

    /// Ends the helper at once (closes stdin, then kills): for a helper whose work the OS undoes
    /// with the process, like a keyboard hook.
    pub fn kill_now(&self) {
        if let Ok(mut s) = self.stdin.lock() {
            s.take();
        }
        if let Ok(mut c) = self.child.lock() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }

    /// Graceful shutdown: close stdin so the helper closes its sessions (and quits only a
    /// PowerPoint instance it launched itself). Never kills POWERPNT.EXE.
    pub fn shutdown(&self) {
        self.shutdown_within(Duration::from_secs(6));
    }

    /// Closes stdin and waits up to `wait` for the helper to end; kills only the helper after.
    /// Returns true when it ended on its own.
    pub fn shutdown_within(&self, wait: Duration) -> bool {
        if let Ok(mut s) = self.stdin.lock() {
            s.take();
        }
        let deadline = Instant::now() + wait;
        while Instant::now() < deadline {
            let done = self
                .child
                .lock()
                .is_ok_and(|mut c| !matches!(c.try_wait(), Ok(None)));
            if done {
                return true;
            }
            thread::sleep(Duration::from_millis(50));
        }
        if let Ok(mut c) = self.child.lock() {
            let _ = c.kill();
            let _ = c.wait();
        }
        false
    }
}

impl Drop for JsonLineHelper {
    fn drop(&mut self) {
        self.shutdown();
    }
}

pub struct PptSessionInfo {
    pub deck_id: String,
    pub window_id: String,
    pub capture_id: Option<String>,
    pub slides: i64,
    pub audio_mode: String,
    pub audio_pipe: Option<String>,
}

pub struct PptBridge {
    helper: JsonLineHelper,
    pub session: Option<PptSessionInfo>,
}

impl PptBridge {
    pub fn start() -> Result<Self, String> {
        let exe = find_helper_exe("ppt-bridge", "ppt-bridge.exe")
            .ok_or_else(|| "ppt-bridge.exe not found (run npm run build:bridge:win)".to_string())?;
        let helper = JsonLineHelper::spawn(&exe, &[])?;
        Ok(Self {
            helper,
            session: None,
        })
    }

    pub fn ping(&mut self) -> Result<Value, String> {
        self.helper
            .request("ping", json!({}), Duration::from_secs(3))
    }

    pub fn open(
        &mut self,
        deck_id: &str,
        file: &Path,
        width: u32,
        height: u32,
    ) -> Result<Value, String> {
        let reply = self.helper.request(
            "open",
            json!({
                "deckId": deck_id,
                "file": file.to_string_lossy(),
                "width": width,
                "height": height,
                "dpi": 96,
                "x": -2400,
                "y": 0,
                "behind": true,
                "mirrorX": -4400,
                "mirrorY": 0
            }),
            Duration::from_secs(60),
        )?;
        if reply.get("ok").and_then(Value::as_bool) != Some(true) {
            return Err(format!("ppt-bridge open failed: {reply}"));
        }
        let window_id = reply
            .get("windowId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let capture_id = reply
            .get("captureId")
            .and_then(Value::as_str)
            .map(ToString::to_string);
        let slides = reply.get("slides").and_then(Value::as_i64).unwrap_or(0);
        let audio_mode = reply
            .get("audio")
            .and_then(Value::as_str)
            .unwrap_or("none")
            .to_string();
        let audio_pipe = reply
            .get("audioPipe")
            .and_then(Value::as_str)
            .map(ToString::to_string);
        self.session = Some(PptSessionInfo {
            deck_id: deck_id.to_string(),
            window_id,
            capture_id,
            slides,
            audio_mode,
            audio_pipe,
        });
        Ok(reply)
    }

    pub fn next(&mut self, deck_id: &str) -> Result<Value, String> {
        self.helper
            .request("next", json!({ "deckId": deck_id }), Duration::from_secs(5))
    }

    pub fn prev(&mut self, deck_id: &str) -> Result<Value, String> {
        self.helper
            .request("prev", json!({ "deckId": deck_id }), Duration::from_secs(5))
    }

    pub fn goto(&mut self, deck_id: &str, index: usize) -> Result<Value, String> {
        self.helper.request(
            "goto",
            json!({ "deckId": deck_id, "index": index }),
            Duration::from_secs(5),
        )
    }

    pub fn close(&mut self, deck_id: &str) -> Result<Value, String> {
        let r = self.helper.request(
            "close",
            json!({ "deckId": deck_id }),
            Duration::from_secs(5),
        );
        self.session = None;
        r
    }

    pub fn events(&self) -> Vec<Value> {
        self.helper.latest_events()
    }

    pub fn exe_path(&self) -> &Path {
        &self.helper.exe_path
    }
}

#[cfg(test)]
mod tests {
    use super::bundled_places;
    use std::path::{Path, PathBuf};

    #[test]
    fn an_installed_app_looks_only_beside_itself() {
        let places = bundled_places(
            None,
            Some(Path::new("app")),
            None,
            "key-bridge/key-bridge.exe",
            "native/key-bridge.exe",
        );
        assert_eq!(places, [Path::new("app").join("key-bridge/key-bridge.exe")]);
    }

    #[test]
    fn a_debug_build_also_looks_in_the_checkout_after_the_app() {
        let places = bundled_places(
            Some(Path::new("env")),
            Some(Path::new("app")),
            Some(Path::new("repo/tauri")),
            "a.exe",
            "native/a.exe",
        );
        let expected: [PathBuf; 4] = [
            Path::new("env").join("native/a.exe"),
            Path::new("app").join("a.exe"),
            Path::new("repo/tauri").join("native/a.exe"),
            Path::new("repo").join("native/a.exe"),
        ];
        assert_eq!(places[..4], expected);
    }
}
