//! The Rust port of `src/main/web/host-rules.ts`.

#![forbid(unsafe_code)]

use crate::js;
use serde_json::{Value, json};
use url::Url;

const DECK_NAME_MAX: usize = 120;
const ERR_ABORTED: f64 = -3.0;
const GOOGLE_VERIFY: &str = "Google asks this PC to verify it is not a robot (unusual traffic). Open Prepare and finish the check, or use another web address.";

fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{000B}' | '\u{000C}' | '\r' | ' ' | '\u{00A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

fn is_cc_or_cf(c: char) -> bool {
    c.is_control()
        || matches!(
            c as u32,
            0x00AD
                | 0x0600..=0x0605
                | 0x061C
                | 0x06DD
                | 0x070F
                | 0x0890..=0x0891
                | 0x08E2
                | 0x180E
                | 0x200B..=0x200F
                | 0x202A..=0x202E
                | 0x2060..=0x2064
                | 0x2066..=0x206F
                | 0xFEFF
                | 0xFFF9..=0xFFFB
                | 0x110BD
                | 0x110CD
                | 0x13430..=0x1343F
                | 0x1BCA0..=0x1BCA3
                | 0x1D173..=0x1D17A
                | 0xE0001
                | 0xE0020..=0xE007F
        )
}

fn web_domain(url: &str) -> String {
    let Ok(parsed) = Url::parse(url) else {
        return url.to_string();
    };
    let host = parsed.host_str().unwrap_or("");
    if host.len() >= 4 && host.as_bytes()[..4].eq_ignore_ascii_case(b"www.") {
        host[4..].to_string()
    } else {
        host.to_string()
    }
}

fn check_object_prop<'a>(v: &'a Value, prop: &str) -> Result<Option<&'a Value>, String> {
    if v.is_null() {
        return Err(format!(
            "TypeError: Cannot read properties of null (reading '{prop}')"
        ));
    }
    if js::is_undefined(v) {
        return Err(format!(
            "TypeError: Cannot read properties of undefined (reading '{prop}')"
        ));
    }
    Ok(v.as_object().and_then(|o| o.get(prop)))
}

fn is_truthy(v: Option<&Value>) -> bool {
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
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn format_js_num(n: f64) -> String {
    if n.is_nan() {
        "NaN".into()
    } else if n.is_infinite() {
        if n.is_sign_positive() {
            "Infinity".into()
        } else {
            "-Infinity".into()
        }
    } else if n == 0.0 {
        "0".into()
    } else if n.fract() == 0.0 && n.abs() < 1e21 {
        format!("{:.0}", n)
    } else {
        n.to_string()
    }
}

fn format_js_val(v: Option<&Value>) -> String {
    let Some(v) = v else {
        return "undefined".into();
    };
    if js::is_undefined(v) {
        return "undefined".into();
    }
    if let Some(n) = js::as_number(v) {
        return format_js_num(n);
    }
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::String(s) => s.clone(),
        Value::Number(n) => n
            .as_f64()
            .map(format_js_num)
            .unwrap_or_else(|| n.to_string()),
        Value::Array(_) => "".into(),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// Port of `webDeckName` (`src/main/web/host-rules.ts:34`).
pub fn web_deck_name(title: String, url: String) -> Result<String, String> {
    let mut collapsed = String::with_capacity(title.len());
    let mut in_space = false;
    for ch in title.chars() {
        let c = if is_cc_or_cf(ch) { ' ' } else { ch };
        if is_js_space(c) {
            if !collapsed.is_empty() && !in_space {
                collapsed.push(' ');
                in_space = true;
            }
        } else {
            collapsed.push(c);
            in_space = false;
        }
    }
    let clean = collapsed.trim_matches(is_js_space);
    if clean.is_empty() {
        return Ok(web_domain(&url));
    }
    let cut: String = clean.chars().take(DECK_NAME_MAX).collect();
    Ok(cut.trim_matches(is_js_space).to_string())
}

/// Port of `mergeDisableFeatures` (`src/main/web/host-rules.ts:44`).
pub fn merge_disable_features(existing: String, feature: String) -> Result<String, String> {
    let mut list: Vec<&str> = existing
        .split(',')
        .map(|f| f.trim_matches(is_js_space))
        .filter(|f| !f.is_empty())
        .collect();
    if !list.contains(&feature.as_str()) {
        list.push(&feature);
    }
    Ok(list.join(","))
}

/// Port of `isAppPageUrl` (`src/main/web/host-rules.ts:58`).
pub fn is_app_page_url(url: String, app: Value) -> Result<bool, String> {
    let Ok(parsed) = Url::parse(&url) else {
        return Ok(false);
    };
    if parsed.path() == "/popout.html" {
        return Ok(false);
    }
    if parsed.scheme() == "app" {
        let origin = check_object_prop(&app, "origin")?;
        let host = match (parsed.host_str(), parsed.port()) {
            (Some(h), Some(p)) => format!("{h}:{p}"),
            (Some(h), None) => h.to_string(),
            (None, _) => String::new(),
        };
        let want = format!("{}:/{}{host}", parsed.scheme(), "/");
        let matches_origin = origin.and_then(Value::as_str) == Some(want.as_str());
        return Ok(matches_origin
            && parsed.username().is_empty()
            && parsed.path() == "/index.html");
    }
    let dev = check_object_prop(&app, "dev")?;
    if is_truthy(dev)
        && let Some(dev_str) = dev.and_then(Value::as_str)
        && let Ok(dev_url) = Url::parse(dev_str)
        && parsed.origin().ascii_serialization() == dev_url.origin().ascii_serialization()
        && parsed.scheme().starts_with("http")
    {
        return Ok(true);
    }
    Ok(false)
}

/// Port of `failLoadIsError` (`src/main/web/host-rules.ts:90`).
pub fn fail_load_is_error(error_code: f64, is_main_frame: bool) -> Result<bool, String> {
    Ok(is_main_frame && error_code != ERR_ABORTED)
}

/// Port of `frameSenderAllowed` (`src/main/web/host-rules.ts:102`).
pub fn frame_sender_allowed(role: String, outputs_active: Value) -> Result<Value, String> {
    match role.as_str() {
        "hdmi" => Ok(check_object_prop(&outputs_active, "hdmi")?
            .cloned()
            .unwrap_or_else(js::undefined)),
        "omt" => Ok(check_object_prop(&outputs_active, "omt")?
            .cloned()
            .unwrap_or_else(js::undefined)),
        "operator" => {
            let hdmi = is_truthy(check_object_prop(&outputs_active, "hdmi")?);
            if hdmi {
                return Ok(Value::Bool(false));
            }
            let omt = is_truthy(check_object_prop(&outputs_active, "omt")?);
            Ok(Value::Bool(!omt))
        }
        _ => Ok(Value::Bool(false)),
    }
}

/// Port of `updateCaptureWarnings` (`src/main/web/host-rules.ts:123`).
pub fn update_capture_warnings(
    list: Value,
    output: Option<String>,
    deck_id: String,
    failed: bool,
    outputs_active: Value,
    kind: Option<String>,
) -> Result<Vec<Value>, String> {
    let mut next: Vec<Value> = match list {
        Value::Array(a) => a,
        Value::String(s) => s.chars().map(|c| Value::String(c.to_string())).collect(),
        _ => return Err("TypeError: list is not iterable".into()),
    };
    if let Some(out) = output.filter(|s| !s.is_empty()) {
        if failed {
            let w = if kind.as_deref() == Some("slides") {
                json!({ "output": out, "deckId": deck_id, "kind": "slides" })
            } else {
                json!({ "output": out, "deckId": deck_id })
            };
            next.retain(|x| x.get("output").and_then(Value::as_str) != Some(out.as_str()));
            next.push(w);
        } else {
            next.retain(|w| {
                !(w.get("output").and_then(Value::as_str) == Some(out.as_str())
                    && w.get("deckId").and_then(Value::as_str) == Some(deck_id.as_str()))
            });
        }
    }
    let mut kept = Vec::with_capacity(next.len());
    for w in next {
        let key = w
            .get("output")
            .and_then(Value::as_str)
            .unwrap_or("undefined");
        if is_truthy(check_object_prop(&outputs_active, key)?) {
            kept.push(w);
        }
    }
    Ok(kept)
}

/// Port of `verificationWall` (`src/main/web/host-rules.ts:158`).
pub fn verification_wall(url: String) -> Result<Option<String>, String> {
    let Ok(parsed) = Url::parse(&url) else {
        return Ok(None);
    };
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    let google = host == "google.com" || host.ends_with(".google.com");
    if google && parsed.path().starts_with("/sorry") {
        Ok(Some(GOOGLE_VERIFY.to_string()))
    } else {
        Ok(None)
    }
}

/// Port of `holdBeforeNavigate` (`src/main/web/host-rules.ts:175`).
pub fn hold_before_navigate(s: Value) -> Result<Value, String> {
    let live = check_object_prop(&s, "live")?
        .cloned()
        .unwrap_or_else(js::undefined);
    if !is_truthy(Some(&live)) {
        return Ok(live);
    }
    if is_truthy(check_object_prop(&s, "frozen")?) {
        return Ok(Value::Bool(false));
    }
    Ok(Value::Bool(!is_truthy(check_object_prop(&s, "held")?)))
}

/// Port of `prepareInputAllowed` (`src/main/web/host-rules.ts:183`).
pub fn prepare_input_allowed(
    role: String,
    deck_id: String,
    prepare_deck: Option<String>,
) -> Result<bool, String> {
    Ok(role != "prepare" || prepare_deck.as_deref() == Some(deck_id.as_str()))
}

/// Port of `heldAckRoles` (`src/main/web/host-rules.ts:192`).
pub fn held_ack_roles(outputs_active: Value) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    for role in ["hdmi", "omt", "operator"] {
        let v = frame_sender_allowed(role.to_string(), outputs_active.clone())?;
        if is_truthy(Some(&v)) {
            out.push(role.to_string());
        }
    }
    Ok(out)
}

/// Port of `pageSizeWarning` (`src/main/web/host-rules.ts:236`).
pub fn page_size_warning(actual: Vec<f64>, canvas: Value) -> Result<Option<String>, String> {
    let w = actual.first().copied();
    let h = actual.get(1).copied();
    let cw = check_object_prop(&canvas, "width")?;
    let w_eq = match (w, cw.and_then(js::as_number)) {
        (Some(a), Some(b)) => a == b,
        (None, None) => cw.is_none_or(js::is_undefined),
        _ => false,
    };
    if w_eq {
        let ch = check_object_prop(&canvas, "height")?;
        let h_eq = match (h, ch.and_then(js::as_number)) {
            (Some(a), Some(b)) => a == b,
            (None, None) => ch.is_none_or(js::is_undefined),
            _ => false,
        };
        if h_eq {
            return Ok(None);
        }
    }
    let ch = check_object_prop(&canvas, "height")?;
    let w_s = w.map_or_else(|| "undefined".to_string(), format_js_num);
    let h_s = h.map_or_else(|| "undefined".to_string(), format_js_num);
    let cw_s = format_js_val(cw);
    let ch_s = format_js_val(ch);
    Ok(Some(format!(
        "The web page is {w_s}x{h_s} on this PC, not the canvas size {cw_s}x{ch_s}. The output shows it stretched. Use a smaller canvas, or check the display settings."
    )))
}
