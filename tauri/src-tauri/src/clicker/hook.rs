//! The keyboard hook that makes the clicker keys exclusively ours: `key-bridge.exe` over JSON
//! lines, or a recording fake for tests (port of `src/main/key-hook.ts`, `HelperKeyHook` and
//! `FakeKeyHook`; the supervisor is in `mod.rs`).

use super::Event;
use crate::ppt::{HelperCallbacks, JsonLineHelper, find_helper_exe};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// How long the helper may take to answer (`REPLY_MS` in Electron).
const REPLY: Duration = Duration::from_millis(3000);

/// One key hook. Calls block until the helper answers; an error means it is not usable.
pub trait KeyHook: Send {
    fn start(&mut self) -> Result<(), String>;
    /// The virtual keys to take now; an empty list lets every key pass.
    fn set(&mut self, vks: &[u32]) -> Result<(), String>;
    fn ping(&mut self) -> Result<(), String>;
    fn stop(&mut self);
}

/// Where `key-bridge.exe` is (the repo build; a packaged build is not wired yet).
pub fn key_bridge_exe() -> Option<PathBuf> {
    find_helper_exe("key-bridge", "key-bridge.exe")
}

/// `key-bridge.exe`. Its events come back as `Event::Key` / `Event::HookExit` of `generation`.
pub struct HelperKeyHook {
    exe: Option<PathBuf>,
    generation: u64,
    events: Sender<Event>,
    helper: Option<JsonLineHelper>,
}

impl HelperKeyHook {
    pub fn new(exe: Option<PathBuf>, generation: u64, events: Sender<Event>) -> Self {
        Self {
            exe,
            generation,
            events,
            helper: None,
        }
    }

    fn request(&mut self, cmd: &str, body: Value) -> Result<(), String> {
        let helper = self
            .helper
            .as_mut()
            .ok_or_else(|| "The key helper is not running.".to_string())?;
        let reply = helper
            .request(cmd, body, REPLY)
            .map_err(|_| "The key helper stopped.".to_string())?;
        if reply.get("ok").and_then(Value::as_bool) == Some(true) {
            Ok(())
        } else {
            Err(format!("The key helper refused '{cmd}': {reply}"))
        }
    }
}

impl KeyHook for HelperKeyHook {
    fn start(&mut self) -> Result<(), String> {
        let exe = self
            .exe
            .clone()
            .filter(|p| p.exists())
            .ok_or_else(|| "key-bridge.exe not found".to_string())?;
        let pid = std::process::id().to_string();
        let (key_tx, exit_tx, generation) =
            (self.events.clone(), self.events.clone(), self.generation);
        let callbacks = HelperCallbacks {
            on_event: Box::new(move |e| {
                if e.get("event").and_then(Value::as_str) == Some("key")
                    && let Some(vk) = e.get("vk").and_then(Value::as_u64)
                {
                    let _ = key_tx.send(Event::Key {
                        generation,
                        vk: vk as u32,
                    });
                }
            }),
            on_exit: Box::new(move || {
                let _ = exit_tx.send(Event::HookExit { generation });
            }),
        };
        self.helper = Some(JsonLineHelper::spawn_with(
            &exe,
            &["--parent", &pid],
            Some(callbacks),
        )?);
        self.ping()
    }

    fn set(&mut self, vks: &[u32]) -> Result<(), String> {
        self.request("set", json!({ "keys": vks }))
    }

    fn ping(&mut self) -> Result<(), String> {
        self.request("ping", json!({}))
    }

    fn stop(&mut self) {
        // The OS removes the hook with the process, also when the helper is stuck.
        if let Some(mut h) = self.helper.take() {
            h.kill_now();
        }
    }
}

/// What the test route reads and presses; it outlives each fake hook instance.
#[derive(Default)]
pub struct FakeHookShared {
    pub taken: Vec<u32>,
    /// The live hook's generation and event queue, set when the supervisor creates one.
    pub live: Option<(u64, Sender<Event>)>,
}

pub type FakeHookControl = Arc<Mutex<FakeHookShared>>;

/// Test stand-in (`PPT_KEY_HOOK_FAKE`): pressing a key plays it the way the helper reports it.
pub struct FakeKeyHook {
    shared: FakeHookControl,
    missing: bool,
}

impl FakeKeyHook {
    pub fn new(
        shared: FakeHookControl,
        generation: u64,
        events: Sender<Event>,
        missing: bool,
    ) -> Self {
        if let Ok(mut s) = shared.lock() {
            s.live = Some((generation, events));
        }
        Self { shared, missing }
    }
}

impl KeyHook for FakeKeyHook {
    fn start(&mut self) -> Result<(), String> {
        if self.missing {
            Err("fake helper missing".into())
        } else {
            Ok(())
        }
    }

    fn set(&mut self, vks: &[u32]) -> Result<(), String> {
        if let Ok(mut s) = self.shared.lock() {
            s.taken = vks.to_vec();
        }
        Ok(())
    }

    fn ping(&mut self) -> Result<(), String> {
        Ok(())
    }

    fn stop(&mut self) {
        if let Ok(mut s) = self.shared.lock() {
            s.taken.clear();
        }
    }
}

/// False when the key is not taken (it would reach the other app).
pub fn fake_press(shared: &FakeHookControl, vk: u32) -> bool {
    let Ok(s) = shared.lock() else { return false };
    if !s.taken.contains(&vk) {
        return false;
    }
    match &s.live {
        Some((generation, tx)) => tx
            .send(Event::Key {
                generation: *generation,
                vk,
            })
            .is_ok(),
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::channel;

    /// The real helper: starts, answers ping, takes nothing (`set []` passes every key), and its
    /// exit is reported. Needs the built `native/key-bridge`; run with `--ignored`.
    #[test]
    #[ignore = "needs native/key-bridge built (npm run build:key-bridge:win)"]
    fn the_real_helper_starts_answers_and_stops() {
        let (tx, rx) = channel();
        let mut hook = HelperKeyHook::new(key_bridge_exe(), 7, tx);
        hook.start()
            .expect("key-bridge.exe starts and answers ping");
        hook.set(&[]).expect("set [] is accepted");
        hook.ping().expect("ping is answered");
        hook.stop();
        let ev = rx
            .recv_timeout(Duration::from_secs(5))
            .expect("the exit is reported");
        assert!(matches!(ev, Event::HookExit { generation: 7 }));
    }

    #[test]
    fn a_missing_helper_does_not_start() {
        let (tx, _rx) = channel();
        let mut hook = HelperKeyHook::new(Some(PathBuf::from("C:/no/such/key-bridge.exe")), 1, tx);
        assert!(hook.start().is_err());
    }
}
