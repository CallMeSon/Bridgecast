//! Reuses Bridgecast's existing C# native helpers (`ppt-bridge.exe`, `web-bridge.exe`,
//! `key-bridge.exe`) completely unchanged over their UTF-8 JSON-line stdin/stdout protocol.

use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn find_helper_exe(subdir: &str, exe_name: &str) -> Option<PathBuf> {
    let mut roots = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd.clone());
        if let Some(p) = cwd.parent() {
            roots.push(p.to_path_buf());
            if let Some(p2) = p.parent() {
                roots.push(p2.to_path_buf());
                if let Some(p3) = p2.parent() {
                    roots.push(p3.to_path_buf());
                }
            }
        }
    }
    roots.push(PathBuf::from(r"C:\Users\PC\orca\workspaces\ppt-share\dev"));
    roots.push(PathBuf::from(r"C:\ppt-share"));

    for root in roots {
        let p = root
            .join("native")
            .join(subdir)
            .join("bin")
            .join("Release")
            .join("net48")
            .join(exe_name);
        if p.exists() {
            return Some(p);
        }
    }
    None
}

pub struct JsonLineHelper {
    child: Child,
    stdin: Option<ChildStdin>,
    next_id: i64,
    pending: Arc<Mutex<HashMap<i64, mpsc::Sender<Value>>>>,
    pub events: Arc<Mutex<Vec<Value>>>,
    pub exe_path: PathBuf,
}

impl JsonLineHelper {
    pub fn spawn(exe: &Path, args: &[&str]) -> Result<Self, String> {
        let mut cmd = Command::new(exe);
        cmd.args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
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

        let pending_reader = Arc::clone(&pending);
        let events_reader = Arc::clone(&events);
        thread::spawn(move || {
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
                } else if let Ok(mut evs) = events_reader.lock() {
                    evs.push(val);
                }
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
            child,
            stdin,
            next_id: 1,
            pending,
            events,
            exe_path: exe.to_path_buf(),
        })
    }

    pub fn request(&mut self, cmd: &str, mut body: Value, timeout: Duration) -> Result<Value, String> {
        let id = self.next_id;
        self.next_id += 1;
        if let Some(obj) = body.as_object_mut() {
            obj.insert("id".into(), json!(id));
            obj.insert("cmd".into(), json!(cmd));
        } else {
            body = json!({ "id": id, "cmd": cmd });
        }
        let (tx, rx) = mpsc::channel();
        {
            let mut map = self.pending.lock().map_err(|_| "lock poisoned".to_string())?;
            map.insert(id, tx);
        }
        let line = serde_json::to_string(&body).map_err(|e| e.to_string())?;
        if let Some(stdin) = self.stdin.as_mut() {
            writeln!(stdin, "{line}").map_err(|e| format!("helper stdin write failed: {e}"))?;
            stdin
                .flush()
                .map_err(|e| format!("helper stdin flush failed: {e}"))?;
        } else {
            return Err("helper stdin closed".to_string());
        }
        match rx.recv_timeout(timeout) {
            Ok(reply) => Ok(reply),
            Err(_) => {
                if let Ok(mut map) = self.pending.lock() {
                    map.remove(&id);
                }
                Err(format!("helper command '{cmd}' timed out after {timeout:?}"))
            }
        }
    }

    pub fn latest_events(&self) -> Vec<Value> {
        self.events
            .lock()
            .map(|e| e.clone())
            .unwrap_or_default()
    }

    /// Graceful shutdown: close stdin so the helper closes its sessions (and quits only a
    /// PowerPoint instance it launched itself). Never kills POWERPNT.EXE.
    pub fn shutdown(&mut self) {
        self.stdin.take();
        let deadline = Instant::now() + Duration::from_secs(6);
        while Instant::now() < deadline {
            if let Ok(Some(_)) = self.child.try_wait() {
                return;
            }
            thread::sleep(Duration::from_millis(50));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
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
        self.helper.request("ping", json!({}), Duration::from_secs(3))
    }

    pub fn open(&mut self, deck_id: &str, file: &Path, width: u32, height: u32) -> Result<Value, String> {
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
        let r = self
            .helper
            .request("close", json!({ "deckId": deck_id }), Duration::from_secs(5));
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

/// Verifies that all three existing C# helpers (`ppt-bridge.exe`, `web-bridge.exe`,
/// `key-bridge.exe`) speak their JSON-line protocols unchanged from Rust.
pub fn verify_all_helpers(ppt_file: &Path, web_url: &str, temp_profile: &Path) -> Value {
    let mut report = serde_json::Map::new();

    // 1. key-bridge.exe (--selftest + live ping & set)
    let key_res = match find_helper_exe("key-bridge", "key-bridge.exe") {
        None => json!({ "ok": false, "error": "key-bridge.exe not found" }),
        Some(exe) => {
            let mut cmd = Command::new(&exe);
            cmd.arg("--selftest");
            #[cfg(windows)]
            cmd.creation_flags(CREATE_NO_WINDOW);
            let selftest_ok = cmd.status().map(|s| s.success()).unwrap_or(false);
            let pid = std::process::id().to_string();
            match JsonLineHelper::spawn(&exe, &["--parent", &pid]) {
                Err(e) => json!({ "ok": false, "exe": exe, "selftest_ok": selftest_ok, "error": e }),
                Ok(mut h) => {
                    let ping = h.request("ping", json!({}), Duration::from_secs(3));
                    let set = h.request("set", json!({ "keys": [34, 33] }), Duration::from_secs(3));
                    let clear = h.request("set", json!({ "keys": [] }), Duration::from_secs(3));
                    h.shutdown();
                    json!({
                        "ok": selftest_ok && ping.is_ok() && set.is_ok() && clear.is_ok(),
                        "exe": exe,
                        "selftest_ok": selftest_ok,
                        "ping": ping.unwrap_or_else(|e| json!({ "error": e })),
                        "set": set.unwrap_or_else(|e| json!({ "error": e })),
                        "clear": clear.unwrap_or_else(|e| json!({ "error": e })),
                    })
                }
            }
        }
    };
    report.insert("key_bridge".into(), key_res);

    // 2. web-bridge.exe (ping + open parked WebView2 page + close)
    let web_res = match find_helper_exe("web-bridge", "web-bridge.exe") {
        None => json!({ "ok": false, "error": "web-bridge.exe not found" }),
        Some(exe) => {
            let user_data = temp_profile.to_string_lossy().into_owned();
            match JsonLineHelper::spawn(&exe, &["--user-data", &user_data]) {
                Err(e) => json!({ "ok": false, "exe": exe, "error": e }),
                Ok(mut h) => {
                    let ping = h.request("ping", json!({}), Duration::from_secs(5));
                    let open = h.request(
                        "open",
                        json!({
                            "deckId": "verify-web",
                            "url": web_url,
                            "width": 1280,
                            "height": 720,
                            "x": -3000,
                            "y": 0
                        }),
                        Duration::from_secs(20),
                    );
                    thread::sleep(Duration::from_millis(500));
                    let close = h.request("close", json!({ "deckId": "verify-web" }), Duration::from_secs(5));
                    let evs = h.latest_events();
                    h.shutdown();
                    let open_ok = open
                        .as_ref()
                        .ok()
                        .and_then(|v| v.get("ok"))
                        .and_then(Value::as_bool)
                        == Some(true);
                    json!({
                        "ok": ping.is_ok() && open_ok && close.is_ok(),
                        "exe": exe,
                        "ping": ping.unwrap_or_else(|e| json!({ "error": e })),
                        "open": open.unwrap_or_else(|e| json!({ "error": e })),
                        "close": close.unwrap_or_else(|e| json!({ "error": e })),
                        "event_count": evs.len(),
                    })
                }
            }
        }
    };
    report.insert("web_bridge".into(), web_res);

    // 3. ppt-bridge.exe (ping + open real PPTX + next + prev + close)
    let ppt_res = match PptBridge::start() {
        Err(e) => json!({ "ok": false, "error": e }),
        Ok(mut b) => {
            let exe = b.exe_path().to_path_buf();
            let ping = b.ping();
            let open = if ppt_file.exists() {
                b.open("verify-ppt", ppt_file, 1920, 1080)
            } else {
                Err(format!("PPT file missing: {}", ppt_file.display()))
            };
            let open_ok = open.is_ok();
            let next = if open_ok {
                thread::sleep(Duration::from_millis(300));
                b.next("verify-ppt")
            } else {
                Err("skipped".into())
            };
            let prev = if open_ok {
                thread::sleep(Duration::from_millis(300));
                b.prev("verify-ppt")
            } else {
                Err("skipped".into())
            };
            let close = if open_ok {
                b.close("verify-ppt")
            } else {
                Err("skipped".into())
            };
            let evs = b.events();
            drop(b);
            json!({
                "ok": ping.is_ok() && open_ok && next.is_ok() && prev.is_ok() && close.is_ok(),
                "exe": exe,
                "ping": ping.unwrap_or_else(|e| json!({ "error": e })),
                "open": open.unwrap_or_else(|e| json!({ "error": e })),
                "next": next.unwrap_or_else(|e| json!({ "error": e })),
                "prev": prev.unwrap_or_else(|e| json!({ "error": e })),
                "close": close.unwrap_or_else(|e| json!({ "error": e })),
                "events": evs,
            })
        }
    };
    report.insert("ppt_bridge".into(), ppt_res);

    Value::Object(report)
}
