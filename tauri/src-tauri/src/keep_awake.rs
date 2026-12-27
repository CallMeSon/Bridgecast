//! Keeps the displays on while the program is live (`src/main/keep-awake.ts`).

use serde_json::Value;

/// The audience sees a program: something is on air (STANDBY and Off air are not) and an output
/// carries it (`programLive`). `outputs` holds the state of `hdmi`, `omt` and `ndi`.
pub fn program_live(outputs: &Value, program: &Value) -> bool {
    let sends = |id: &str| matches!(outputs[id].as_str(), Some("starting" | "running"));
    (outputs["hdmi"] == "showing" || sends("omt") || sends("ndi"))
        && (!program["shown"].is_null() || program["black"] == true || program["kv"] == true)
}

/// One hold at a time; dropping `H` lets go.
pub struct KeepAwake<H> {
    live: bool,
    hold: Option<H>,
}

impl<H> KeepAwake<H> {
    pub const fn new() -> Self {
        Self {
            live: false,
            hold: None,
        }
    }

    pub fn set(&mut self, live: bool, take: impl FnOnce() -> Result<H, String>) {
        if live == self.live {
            return;
        }
        self.live = live;
        self.hold = None;
        if live {
            match take() {
                Ok(hold) => self.hold = Some(hold),
                Err(why) => {
                    eprintln!("[keep-awake] the displays may turn off during the show: {why}");
                }
            }
        }
    }
}

/// A Windows power request that is on until its handle closes. It belongs to the process, not to
/// the calling thread as `SetThreadExecutionState` does, so Windows also ends it with the app.
#[cfg(windows)]
pub fn power_request() -> Result<std::os::windows::io::OwnedHandle, String> {
    use std::os::windows::io::{FromRawHandle, OwnedHandle};
    use windows::Win32::System::Power::{
        PowerCreateRequest, PowerRequestDisplayRequired, PowerRequestSystemRequired,
        PowerSetRequest,
    };
    use windows::Win32::System::Threading::{
        POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0,
    };
    use windows::core::{PWSTR, w};

    let context = REASON_CONTEXT {
        Version: 0, // POWER_REQUEST_CONTEXT_VERSION
        Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
        Reason: REASON_CONTEXT_0 {
            SimpleReasonString: PWSTR(w!("The program is live").as_ptr().cast_mut()),
        },
    };
    // SAFETY: Windows only reads the context, during the call; the new handle is owned here alone.
    unsafe {
        let request = PowerCreateRequest(&raw const context).map_err(|e| e.to_string())?;
        let owned = OwnedHandle::from_raw_handle(request.0);
        for kind in [PowerRequestDisplayRequired, PowerRequestSystemRequired] {
            PowerSetRequest(request, kind).map_err(|e| e.to_string())?;
        }
        Ok(owned)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::rc::Rc;

    /// One show from start to end, the table of the Electron app.
    #[test]
    fn holds_the_displays_only_while_the_program_is_live() {
        let cases: Vec<Value> =
            serde_json::from_str(include_str!("../../../src/main/keep-awake.cases.json")).unwrap();
        assert!(!cases.is_empty());
        let system = Rc::new(());
        let taken = Cell::new(0);
        let mut awake = KeepAwake::new();
        for c in cases {
            let live = program_live(&c["outputs"], &c["program"]);
            awake.set(live, || {
                taken.set(taken.get() + 1);
                Ok(Rc::clone(&system))
            });
            let on = Rc::strong_count(&system) - 1;
            assert_eq!(live, c["hold"] == true, "{}", c["name"]);
            assert_eq!(on, usize::from(live), "{}", c["name"]);
            assert_eq!(c["taken"], taken.get(), "{}", c["name"]);
        }
    }

    #[test]
    fn a_refused_hold_is_asked_for_once_per_show() {
        let asked = Cell::new(0);
        let mut awake = KeepAwake::<()>::new();
        for live in [true, true, false] {
            awake.set(live, || {
                asked.set(asked.get() + 1);
                Err("refused".into())
            });
        }
        assert_eq!(asked.get(), 1);
    }
}
