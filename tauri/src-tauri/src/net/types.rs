//! Shared types of the network output.

use serde_json::{Value, json};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum NetId {
    Omt,
    Ndi,
}

impl NetId {
    pub const ALL: [NetId; 2] = [NetId::Omt, NetId::Ndi];

    pub fn as_str(self) -> &'static str {
        match self {
            NetId::Omt => "omt",
            NetId::Ndi => "ndi",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Off,
    Starting,
    Running,
    Error,
}

impl State {
    pub fn as_str(self) -> &'static str {
        match self {
            State::Off => "off",
            State::Starting => "starting",
            State::Running => "running",
            State::Error => "error",
        }
    }
}

/// `OmtStatus` of `src/shared/omt.ts`.
#[derive(Clone, Debug, PartialEq)]
pub struct NetStatus {
    pub state: State,
    pub connections: i64,
    pub address: Option<String>,
    pub message: Option<String>,
    /// `drops`, `no-receivers` or `no-sound`.
    pub warning: Option<String>,
}

impl NetStatus {
    pub fn off() -> Self {
        Self {
            state: State::Off,
            connections: 0,
            address: None,
            message: None,
            warning: None,
        }
    }

    pub fn starting() -> Self {
        Self {
            state: State::Starting,
            ..Self::off()
        }
    }

    pub fn error(message: &str) -> Self {
        Self {
            state: State::Error,
            message: Some(message.to_string()),
            ..Self::off()
        }
    }

    pub fn to_json(&self) -> Value {
        let mut v = json!({
            "state": self.state.as_str(),
            "connections": self.connections,
            "address": self.address,
        });
        if let Some(m) = &self.message {
            v["message"] = json!(m);
        }
        if let Some(w) = &self.warning {
            v["warning"] = json!(w);
        }
        v
    }
}

/// `Partial<OmtStatus>` the worker reports. `warning: Some(None)` is an explicit `undefined`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct StatusPatch {
    pub state: Option<State>,
    pub connections: Option<i64>,
    pub address: Option<Option<String>>,
    pub message: Option<String>,
    pub warning: Option<Option<String>>,
}

impl StatusPatch {
    /// `{ ...status, ...patch }`, with an explicit `warning: undefined` deleting the key.
    pub fn apply_to(&self, base: &NetStatus) -> NetStatus {
        let mut next = base.clone();
        if let Some(s) = self.state {
            next.state = s;
        }
        if let Some(c) = self.connections {
            next.connections = c;
        }
        if let Some(a) = &self.address {
            next.address = a.clone();
        }
        if let Some(m) = &self.message {
            next.message = Some(m.clone());
        }
        if let Some(w) = &self.warning {
            next.warning = w.clone();
        }
        next
    }
}

/// One target as the settings ask for it.
#[derive(Clone, Debug, PartialEq)]
pub struct TargetSpec {
    pub id: NetId,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TargetSettings {
    pub enabled: bool,
    pub name: String,
}

/// The `omt` and `ndi` slices of the machine settings.
#[derive(Clone, Debug, PartialEq)]
pub struct NetSettings {
    pub omt: TargetSettings,
    pub fps: u32,
    pub ndi: TargetSettings,
}

impl NetSettings {
    pub fn from_settings(settings: &Value) -> Self {
        let t = |k: &str| TargetSettings {
            enabled: settings[k]["enabled"].as_bool().unwrap_or(false),
            name: settings[k]["name"]
                .as_str()
                .unwrap_or("Bridgecast")
                .to_string(),
        };
        let fps = if settings["omt"]["fps"].as_i64() == Some(60) {
            60
        } else {
            30
        };
        Self {
            omt: t("omt"),
            fps,
            ndi: t("ndi"),
        }
    }

    pub fn target(&self, id: NetId) -> &TargetSettings {
        match id {
            NetId::Omt => &self.omt,
            NetId::Ndi => &self.ndi,
        }
    }

    pub fn any_on(&self) -> bool {
        self.omt.enabled || self.ndi.enabled
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Size {
    pub width: u32,
    pub height: u32,
}

/// A rectangle of the picture to send (`ContentRect`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub x: i64,
    pub y: i64,
    pub width: i64,
    pub height: i64,
}

impl Rect {
    /// Lies whole inside a `c`-sized picture (whole-pixel sides were already integers here).
    pub fn inside(&self, c: Size) -> bool {
        self.x >= 0
            && self.y >= 0
            && self.width > 0
            && self.height > 0
            && self.x + self.width <= i64::from(c.width)
            && self.y + self.height <= i64::from(c.height)
    }
}

pub const CREATE_FAILED: &str =
    "OMT could not start. Close other apps that send OMT, then turn OMT off and on.";
pub const LIBRARY_MISSING: &str =
    "OMT could not start: its library is missing. Reinstall Bridgecast.";
pub const NDI_MISSING: &str = "NDI could not start: the NDI Runtime is not installed. Install it from ndi.video, then turn NDI off and on.";
pub const NDI_TOO_OLD: &str =
    "NDI could not start: the installed NDI Runtime is too old. Install NDI 6 from ndi.video.";
pub const NDI_CREATE_FAILED: &str = "NDI could not start. The source name may already be in use, or the network is unavailable. Change the name or turn NDI off and on.";

/// `what`: "could not start" or "stopped".
pub fn capture_failed(id: NetId, what: &str) -> String {
    let name = id.as_str().to_uppercase();
    format!("{name} {what}: Windows refused to capture the output. Turn {name} off and on.")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn patch_with_undefined_warning_deletes_it() {
        let mut base = NetStatus::starting();
        base.warning = Some("drops".into());
        let p = StatusPatch {
            warning: Some(None),
            ..Default::default()
        };
        assert_eq!(p.apply_to(&base).warning, None);
    }

    #[test]
    fn rect_inside() {
        let c = Size {
            width: 100,
            height: 50,
        };
        assert!(
            Rect {
                x: 0,
                y: 0,
                width: 100,
                height: 50
            }
            .inside(c)
        );
        assert!(
            !Rect {
                x: 1,
                y: 0,
                width: 100,
                height: 50
            }
            .inside(c)
        );
        assert!(
            !Rect {
                x: 0,
                y: 0,
                width: 0,
                height: 50
            }
            .inside(c)
        );
    }
}
