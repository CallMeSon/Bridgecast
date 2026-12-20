//! The Rust port of `src/shared/omt.ts`.

#![forbid(unsafe_code)]

use crate::js;
use crate::utf16;
use serde_json::{Value, json};

const MAX_NAME: usize = 64;
const RESTART_WINDOW_MS: f64 = 60_000.0;
const MAX_FAILURES: usize = 3;
const DROP_WINDOW_MS: f64 = 10_000.0;
const DROP_RATIO: f64 = 0.1;
const NO_RECEIVERS_AFTER_MS: f64 = 15_000.0;

const CANVAS_LIVE_NOTICE: &str = "Changing the canvas changes what the audience sees.";
const CANVAS_CHANGE_LIVE: &str =
    "Changing the canvas changes what the audience sees. Change it now?";
const NETWORK_CHANGE_NOTICE: &str = "Receivers will lose the network picture for about a second.";
const NETWORK_CHANGE_CONFIRM: &str =
    "Receivers will lose the network picture for about a second. Change it now?";

fn is_js_ws(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{FEFF}'
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_ws)
}

fn clean_name(raw: Option<&Value>) -> String {
    let Some(s) = raw.and_then(Value::as_str) else {
        return "Bridgecast".to_string();
    };
    let cleaned: String = s
        .chars()
        .filter(|&c| {
            let code = c as u32;
            !(code <= 0x1f || (0x7f..=0x9f).contains(&code))
        })
        .collect();
    let trimmed = js_trim(&cleaned);
    let all = utf16::units(trimmed);
    let sliced = utf16::slice(&all, 0, MAX_NAME);
    let final_s = js_trim(&sliced);
    if final_s.is_empty() {
        "Bridgecast".to_string()
    } else {
        final_s.to_string()
    }
}

fn js_num(v: Option<&Value>) -> f64 {
    let Some(v) = v else {
        return f64::NAN;
    };
    if js::is_undefined(v) {
        return f64::NAN;
    }
    if let Some(n) = js::as_number(v) {
        return n;
    }
    match v {
        Value::Null => 0.0,
        Value::Bool(b) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        Value::String(s) => {
            let t = js_trim(s);
            if t.is_empty() {
                0.0
            } else {
                t.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        _ => f64::NAN,
    }
}

fn js_truthy(v: Option<&Value>) -> bool {
    let Some(v) = v else {
        return false;
    };
    if js::is_undefined(v) {
        return false;
    }
    if let Some(n) = js::as_number(v) {
        return n != 0.0 && !n.is_nan();
    }
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

fn js_str_val(v: Option<&Value>) -> String {
    let Some(v) = v else {
        return "undefined".to_string();
    };
    if js::is_undefined(v) {
        return "undefined".to_string();
    }
    if let Some(n) = js::as_number(v) {
        return js::number_to_string(n);
    }
    match v {
        Value::Null => "null".to_string(),
        Value::Bool(b) => b.to_string(),
        Value::String(s) => s.clone(),
        Value::Array(a) => a
            .iter()
            .map(|e| {
                if e.is_null() || js::is_undefined(e) {
                    String::new()
                } else {
                    js_str_val(Some(e))
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".to_string(),
        Value::Number(_) => unreachable!(),
    }
}

fn is_plain_obj(v: &Value) -> bool {
    v.is_object() && !js::is_undefined(v) && js::as_number(v).is_none()
}

/// Port of `sanitizeOmt` (`src/shared/omt.ts:26`).
pub fn sanitize_omt(raw: Value) -> Result<Value, String> {
    let o = is_plain_obj(&raw).then(|| raw.as_object()).flatten();
    let enabled = o
        .and_then(|m| m.get("enabled"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let name = clean_name(o.and_then(|m| m.get("name")));
    let fps = if o.and_then(|m| m.get("fps")).and_then(js::as_number) == Some(60.0) {
        60
    } else {
        30
    };
    Ok(json!({ "enabled": enabled, "name": name, "fps": fps }))
}

/// Port of `sanitizeNdi` (`src/shared/omt.ts:52`).
pub fn sanitize_ndi(raw: Value) -> Result<Value, String> {
    let o = is_plain_obj(&raw).then(|| raw.as_object()).flatten();
    let enabled = o
        .and_then(|m| m.get("enabled"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let name = clean_name(o.and_then(|m| m.get("name")));
    Ok(json!({ "enabled": enabled, "name": name }))
}

/// Port of `networkOn` (`src/shared/omt.ts:78`).
pub fn network_on(s: Value) -> Result<bool, String> {
    if s.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'omt')".into());
    }
    if js::is_undefined(&s) {
        return Err("TypeError: Cannot read properties of undefined (reading 'omt')".into());
    }
    let omt = s.get("omt");
    let omt_enabled = match omt {
        None => {
            return Err(
                "TypeError: Cannot read properties of undefined (reading 'enabled')".into(),
            );
        }
        Some(v) if js::is_undefined(v) => {
            return Err(
                "TypeError: Cannot read properties of undefined (reading 'enabled')".into(),
            );
        }
        Some(Value::Null) => {
            return Err("TypeError: Cannot read properties of null (reading 'enabled')".into());
        }
        Some(v) => js_truthy(v.get("enabled")),
    };
    if omt_enabled {
        return Ok(true);
    }
    let ndi = s.get("ndi");
    let ndi_enabled = match ndi {
        None => {
            return Err(
                "TypeError: Cannot read properties of undefined (reading 'enabled')".into(),
            );
        }
        Some(v) if js::is_undefined(v) => {
            return Err(
                "TypeError: Cannot read properties of undefined (reading 'enabled')".into(),
            );
        }
        Some(Value::Null) => {
            return Err("TypeError: Cannot read properties of null (reading 'enabled')".into());
        }
        Some(v) => js_truthy(v.get("enabled")),
    };
    Ok(ndi_enabled)
}

/// Port of `restartAllowed` (`src/shared/omt.ts:86`).
pub fn restart_allowed(failures: Vec<f64>, now: f64) -> Result<bool, String> {
    let recent = failures
        .iter()
        .filter(|&&t| now - t < RESTART_WINDOW_MS && t <= now)
        .count();
    Ok(recent < MAX_FAILURES)
}

/// Port of `dropWarning` (`src/shared/omt.ts:97`).
pub fn drop_warning(samples: Value, fps: Value, now: f64) -> Result<bool, String> {
    if js::as_number(&fps) != Some(60.0) {
        return Ok(false);
    }
    // `for (const s of samples)`: an array yields its items, a string its characters.
    let samples: Vec<Value> = match &samples {
        Value::Array(a) => a.clone(),
        Value::String(t) => t.chars().map(|c| Value::String(c.to_string())).collect(),
        _ => return Err("TypeError: samples is not iterable".into()),
    };
    let mut sent = 0.0_f64;
    let mut dropped = 0.0_f64;
    for s in &samples {
        if s.is_null() {
            return Err("TypeError: Cannot read properties of null (reading 'at')".into());
        }
        if js::is_undefined(s) {
            return Err("TypeError: Cannot read properties of undefined (reading 'at')".into());
        }
        let at = js_num(s.get("at"));
        if now - at > DROP_WINDOW_MS || at > now {
            continue;
        }
        sent += js_num(s.get("sent"));
        dropped += js_num(s.get("dropped"));
    }
    let total = sent + dropped;
    Ok(total > 0.0 && dropped / total > DROP_RATIO)
}

/// Port of `audioPlan` (`src/shared/omt.ts:119`).
pub fn audio_plan(
    role: String,
    hdmi_showing: bool,
    network_running: bool,
    route: String,
) -> Result<Value, String> {
    let owner = if role == "hdmi" {
        hdmi_showing
    } else {
        !hdmi_showing && network_running
    };
    Ok(json!({
        "local": owner && route != "omt",
        "tap": role == "omt" && route != "local"
    }))
}

/// Port of `operatorPlays` (`src/shared/omt.ts:135`).
pub fn operator_plays(
    hdmi_showing: bool,
    network_running: bool,
    monitor: bool,
) -> Result<Value, String> {
    let auto = !hdmi_showing && !network_running;
    Ok(json!({ "local": auto || monitor, "auto": auto }))
}

fn conn_gt_zero(st: Option<&Value>) -> bool {
    let Some(v) = st else {
        return false;
    };
    if v.is_null() || js::is_undefined(v) {
        return false;
    }
    let c = v
        .get("connections")
        .filter(|x| !x.is_null() && !js::is_undefined(x));
    let n = match c {
        Some(x) => js_num(Some(x)),
        None => 0.0,
    };
    n > 0.0
}

/// Port of `hasConnections` (`src/shared/omt.ts:170`).
pub fn has_connections(omt: Option<Value>, ndi: Option<Value>) -> Result<bool, String> {
    Ok(conn_gt_zero(omt.as_ref()) || conn_gt_zero(ndi.as_ref()))
}

/// Port of `networkRunning` (`src/shared/omt.ts:175`).
pub fn network_running(omt: Option<Value>, ndi: Option<Value>) -> Result<bool, String> {
    let is_run = |o: Option<&Value>| {
        o.and_then(|v| v.get("state")).and_then(Value::as_str) == Some("running")
    };
    Ok(is_run(omt.as_ref()) || is_run(ndi.as_ref()))
}

/// Port of `canvasChangeConfirm` (`src/shared/omt.ts:180`).
pub fn canvas_change_confirm(on_air: bool, receivers: bool) -> Result<Option<String>, String> {
    if on_air && receivers {
        Ok(Some(format!(
            "{CANVAS_LIVE_NOTICE} {NETWORK_CHANGE_NOTICE} Change it now?"
        )))
    } else if on_air {
        Ok(Some(CANVAS_CHANGE_LIVE.to_string()))
    } else if receivers {
        Ok(Some(NETWORK_CHANGE_CONFIRM.to_string()))
    } else {
        Ok(None)
    }
}

fn badge_for(prefix: &str, s: Option<Value>) -> Value {
    let Some(v) = s.filter(|x| js_truthy(Some(x))) else {
        return json!({ "text": format!("{prefix} off"), "tone": "off" });
    };
    let state = v.get("state").and_then(Value::as_str);
    if state == Some("off") {
        return json!({ "text": format!("{prefix} off"), "tone": "off" });
    }
    if state == Some("error") {
        return json!({ "text": format!("{prefix} error"), "tone": "error" });
    }
    let conn_v = v.get("connections");
    let conn_n = js_num(conn_v);
    if state == Some("running") && conn_n > 0.0 {
        let plural = if conn_v.and_then(js::as_number) == Some(1.0) {
            ""
        } else {
            "s"
        };
        return json!({
            "text": format!("{prefix} · {} receiver{plural}", js_str_val(conn_v)),
            "tone": "ok"
        });
    }
    if state == Some("starting") {
        return json!({ "text": format!("{prefix} starting…"), "tone": "neutral" });
    }
    json!({ "text": format!("{prefix} · no receivers"), "tone": "neutral" })
}

/// Port of `omtBadge` (`src/shared/omt.ts:193`).
pub fn omt_badge(s: Option<Value>) -> Result<Value, String> {
    Ok(badge_for("OMT", s))
}

/// Port of `ndiBadge` (`src/shared/omt.ts:207`).
pub fn ndi_badge(s: Option<Value>) -> Result<Value, String> {
    Ok(badge_for("NDI", s))
}

/// Port of `netShortText` (`src/shared/omt.ts:225`).
pub fn net_short_text(name: String, s: Option<Value>) -> Result<String, String> {
    let Some(v) = s.filter(|x| js_truthy(Some(x))) else {
        return Ok(format!("{name} off"));
    };
    let state = v.get("state").and_then(Value::as_str);
    if state == Some("off") {
        return Ok(format!("{name} off"));
    }
    if state == Some("error") {
        return Ok(name);
    }
    if state == Some("starting") {
        return Ok(format!("{name} …"));
    }
    Ok(format!("{name} {}", js_str_val(v.get("connections"))))
}

/// Port of `noReceiversHint` (`src/shared/omt.ts:238`).
pub fn no_receivers_hint(
    state: Value,
    connections: f64,
    since: Option<f64>,
    now: f64,
) -> Result<bool, String> {
    Ok(state.as_str() == Some("running")
        && connections == 0.0
        && since.is_some_and(|s| now - s >= NO_RECEIVERS_AFTER_MS))
}
