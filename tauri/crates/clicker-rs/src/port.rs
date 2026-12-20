//! The Rust port of `src/shared/clicker.ts`.

#![forbid(unsafe_code)]

use crate::js;
use serde_json::Value;

const CLICKER_KEY_IDS: [&str; 10] = [
    "pagedown", "right", "down", "pageup", "left", "up", "b", "period", "f5", "escape",
];

const DEFAULT_CLICKER_KEYS: [&str; 6] = ["pagedown", "right", "down", "pageup", "left", "up"];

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

fn js_str_elem(v: &Value) -> String {
    if v.is_null() || js::is_undefined(v) {
        return String::new();
    }
    if let Some(n) = js::as_number(v) {
        return js::number_to_string(n);
    }
    match v {
        Value::Bool(b) => b.to_string(),
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(js_str_elem).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".to_string(),
        _ => String::new(),
    }
}

/// Port of `sanitizeClickerKeys` (`src/shared/clicker.ts:51`).
pub fn sanitize_clicker_keys(raw: Value) -> Result<Vec<String>, String> {
    let Some(arr) = raw.as_array() else {
        return Ok(DEFAULT_CLICKER_KEYS
            .iter()
            .map(|s| (*s).to_string())
            .collect());
    };
    Ok(CLICKER_KEY_IDS
        .iter()
        .filter(|&&id| arr.iter().any(|v| v.as_str() == Some(id)))
        .map(|s| (*s).to_string())
        .collect())
}

/// Port of `sanitizeGlobalClicker` (`src/shared/clicker.ts:59`).
pub fn sanitize_global_clicker(raw: Value) -> Result<bool, String> {
    Ok(raw.as_bool().unwrap_or(true))
}

/// Port of `shouldRegisterClicker` (`src/shared/clicker.ts:68`).
///
/// `a && b && c && !d` in JS returns the first falsy operand itself, so a missing field gives
/// `undefined`, not `false`.
pub fn should_register_clicker(i: Value) -> Result<Value, String> {
    if i.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'enabled')".into());
    }
    if js::is_undefined(&i) {
        return Err("TypeError: Cannot read properties of undefined (reading 'enabled')".into());
    }
    for key in ["enabled", "operatorOpen", "onAir"] {
        let v = i.get(key).cloned().unwrap_or_else(js::undefined);
        if !js_truthy(Some(&v)) {
            return Ok(v);
        }
    }
    Ok(Value::Bool(!js_truthy(i.get("bridgecastFocused"))))
}

/// Port of `clickerNote` (`src/shared/clicker.ts:96`).
pub fn clicker_note(s: Value) -> Result<Option<String>, String> {
    if s.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'enabled')".into());
    }
    if js::is_undefined(&s) {
        return Err("TypeError: Cannot read properties of undefined (reading 'enabled')".into());
    }
    if !js_truthy(s.get("enabled")) {
        return Ok(None);
    }
    let failed_val = match s.get("failed") {
        None => {
            return Err("TypeError: Cannot read properties of undefined (reading 'length')".into());
        }
        Some(v) if js::is_undefined(v) => {
            return Err("TypeError: Cannot read properties of undefined (reading 'length')".into());
        }
        Some(Value::Null) => {
            return Err("TypeError: Cannot read properties of null (reading 'length')".into());
        }
        Some(v) => v,
    };
    let Some(arr) = failed_val.as_array() else {
        // Non-array with no numeric length > 0 returns null.
        return Ok(None);
    };
    if arr.is_empty() {
        return Ok(None);
    }
    let keys = arr.iter().map(js_str_elem).collect::<Vec<_>>().join(", ");
    if js_truthy(s.get("wayland")) {
        Ok(Some(format!(
            "{keys} could not be claimed. This Linux session (Wayland) may not allow keys outside Bridgecast. The clicker still works while Bridgecast is focused."
        )))
    } else {
        let pronoun = if arr.len() == 1 { "it" } else { "them" };
        Ok(Some(format!(
            "{keys} could not be claimed: another app is using {pronoun}. The clicker still works while Bridgecast is focused."
        )))
    }
}
