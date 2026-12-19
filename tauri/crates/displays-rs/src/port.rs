//! The Rust port of `src/shared/displays.ts`.

#![forbid(unsafe_code)]

use crate::js;
use serde_json::{Map, Value, json};

const NO_SECOND: &str = "No second display detected. Connect HDMI, then set Windows to Extend mode (Win+P, then Extend).";
const OP_DISP: &str = "This display holds the operator window. Move the operator window to another display, or choose a different HDMI display.";
const BAD_HDMI: &str =
    "The HDMI settings are not valid. Close the output panel, then open it again.";
const MARKERS: &str = " $undefined $utf16 $num $bigint $date $regexp $bytes $buffer $map $set ";

fn plain_obj(v: &Value) -> Option<&Map<String, Value>> {
    let o = v.as_object()?;
    let m = o.len() == 1
        && o.keys()
            .next()
            .is_some_and(|k| MARKERS.contains(&format!(" {k} ")));
    (!m).then_some(o)
}

fn check_target(v: &Value, prop: &str) -> Result<(), String> {
    if v.is_null() || js::is_undefined(v) {
        let what = if v.is_null() { "null" } else { "undefined" };
        return Err(format!(
            "TypeError: Cannot read properties of {what} (reading '{prop}')"
        ));
    }
    Ok(())
}

fn req_obj<'a>(v: &'a Value, prop: &str) -> Result<&'a Map<String, Value>, String> {
    check_target(v, prop)?;
    static EMPTY: std::sync::OnceLock<Map<String, Value>> = std::sync::OnceLock::new();
    Ok(plain_obj(v).unwrap_or_else(|| EMPTY.get_or_init(Map::new)))
}

fn req_arr(v: &Value) -> Result<&[Value], String> {
    check_target(v, "find")?;
    v.as_array()
        .map(Vec::as_slice)
        .ok_or_else(|| "TypeError: displays.find is not a function".into())
}

fn truthy(v: Option<&Value>) -> bool {
    match v.filter(|x| !js::is_undefined(x)) {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => !s.is_empty(),
        Some(x) => js::as_number(x).is_none_or(|n| n != 0.0 && !n.is_nan()),
    }
}

fn strict_eq(a: Option<&Value>, b: Option<&Value>) -> bool {
    let (a, b) = (
        a.filter(|x| !js::is_undefined(x)),
        b.filter(|x| !js::is_undefined(x)),
    );
    match (a, b) {
        (None, None) => true,
        (Some(av), Some(bv)) => match (js::as_number(av), js::as_number(bv)) {
            (Some(x), Some(y)) => x == y,
            _ => {
                matches!((av, bv), (Value::Null, Value::Null))
                    || matches!((av, bv), (Value::Bool(x), Value::Bool(y)) if x == y)
                    || matches!((av, bv), (Value::String(x), Value::String(y)) if x == y)
            }
        },
        _ => false,
    }
}

fn to_num(v: Option<&Value>) -> f64 {
    match v.filter(|x| !js::is_undefined(x)) {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => f64::from(*b),
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse().unwrap_or(f64::NAN)
            }
        }
        Some(x) => js::as_number(x).unwrap_or(f64::NAN),
    }
}

fn to_str(v: Option<&Value>) -> String {
    match v.filter(|x| !js::is_undefined(x)) {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(arr)) => arr
            .iter()
            .map(|x| {
                if x.is_null() || js::is_undefined(x) {
                    String::new()
                } else {
                    to_str(Some(x))
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(x) => js::as_number(x).map_or_else(|| "[object Object]".into(), js::number_to_string),
    }
}

fn safe_int(v: Option<&Value>) -> Option<f64> {
    v.and_then(js::as_number)
        .filter(|&n| n.is_finite() && n.trunc() == n && n.abs() <= 9_007_199_254_740_991.0)
}

fn spread_obj(v: &Value) -> Map<String, Value> {
    if let Some(o) = plain_obj(v) {
        o.clone()
    } else if let Some(s) = v.as_str() {
        s.encode_utf16()
            .enumerate()
            .map(|(i, u)| (i.to_string(), js::utf16_string(&[u])))
            .collect()
    } else if let Some(arr) = v.as_array() {
        arr.iter()
            .enumerate()
            .map(|(i, x)| (i.to_string(), x.clone()))
            .collect()
    } else {
        Map::new()
    }
}

/// Port of `isHdmiCandidate` (`src/shared/displays.ts:29`).
pub fn is_hdmi_candidate(d: Value, operator_id: Value) -> Result<bool, String> {
    let o = req_obj(&d, "primary")?;
    Ok(!truthy(o.get("primary")) && !strict_eq(o.get("id"), Some(&operator_id)))
}

/// Port of `pickDisplay` (`src/shared/displays.ts:38`).
pub fn pick_display(displays: Value, saved_id: Value) -> Result<Option<Value>, String> {
    for d in req_arr(&displays)? {
        if saved_id.is_null() {
            if !truthy(req_obj(d, "primary")?.get("primary")) {
                return Ok(Some(d.clone()));
            }
        } else {
            let o = req_obj(d, "id")?;
            if strict_eq(o.get("id"), Some(&saved_id)) {
                return Ok((!truthy(o.get("primary"))).then(|| d.clone()));
            }
        }
    }
    Ok(None)
}

/// Port of `nativeLength` (`src/shared/displays.ts:58`).
pub fn native_length(dip: f64, scale_factor: f64) -> Result<f64, String> {
    let sf = if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    };
    let (max, min) = (
        (dip * sf + 1e-6).floor(),
        ((dip - 1.0) * sf + 1e-6).floor() + 1.0,
    );
    let mut px = max;
    while px >= min {
        if px % 2.0 == 0.0 {
            return Ok(px);
        }
        if px - 1.0 == px {
            break;
        }
        px -= 1.0;
    }
    Ok(max)
}

/// Port of `toDisplayInfo` (`src/shared/displays.ts:66`).
pub fn to_display_info(d: Value, primary_id: f64, index: f64) -> Result<Value, String> {
    let o = req_obj(&d, "scaleFactor")?;
    let sf = o
        .get("scaleFactor")
        .and_then(js::as_number)
        .filter(|&v| v.is_finite() && v > 0.0)
        .unwrap_or(1.0);
    let label = o
        .get("label")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map_or_else(
            || format!("Display {}", js::number_to_string(index + 1.0)),
            str::to_string,
        );
    let undef = js::undefined();
    let size = req_obj(o.get("size").unwrap_or(&undef), "width")?;
    Ok(json!({
        "id": o.get("id").cloned().unwrap_or_else(js::undefined),
        "label": label,
        "width": js::number(native_length(to_num(size.get("width")), sf)?),
        "height": js::number(native_length(to_num(size.get("height")), sf)?),
        "primary": strict_eq(o.get("id"), Some(&js::number(primary_id))),
    }))
}

/// Port of `displayText` (`src/shared/displays.ts:78`).
pub fn display_text(d: Value) -> Result<String, String> {
    let o = req_obj(&d, "label")?;
    let t = format!(
        "{} \u{00b7} {}\u{00d7}{}",
        to_str(o.get("label")),
        to_str(o.get("width")),
        to_str(o.get("height"))
    );
    if truthy(o.get("primary")) {
        Ok(format!("{t} (main display, operator)"))
    } else if truthy(o.get("operator")) {
        Ok(format!("{t} (operator display)"))
    } else {
        Ok(t)
    }
}

/// Port of `hdmiSettingsError` (`src/shared/displays.ts:94`).
pub fn hdmi_settings_error(
    v: Value,
    displays: Value,
    operator_id: Value,
) -> Result<Option<String>, String> {
    let Some(o) = plain_obj(&v) else {
        return Ok(Some(BAD_HDMI.into()));
    };
    let Some(enabled) = o.get("enabled").and_then(Value::as_bool) else {
        return Ok(Some(BAD_HDMI.into()));
    };
    let disp_id = o.get("displayId");
    if !(disp_id.is_some_and(Value::is_null) || safe_int(disp_id).is_some()) {
        return Ok(Some(BAD_HDMI.into()));
    }
    if !enabled {
        return Ok(None);
    }
    let arr = req_arr(&displays)?;
    if let Some(id) = safe_int(disp_id) {
        let id_val = js::number(id);
        for x in arr {
            if strict_eq(req_obj(x, "id")?.get("id"), Some(&id_val)) {
                if truthy(x.get("primary")) {
                    return Ok(Some("The main display (operator) cannot be used for HDMI output. Choose the second display.".into()));
                }
                return Ok(strict_eq(Some(&id_val), Some(&operator_id)).then(|| OP_DISP.into()));
            }
        }
        return Ok(Some(
            "The selected display is not connected. Reconnect it, or choose another display."
                .into(),
        ));
    }
    let mut non_primary = false;
    for d in arr {
        if !truthy(req_obj(d, "primary")?.get("primary")) {
            non_primary = true;
            break;
        }
    }
    if !non_primary {
        return Ok(Some(NO_SECOND.into()));
    }
    for d in arr {
        if is_hdmi_candidate(d.clone(), operator_id.clone())? {
            return Ok(None);
        }
    }
    Ok(Some(OP_DISP.into()))
}

/// Port of `resolveHdmi` (`src/shared/displays.ts:127`).
pub fn resolve_hdmi(
    h: Value,
    displays: Value,
    operator_id: Option<Value>,
) -> Result<Value, String> {
    let op = operator_id
        .filter(|v| !js::is_undefined(v))
        .unwrap_or(Value::Null);
    let o = req_obj(&h, "enabled")?;
    if !truthy(o.get("enabled")) || !o.get("displayId").is_some_and(Value::is_null) {
        return Ok(Value::Object(spread_obj(&h)));
    }
    let mut picked = Value::Null;
    for d in req_arr(&displays)? {
        if is_hdmi_candidate(d.clone(), op.clone())? {
            picked = d
                .get("id")
                .filter(|v| !js::is_undefined(v))
                .cloned()
                .unwrap_or(Value::Null);
            break;
        }
    }
    Ok(json!({ "enabled": true, "displayId": picked }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_length_handles_windows_fractional_scaling() {
        assert_eq!(native_length(1715.0, 1.12).unwrap(), 1920.0);
        assert_eq!(native_length(1098.0, 1.75).unwrap(), 1920.0);
        assert_eq!(native_length(1920.0, 1.0).unwrap(), 1920.0);
    }

    #[test]
    fn hdmi_settings_error_rejects_primary_and_operator() {
        let ds = json!([{ "id": 1, "primary": true }, { "id": 2, "primary": false }]);
        assert!(
            hdmi_settings_error(
                json!({ "enabled": true, "displayId": 1 }),
                ds.clone(),
                json!(1)
            )
            .unwrap()
            .unwrap()
            .contains("main display")
        );
        assert_eq!(
            hdmi_settings_error(json!({ "enabled": true, "displayId": 2 }), ds, json!(1)).unwrap(),
            None
        );
    }
}
