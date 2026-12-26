//! The one running process of a helper that opens decks (`web-bridge`, `ppt-bridge`): started by
//! the first `start`, asked, and stopped. What its events mean is the engine's part.

use crate::ppt::{HelperCallbacks, JsonLineHelper};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

const SHUTDOWN_WAIT: Duration = Duration::from_secs(5);

/// What the operator reads; `name` and `not_found` are for the log.
pub struct HelperTexts {
    pub name: &'static str,
    pub not_found: &'static str,
    pub start_failed: &'static str,
    pub stopped: &'static str,
    pub refused: &'static str,
}

/// One helper process. `state` is what its engine keeps for as long as this process lives.
pub struct Live<S> {
    pub state: S,
    texts: &'static HelperTexts,
    helper: OnceLock<JsonLineHelper>,
    stopping: AtomicBool,
    exited: AtomicBool,
    /// The helper wrote something: a later exit is not a failed start.
    heard: AtomicBool,
}

impl<S> Live<S> {
    pub fn request(&self, cmd: &str, body: Value, timeout: Duration) -> Result<Value, String> {
        let helper = self
            .helper
            .get()
            .filter(|_| !self.exited.load(Ordering::SeqCst))
            .ok_or(self.texts.stopped)?;
        let reply = helper.request(cmd, body, timeout)?;
        self.heard.store(true, Ordering::SeqCst);
        if reply.get("ok").and_then(Value::as_bool) == Some(true) {
            return Ok(reply);
        }
        Err(reply
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or(self.texts.refused)
            .to_string())
    }

    /// Sends a command without waiting for its answer.
    pub fn post(&self, cmd: &str, body: Value) {
        if let Some(h) = self.helper.get() {
            let _ = h.post(cmd, body);
        }
    }

    pub fn stopping(&self) -> bool {
        self.stopping.load(Ordering::SeqCst)
    }

    /// Closes its input and waits for the end; false when it had to be killed.
    pub fn stop(&self) -> bool {
        let ended = self
            .helper
            .get()
            .is_none_or(|h| h.shutdown_within(SHUTDOWN_WAIT));
        self.exited.store(true, Ordering::SeqCst);
        ended
    }

    pub fn kill(&self) {
        if let Some(h) = self.helper.get() {
            h.kill_now();
        }
    }
}

pub struct HelperOwner<S> {
    texts: &'static HelperTexts,
    exe: PathBuf,
    args: Vec<String>,
    on_start_failure: Box<dyn Fn(&str) + Send + Sync>,
    live: Mutex<Option<Arc<Live<S>>>>,
    /// Held from the check for a running helper until the new one is in `live`.
    starting: Mutex<()>,
    start_error: Mutex<Option<String>>,
}

impl<S: Default + Send + Sync + 'static> HelperOwner<S> {
    pub fn new(
        texts: &'static HelperTexts,
        exe: PathBuf,
        args: Vec<String>,
        on_start_failure: Box<dyn Fn(&str) + Send + Sync>,
    ) -> Arc<Self> {
        Arc::new(Self {
            texts,
            exe,
            args,
            on_start_failure,
            live: Mutex::new(None),
            starting: Mutex::new(()),
            start_error: Mutex::new(None),
        })
    }

    /// The running helper, if there is one.
    pub fn live(&self) -> Option<Arc<Live<S>>> {
        self.live
            .lock()
            .ok()
            .and_then(|l| l.clone())
            .filter(|l| !l.exited.load(Ordering::SeqCst))
    }

    /// The start failure the operator sees, until a later open works.
    pub fn error(&self) -> Option<String> {
        self.start_error.lock().ok().and_then(|e| e.clone())
    }

    pub fn clear_error(&self) {
        if let Ok(mut e) = self.start_error.lock() {
            *e = None;
        }
    }

    /// Takes the running helper out to stop it: from here on its end is no crash.
    pub fn take(&self) -> Option<Arc<Live<S>>> {
        let live = self.live.lock().ok().and_then(|mut l| l.take())?;
        live.stopping.store(true, Ordering::SeqCst);
        (!live.exited.load(Ordering::SeqCst)).then_some(live)
    }

    /// The running helper, started when there is none. Decks that open at once share one start.
    /// `on_gone` is told whether the helper crashed (it had worked, and nobody stopped it).
    pub fn start(
        self: &Arc<Self>,
        on_event: impl Fn(&Arc<Live<S>>, &Value) + Send + 'static,
        on_gone: impl Fn(&Arc<Live<S>>, bool) + Send + Sync + 'static,
    ) -> Result<Arc<Live<S>>, String> {
        let started = {
            let _starting = self.starting.lock();
            self.start_helper(on_event, on_gone)
        };
        // Told without the lock: the app takes its state for this, and may hold it while it opens.
        started.map_err(|reason| self.fail_start(&reason))
    }

    /// Only under `starting`; an error is the reason for the log.
    fn start_helper(
        self: &Arc<Self>,
        on_event: impl Fn(&Arc<Live<S>>, &Value) + Send + 'static,
        on_gone: impl Fn(&Arc<Live<S>>, bool) + Send + Sync + 'static,
    ) -> Result<Arc<Live<S>>, String> {
        if let Some(l) = self.live() {
            return Ok(l);
        }
        if !self.exe.exists() {
            return Err(format!("{} at {}", self.texts.not_found, self.exe.display()));
        }
        let live = Arc::new(Live {
            state: S::default(),
            texts: self.texts,
            helper: OnceLock::new(),
            stopping: AtomicBool::new(false),
            exited: AtomicBool::new(false),
            heard: AtomicBool::new(false),
        });
        let gone = {
            let (me, live) = (Arc::downgrade(self), Arc::clone(&live));
            Arc::new(move |start_failure: bool| {
                if let Some(me) = me.upgrade() {
                    me.gone(&live, start_failure, &on_gone);
                }
            })
        };
        let args: Vec<&str> = self.args.iter().map(String::as_str).collect();
        let helper = JsonLineHelper::spawn(
            &self.exe,
            &args,
            HelperCallbacks {
                on_event: {
                    let (live, gone) = (Arc::clone(&live), Arc::clone(&gone));
                    Box::new(move |ev| {
                        live.heard.store(true, Ordering::SeqCst);
                        if ev["event"] == "exited" {
                            gone(false);
                        } else {
                            on_event(&live, &ev);
                        }
                    })
                },
                on_exit: {
                    let live = Arc::clone(&live);
                    Box::new(move || gone(!live.heard.load(Ordering::SeqCst) && !live.stopping()))
                },
            },
        )?;
        let _ = live.helper.set(helper);
        if let Ok(mut l) = self.live.lock() {
            *l = Some(Arc::clone(&live));
        }
        Ok(live)
    }

    fn gone(&self, live: &Arc<Live<S>>, start_failure: bool, told: impl Fn(&Arc<Live<S>>, bool)) {
        if live.exited.swap(true, Ordering::SeqCst) {
            return;
        }
        if let Ok(mut l) = self.live.lock()
            && l.as_ref().is_some_and(|c| Arc::ptr_eq(c, live))
        {
            *l = None;
        }
        let crashed = !start_failure && !live.stopping();
        if crashed {
            eprintln!("[{}] helper exited", self.texts.name);
        }
        told(live, crashed);
        if start_failure {
            self.fail_start("the helper ended before it answered");
        }
    }

    fn fail_start(&self, reason: &str) -> String {
        eprintln!("[{}] start failed: {reason}", self.texts.name);
        if let Ok(mut e) = self.start_error.lock() {
            *e = Some(self.texts.start_failed.into());
        }
        (self.on_start_failure)(self.texts.start_failed);
        self.texts.start_failed.into()
    }
}
