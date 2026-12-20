//! The Rust port of `src/main/slideshow/placement.ts`.

#![forbid(unsafe_code)]

use crate::js;
use serde_json::Value;

fn check_prop<'a>(v: &'a Value, prop: &str) -> Result<Option<&'a Value>, String> {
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

/// Port of `nativeSource` (`src/main/slideshow/placement.ts:18`).
pub fn native_source(s: Value) -> Result<Option<String>, String> {
    if is_truthy(check_prop(&s, "black")?) {
        return Ok(None);
    }
    let kv_url_not_null = check_prop(&s, "kvUrl")?.is_none_or(|v| !v.is_null());
    let kv = is_truthy(check_prop(&s, "kv")?);
    let shown = check_prop(&s, "shown")?;
    let shown_is_null = shown.is_some_and(Value::is_null);
    if kv_url_not_null && (kv || shown_is_null) {
        return Ok(None);
    }
    let Some(shown_val) = shown.filter(|v| !v.is_null() && !js::is_undefined(v)) else {
        return Ok(None);
    };
    let playback = shown_val
        .as_object()
        .and_then(|o| o.get("playback"))
        .and_then(Value::as_str);
    if playback != Some("native") {
        return Ok(None);
    }
    Ok(shown_val
        .as_object()
        .and_then(|o| o.get("deckId"))
        .and_then(Value::as_str)
        .map(ToString::to_string))
}
