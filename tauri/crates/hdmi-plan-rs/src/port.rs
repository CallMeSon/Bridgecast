//! The Rust port of `src/main/hdmi-plan.ts`.

#![forbid(unsafe_code)]

use crate::js;
use serde_json::{Map, Value, json};

const PRIMARY_TARGET_MESSAGE: &str = "The selected HDMI display is now the Windows main display, so the output is hidden. Choose another display for HDMI output.";
const OPERATOR_DISPLAY: &str = "This display holds the operator window. Move the operator window to another display, or choose a different HDMI display.";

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

fn require_object<'a>(v: &'a Value, prop: &str) -> Result<&'a Map<String, Value>, String> {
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
    Ok(v.as_object().filter(|o| !is_marker(o)).unwrap_or_else(|| {
        static EMPTY: std::sync::OnceLock<Map<String, Value>> = std::sync::OnceLock::new();
        EMPTY.get_or_init(Map::new)
    }))
}

fn js_truthy(v: Option<&Value>) -> bool {
    let Some(v) = v else { return false };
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
        Value::Number(n) => {
            let f = n.as_f64().unwrap_or(0.0);
            f != 0.0 && !f.is_nan()
        }
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn js_strict_eq(a: Option<&Value>, b: Option<&Value>) -> bool {
    let a_undef = a.is_none_or(js::is_undefined);
    let b_undef = b.is_none_or(js::is_undefined);
    if a_undef || b_undef {
        return a_undef && b_undef;
    }
    let (Some(av), Some(bv)) = (a, b) else {
        return false;
    };
    if let (Some(an), Some(bn)) = (js::as_number(av), js::as_number(bv)) {
        return an == bn;
    }
    match (av, bv) {
        (Value::Null, Value::Null) => true,
        (Value::Bool(x), Value::Bool(y)) => x == y,
        (Value::String(x), Value::String(y)) => x == y,
        _ => false,
    }
}

fn js_to_number(v: Option<&Value>) -> f64 {
    let Some(v) = v else { return f64::NAN };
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
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        _ => f64::NAN,
    }
}

fn same_bounds(a: Option<&Value>, b: &Value) -> Result<bool, String> {
    let Some(av) = a else { return Ok(false) };
    if !js_truthy(Some(av)) {
        return Ok(false);
    }
    let ao = require_object(av, "x")?;
    let bo = require_object(b, "x")?;
    Ok(js_strict_eq(ao.get("x"), bo.get("x"))
        && js_strict_eq(ao.get("y"), bo.get("y"))
        && js_strict_eq(ao.get("width"), bo.get("width"))
        && js_strict_eq(ao.get("height"), bo.get("height")))
}

fn pick_display<'a>(
    displays: &'a [Value],
    saved_id: Option<&Value>,
) -> Result<Option<&'a Value>, String> {
    let is_null = saved_id.is_some_and(Value::is_null);
    if is_null {
        for d in displays {
            let o = require_object(d, "primary")?;
            if !js_truthy(o.get("primary")) {
                return Ok(Some(d));
            }
        }
        return Ok(None);
    }
    for d in displays {
        let o = require_object(d, "id")?;
        if js_strict_eq(o.get("id"), saved_id) {
            return Ok(if !js_truthy(o.get("primary")) {
                Some(d)
            } else {
                None
            });
        }
    }
    Ok(None)
}

enum Target<'a> {
    Display(&'a Value),
    Primary,
    None,
}

fn find_target<'a>(
    displays: &'a [Value],
    saved_id: Option<&Value>,
    memo: Option<&Value>,
) -> Result<Target<'a>, String> {
    let is_null = saved_id.is_some_and(Value::is_null);
    if !is_null {
        for d in displays {
            let o = require_object(d, "id")?;
            if js_strict_eq(o.get("id"), saved_id) {
                if js_truthy(o.get("primary")) {
                    return Ok(Target::Primary);
                }
                break;
            }
        }
    }
    if let Some(picked) = pick_display(displays, saved_id)? {
        return Ok(Target::Display(picked));
    }
    let Some(m) = memo else {
        return Ok(Target::None);
    };
    if !js_truthy(Some(m)) {
        return Ok(Target::None);
    }
    let mo = require_object(m, "label")?;
    for d in displays {
        let o = require_object(d, "primary")?;
        if !js_truthy(o.get("primary"))
            && js_strict_eq(o.get("label"), mo.get("label"))
            && js_strict_eq(o.get("width"), mo.get("width"))
            && js_strict_eq(o.get("height"), mo.get("height"))
        {
            return Ok(Target::Display(d));
        }
    }
    Ok(Target::None)
}

/// Port of `planHdmi` (`src/main/hdmi-plan.ts:95`).
pub fn plan_hdmi(
    hdmi: Value,
    displays: Value,
    memo: Option<Value>,
    win: Value,
    operator_id: Option<f64>,
) -> Result<Value, String> {
    let ho = require_object(&hdmi, "enabled")?;
    let memo_val = memo.clone().unwrap_or(Value::Null);
    if !js_truthy(ho.get("enabled")) {
        let wo = require_object(&win, "exists")?;
        let action = if js_truthy(wo.get("exists")) {
            json!({ "type": "destroy" })
        } else {
            json!({ "type": "none" })
        };
        return Ok(json!({
            "action": action,
            "status": { "state": "off" },
            "memo": memo_val,
            "targetId": Value::Null
        }));
    }

    let displays_arr = if displays.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'find')".into());
    } else if js::is_undefined(&displays) {
        return Err("TypeError: Cannot read properties of undefined (reading 'find')".into());
    } else {
        displays
            .as_array()
            .ok_or_else(|| "TypeError: displays.find is not a function".to_string())?
    };

    let saved_id = ho.get("displayId");
    let target = match find_target(displays_arr, saved_id, memo.as_ref())? {
        Target::Display(d) => d,
        Target::Primary => {
            let wo = require_object(&win, "exists")?;
            let action = if js_truthy(wo.get("exists")) && js_truthy(wo.get("visible")) {
                json!({ "type": "hide" })
            } else {
                json!({ "type": "none" })
            };
            return Ok(json!({
                "action": action,
                "status": { "state": "error", "message": PRIMARY_TARGET_MESSAGE },
                "memo": memo_val,
                "targetId": Value::Null
            }));
        }
        Target::None => {
            let wo = require_object(&win, "exists")?;
            let action = if js_truthy(wo.get("exists")) && js_truthy(wo.get("visible")) {
                json!({ "type": "hide" })
            } else {
                json!({ "type": "none" })
            };
            return Ok(json!({
                "action": action,
                "status": { "state": "hidden" },
                "memo": memo_val,
                "targetId": Value::Null
            }));
        }
    };

    let to = require_object(target, "id")?;
    let mut next_memo = Map::new();
    next_memo.insert(
        "id".into(),
        to.get("id").cloned().unwrap_or_else(js::undefined),
    );
    next_memo.insert(
        "label".into(),
        to.get("label").cloned().unwrap_or_else(js::undefined),
    );
    next_memo.insert(
        "width".into(),
        to.get("width").cloned().unwrap_or_else(js::undefined),
    );
    next_memo.insert(
        "height".into(),
        to.get("height").cloned().unwrap_or_else(js::undefined),
    );
    let next_memo_val = Value::Object(next_memo);

    let op_val = operator_id.map(js::number).unwrap_or(Value::Null);
    if js_strict_eq(to.get("id"), Some(&op_val)) {
        let wo = require_object(&win, "exists")?;
        let action = if js_truthy(wo.get("exists")) && js_truthy(wo.get("visible")) {
            json!({ "type": "hide" })
        } else {
            json!({ "type": "none" })
        };
        return Ok(json!({
            "action": action,
            "status": { "state": "error", "message": OPERATOR_DISPLAY },
            "memo": next_memo_val,
            "targetId": Value::Null
        }));
    }

    let bounds = to.get("bounds").cloned().unwrap_or_else(js::undefined);
    let preparing = json!({ "state": "hidden", "message": "Preparing HDMI output\u{2026}" });
    let wo = require_object(&win, "exists")?;
    let (action, status) = if !js_truthy(wo.get("exists")) {
        (json!({ "type": "create", "bounds": bounds }), preparing)
    } else if !js_truthy(wo.get("ready")) {
        let act = if same_bounds(wo.get("bounds"), &bounds)? {
            json!({ "type": "none" })
        } else {
            json!({ "type": "setBounds", "bounds": bounds })
        };
        (act, preparing)
    } else if !js_truthy(wo.get("visible")) {
        (
            json!({ "type": "show", "bounds": bounds }),
            json!({ "state": "showing" }),
        )
    } else {
        let act = if same_bounds(wo.get("bounds"), &bounds)? {
            json!({ "type": "none" })
        } else {
            json!({ "type": "setBounds", "bounds": bounds })
        };
        (act, json!({ "state": "showing" }))
    };

    let target_id = to.get("id").cloned().unwrap_or_else(js::undefined);
    Ok(json!({
        "action": action,
        "status": status,
        "memo": next_memo_val,
        "targetId": target_id
    }))
}

/// Port of `fitDip` (`src/main/hdmi-plan.ts:164`).
pub fn fit_dip(native: f64, sf: f64) -> Result<f64, String> {
    let s = if sf.is_finite() && sf > 0.0 { sf } else { 1.0 };
    let dip = (native / s + 1e-6).floor();
    let px = (dip * s - 1e-6).ceil();
    Ok(if px == native { dip } else { dip + 1.0 })
}

/// Port of `placeRect` (`src/main/hdmi-plan.ts:172`).
pub fn place_rect(d: Value, sf: f64) -> Result<Value, String> {
    let o = require_object(&d, "bounds")?;
    let bounds = o.get("bounds").ok_or_else(|| {
        "TypeError: Cannot read properties of undefined (reading 'x')".to_string()
    })?;
    let bo = require_object(bounds, "x")?;
    let x = bo.get("x").cloned().unwrap_or_else(js::undefined);
    let y = bo.get("y").cloned().unwrap_or_else(js::undefined);
    let width = fit_dip(js_to_number(o.get("width")), sf)?;
    let height = fit_dip(js_to_number(o.get("height")), sf)?;
    let mut out = Map::new();
    out.insert("x".into(), x);
    out.insert("y".into(), y);
    out.insert("width".into(), js::number(width));
    out.insert("height".into(), js::number(height));
    Ok(Value::Object(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fit_dip_avoids_1px_spill() {
        assert_eq!(fit_dip(1920.0, 1.12).unwrap(), 1714.0);
        assert_eq!(fit_dip(1920.0, 1.0).unwrap(), 1920.0);
    }

    #[test]
    fn plan_hdmi_creates_then_shows_when_ready() {
        let displays = json!([
            { "id": 1, "label": "Main", "width": 1920, "height": 1080, "primary": true, "bounds": { "x": 0, "y": 0, "width": 1920, "height": 1080 } },
            { "id": 2, "label": "PJ", "width": 1920, "height": 1080, "primary": false, "bounds": { "x": 1920, "y": 0, "width": 1920, "height": 1080 } },
        ]);
        let p1 = plan_hdmi(
            json!({ "enabled": true, "displayId": 2 }),
            displays.clone(),
            None,
            json!({ "exists": false, "ready": false, "visible": false, "bounds": null }),
            Some(1.0),
        )
        .unwrap();
        assert_eq!(p1["action"]["type"], json!("create"));
        assert_eq!(p1["status"]["state"], json!("hidden"));

        let p2 = plan_hdmi(
            json!({ "enabled": true, "displayId": 2 }),
            displays,
            Some(p1["memo"].clone()),
            json!({ "exists": true, "ready": true, "visible": false, "bounds": { "x": 1920, "y": 0, "width": 1920, "height": 1080 } }),
            Some(1.0),
        )
        .unwrap();
        assert_eq!(p2["action"]["type"], json!("show"));
        assert_eq!(p2["status"]["state"], json!("showing"));
    }
}
