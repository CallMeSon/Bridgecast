//! The Rust port of `src/shared/settings.ts`.

#![forbid(unsafe_code)]

use crate::js;
use serde_json::{Map, Value};

const MAX_DEVICE_ID: usize = 512;

fn is_marker(o: &Map<String, Value>) -> bool {
    o.len() == 1
        && matches!(
            o.keys().next().map(String::as_str),
            Some(
                "$undefined"
                    | "$utf16"
                    | "$num"
                    | "$bigint"
                    | "$date"
                    | "$regexp"
                    | "$bytes"
                    | "$buffer"
                    | "$map"
                    | "$set"
            )
        )
}

fn plain_object(v: &Value) -> Option<&Map<String, Value>> {
    let o = v.as_object()?;
    if is_marker(o) { None } else { Some(o) }
}

fn is_safe_integer(v: Option<&Value>) -> Option<f64> {
    let n = v.and_then(js::as_number)?;
    if n.is_finite() && n.trunc() == n && n.abs() <= 9_007_199_254_740_991.0 {
        Some(n)
    } else {
        None
    }
}

fn sanitize_volume(raw: Option<&Value>, fallback: f64, max: f64) -> f64 {
    let Some(n) = raw.and_then(js::as_number) else {
        return fallback;
    };
    if !n.is_finite() {
        return fallback;
    }
    js::math_round(n).clamp(0.0, max)
}

fn sanitize_device_id(v: Option<&Value>) -> Value {
    let Some(v) = v else { return Value::Null };
    if let Some(s) = v.as_str() {
        let len = s.encode_utf16().count();
        if len > 0 && len <= MAX_DEVICE_ID {
            return Value::String(s.to_string());
        }
        return Value::Null;
    }
    if let Some(units) = js::string_units(v)
        && !units.is_empty()
        && units.len() <= MAX_DEVICE_ID
    {
        return js::utf16_string(&units);
    }
    Value::Null
}

fn is_audio_route(v: Option<&Value>) -> Option<&'static str> {
    match v.and_then(Value::as_str) {
        Some("local") => Some("local"),
        Some("omt") => Some("omt"),
        Some("both") => Some("both"),
        _ => None,
    }
}

/// Port of `sanitizePptImportFormat` (`src/shared/settings.ts:48`).
pub fn sanitize_ppt_import_format(raw: Value) -> Result<String, String> {
    Ok(match raw.as_str() {
        Some("original") => "original".to_string(),
        _ => "odp".to_string(),
    })
}

/// Port of `sanitizeSendContentOnly` (`src/shared/settings.ts:58`).
pub fn sanitize_send_content_only(raw: Value) -> Result<bool, String> {
    Ok(raw.as_bool().unwrap_or(true))
}

/// Port of `sanitizeWebChrome` (`src/shared/settings.ts:68`).
pub fn sanitize_web_chrome(raw: Value) -> Result<bool, String> {
    Ok(raw.as_bool().unwrap_or(false))
}

/// Port of `sanitizeHdmi` (`src/shared/settings.ts:129`).
pub fn sanitize_hdmi(raw: Value) -> Result<Value, String> {
    let empty = Map::new();
    let h = plain_object(&raw).unwrap_or(&empty);
    let enabled = h.get("enabled").and_then(Value::as_bool).unwrap_or(false);
    let display_id = is_safe_integer(h.get("displayId"))
        .map(js::number)
        .unwrap_or(Value::Null);
    let mut out = Map::new();
    out.insert("enabled".into(), Value::Bool(enabled));
    out.insert("displayId".into(), display_id);
    Ok(Value::Object(out))
}

/// Port of `sanitizeAudio` (`src/shared/settings.ts:141`).
pub fn sanitize_audio(raw: Value) -> Result<Value, String> {
    let empty = Map::new();
    let a = plain_object(&raw).unwrap_or(&empty);
    let device_id = sanitize_device_id(a.get("deviceId"));
    let monitor_device_id = sanitize_device_id(a.get("monitorDeviceId"));
    let muted = a.get("muted").and_then(Value::as_bool).unwrap_or(false);
    let master_volume = sanitize_volume(a.get("masterVolume"), 100.0, 100.0);
    let route = is_audio_route(a.get("route")).unwrap_or("local");
    let monitor = a.get("monitor").and_then(Value::as_bool).unwrap_or(false);
    let mut out = Map::new();
    out.insert("deviceId".into(), device_id);
    out.insert("monitorDeviceId".into(), monitor_device_id);
    out.insert("muted".into(), Value::Bool(muted));
    out.insert("masterVolume".into(), js::number(master_volume));
    out.insert("route".into(), Value::String(route.to_string()));
    out.insert("monitor".into(), Value::Bool(monitor));
    Ok(Value::Object(out))
}

/// Port of `mergeAudio` (`src/shared/settings.ts:159`).
pub fn merge_audio(saved: Value, patch: Value) -> Result<Value, String> {
    let Some(p) = plain_object(&patch) else {
        return Ok(saved);
    };
    let clean = sanitize_audio(patch.clone())?;
    let mut out = if let Some(o) = plain_object(&saved) {
        o.clone()
    } else if let Some(s) = saved.as_str() {
        let mut m = Map::new();
        for (i, unit) in s.encode_utf16().enumerate() {
            m.insert(i.to_string(), js::utf16_string(&[unit]));
        }
        m
    } else if let Some(arr) = saved.as_array() {
        let mut m = Map::new();
        for (i, item) in arr.iter().enumerate() {
            m.insert(i.to_string(), item.clone());
        }
        m
    } else {
        Map::new()
    };
    for key in ["deviceId", "monitorDeviceId"] {
        if let Some(pv) = p.get(key) {
            let empty_or_null = pv.as_str() == Some("") || pv.is_null();
            let clean_val = clean.get(key).cloned().unwrap_or(Value::Null);
            if empty_or_null || !clean_val.is_null() {
                out.insert(key.into(), clean_val);
            }
        }
    }
    if p.get("muted").and_then(Value::as_bool).is_some()
        && let Some(v) = clean.get("muted")
    {
        out.insert("muted".into(), v.clone());
    }
    if p.get("masterVolume")
        .and_then(js::as_number)
        .is_some_and(f64::is_finite)
        && let Some(v) = clean.get("masterVolume")
    {
        out.insert("masterVolume".into(), v.clone());
    }
    if is_audio_route(p.get("route")).is_some()
        && let Some(v) = clean.get("route")
    {
        out.insert("route".into(), v.clone());
    }
    if p.get("monitor").and_then(Value::as_bool).is_some()
        && let Some(v) = clean.get("monitor")
    {
        out.insert("monitor".into(), v.clone());
    }
    Ok(Value::Object(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sanitize_hdmi_and_audio_defaults() {
        assert_eq!(
            sanitize_hdmi(json!({ "enabled": true, "displayId": 1.5 })).unwrap(),
            json!({ "enabled": true, "displayId": null })
        );
        assert_eq!(
            sanitize_audio(json!({ "masterVolume": 150, "route": "bad" })).unwrap(),
            json!({
                "deviceId": null,
                "monitorDeviceId": null,
                "muted": false,
                "masterVolume": 100,
                "route": "local",
                "monitor": false
            })
        );
    }

    #[test]
    fn merge_audio_keeps_saved_on_invalid_patch() {
        let saved = sanitize_audio(json!({ "deviceId": "dev-1", "route": "omt" })).unwrap();
        let merged = merge_audio(
            saved,
            json!({ "deviceId": "", "route": "bogus", "muted": true }),
        )
        .unwrap();
        assert_eq!(merged["deviceId"], Value::Null);
        assert_eq!(merged["route"], json!("omt"));
        assert_eq!(merged["muted"], json!(true));
    }
}
