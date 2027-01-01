//! Connects the clicker to the Tauri app: settings, Program, window focus, the key helper and
//! the global shortcuts (the `ClickerDeps` of `src/main/index.ts`).

use super::hook::{
    FakeHookControl, FakeHookShared, FakeKeyHook, HelperKeyHook, KeyHook, key_bridge_exe,
};
use super::{ClickerDeps, ClickerHandle, Event, Focus, Inputs};
use crate::state::AppState;
use serde_json::{Value, json};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

/// Which key hook exists on this machine. Tests never install a real one: with
/// `PPT_OUTPUT_DUMP` only `PPT_KEY_HOOK_FAKE=1|missing` gives one (`keyHookFactory`).
enum HookKind {
    None,
    Helper,
    Fake { missing: bool },
}

fn env_flag(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.is_empty())
}

fn hook_kind(under_test: bool) -> HookKind {
    if !under_test {
        return HookKind::Helper;
    }
    match env_flag("PPT_KEY_HOOK_FAKE").as_deref() {
        Some("1") => HookKind::Fake { missing: false },
        Some("missing") => HookKind::Fake { missing: true },
        _ => HookKind::None,
    }
}

/// Under test no real shortcut is registered: the operator's keyboard stays theirs.
/// `PPT_REAL_SHORTCUTS` (on GitHub, where nobody types) registers them all the same.
fn real_shortcuts(under_test: bool) -> bool {
    !under_test || (cfg!(feature = "e2e") && env_flag("PPT_REAL_SHORTCUTS").is_some())
}

struct RealDeps {
    app: AppHandle,
    state: Arc<Mutex<AppState>>,
    focus: Arc<Focus>,
    kind: HookKind,
    fake: FakeHookControl,
    real_shortcuts: bool,
}

impl ClickerDeps for RealDeps {
    fn inputs(&mut self) -> Inputs {
        let (enabled, on_air, keys) = match self.state.lock() {
            Ok(st) => {
                let s = st.settings.get();
                let keys = s["clickerKeys"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter_map(|v| v.as_str().map(str::to_string))
                            .collect()
                    })
                    .unwrap_or_default();
                (
                    s["globalClicker"].as_bool().unwrap_or(true),
                    st.program.get("shown").is_some_and(|v| !v.is_null()),
                    keys,
                )
            }
            Err(_) => (false, false, Vec::new()),
        };
        Inputs {
            enabled,
            operator_open: self.app.get_webview_window("main").is_some(),
            bridgecast_focused: self.focus.any(),
            on_air,
            keys,
        }
    }

    fn dispatch(&mut self, action: &str) -> Result<(), String> {
        {
            let mut st = self
                .state
                .lock()
                .map_err(|_| "state lock poisoned".to_string())?;
            let (prog, changed, new_owner) = st.dispatch(json!({ "type": action }))?;
            crate::emit_state_and_outputs(&self.app, &mut st, &prog, changed, new_owner)
        };
        Ok(())
    }

    fn on_change(&mut self, status: &Value) {
        let _ = self.app.emit("clicker:status", status);
    }

    fn warn(&mut self, message: &str) {
        eprintln!("{message}");
    }

    fn has_hook(&self) -> bool {
        !matches!(self.kind, HookKind::None)
    }

    fn create_hook(&mut self, generation: u64, events: Sender<Event>) -> Box<dyn KeyHook> {
        match self.kind {
            HookKind::Fake { missing } => Box::new(FakeKeyHook::new(
                Arc::clone(&self.fake),
                generation,
                events,
                missing,
            )),
            _ => Box::new(HelperKeyHook::new(key_bridge_exe(), generation, events)),
        }
    }

    fn register(&mut self, accelerator: &str, events: Sender<Event>) -> bool {
        if !self.real_shortcuts {
            return true;
        }
        let name = accelerator.to_string();
        self.app
            .global_shortcut()
            .on_shortcut(accelerator, move |_app, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    let _ = events.send(Event::Shortcut(name.clone()));
                }
            })
            .is_ok()
    }

    fn unregister(&mut self, accelerator: &str) {
        if self.real_shortcuts {
            let _ = self.app.global_shortcut().unregister(accelerator);
        }
    }
}

/// Starts the clicker thread. `under_test` is `PPT_OUTPUT_DUMP`: no real hook, no real shortcut.
pub fn spawn(app: &AppHandle, state: &Arc<Mutex<AppState>>, under_test: bool) -> ClickerHandle {
    let focus = Arc::new(Focus::default());
    let fake: FakeHookControl = Arc::new(Mutex::new(FakeHookShared::default()));
    let kind = hook_kind(under_test);
    let fake_control = matches!(kind, HookKind::Fake { .. }).then(|| Arc::clone(&fake));
    let deps = RealDeps {
        app: app.clone(),
        state: Arc::clone(state),
        focus: Arc::clone(&focus),
        kind,
        fake,
        real_shortcuts: real_shortcuts(under_test),
    };
    let (actor, handle, rx) = super::new(deps, focus, fake_control);
    let _ = std::thread::Builder::new()
        .name("clicker".into())
        .spawn(move || actor.run(rx));
    handle
}

#[cfg(test)]
mod tests {
    use super::super::CLICKER_KEYS;
    use super::{HookKind, hook_kind, real_shortcuts};
    use tauri_plugin_global_shortcut::Shortcut;

    #[test]
    fn a_test_run_installs_no_real_keyboard_hook() {
        assert!(!matches!(hook_kind(true), HookKind::Helper));
    }

    #[test]
    fn a_test_run_takes_no_real_key_and_the_installed_app_does() {
        assert!(!real_shortcuts(true));
        assert!(real_shortcuts(false));
    }

    /// Every accelerator the clicker claims must be one the shortcut plugin understands.
    #[test]
    fn every_clicker_accelerator_parses() {
        for k in CLICKER_KEYS {
            assert!(
                k.accelerator.parse::<Shortcut>().is_ok(),
                "{} does not parse",
                k.accelerator
            );
        }
    }
}
