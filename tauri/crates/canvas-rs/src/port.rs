//! The Rust port of `src/shared/canvas.ts`.

#![forbid(unsafe_code)]

use crate::js;
use serde_json::{Map, Value, json};

const MIN_SIDE: f64 = 320.0;
const MAX_SIDE: f64 = 7680.0;
const MAX_PIXELS: f64 = 3840.0 * 2160.0;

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

fn js_to_string(v: Option<&Value>) -> String {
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
        Value::Array(arr) => arr
            .iter()
            .map(|x| {
                if x.is_null() || js::is_undefined(x) {
                    String::new()
                } else {
                    js_to_string(Some(x))
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".to_string(),
        Value::Number(n) => js::number_to_string(n.as_f64().unwrap_or(f64::NAN)),
    }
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

fn even_side(raw: Option<&Value>) -> Option<f64> {
    let n = raw.and_then(js::as_number)?;
    if !n.is_finite() {
        return None;
    }
    let floored = n.floor();
    Some(floored - (floored % 2.0))
}

fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.min(b)
    }
}

fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}

fn even_down(n: f64) -> f64 {
    let whole = (n + 1e-6).floor();
    whole - (whole % 2.0)
}

fn canvas_obj(width: f64, height: f64) -> Value {
    let mut m = Map::new();
    m.insert("width".into(), js::number(width));
    m.insert("height".into(), js::number(height));
    Value::Object(m)
}

/// Port of `sanitizeCanvas` (`src/shared/canvas.ts:53`).
pub fn sanitize_canvas(raw: Value) -> Result<Option<Value>, String> {
    let Some(r) = plain_object(&raw) else {
        return Ok(None);
    };
    let Some(width) = even_side(r.get("width")) else {
        return Ok(None);
    };
    let Some(height) = even_side(r.get("height")) else {
        return Ok(None);
    };
    if !(MIN_SIDE..=MAX_SIDE).contains(&width) || !(MIN_SIDE..=MAX_SIDE).contains(&height) {
        return Ok(None);
    }
    if width * height > MAX_PIXELS {
        return Ok(None);
    }
    Ok(Some(canvas_obj(width, height)))
}

/// Port of `resolveCanvas` (`src/shared/canvas.ts:68`).
pub fn resolve_canvas(event_canvas: Option<Value>, machine: Value) -> Result<Value, String> {
    if let Some(ev) = event_canvas
        && let Some(Value::Object(mut own)) = sanitize_canvas(ev)?
    {
        own.insert("origin".into(), Value::String("event".into()));
        return Ok(Value::Object(own));
    }
    let m = require_object(&machine, "width")?;
    let mut out = Map::new();
    out.insert(
        "width".into(),
        m.get("width").cloned().unwrap_or_else(js::undefined),
    );
    out.insert(
        "height".into(),
        m.get("height").cloned().unwrap_or_else(js::undefined),
    );
    out.insert("origin".into(), Value::String("default".into()));
    Ok(Value::Object(out))
}

/// Port of `canvasLabel` (`src/shared/canvas.ts:79`).
pub fn canvas_label(c: Value) -> Result<String, String> {
    let o = require_object(&c, "width")?;
    Ok(format!(
        "{}\u{00d7}{} ({})",
        js_to_string(o.get("width")),
        js_to_string(o.get("height")),
        js_to_string(o.get("origin"))
    ))
}

/// Port of `displayCanvas` (`src/shared/canvas.ts:84`).
pub fn display_canvas(d: Option<Value>) -> Result<Option<Value>, String> {
    match d {
        Some(v) if js_truthy(Some(&v)) => sanitize_canvas(v),
        _ => Ok(None),
    }
}

/// Port of `isDeckFit` (`src/shared/canvas.ts:93`).
pub fn is_deck_fit(v: Value) -> Result<bool, String> {
    Ok(matches!(v.as_str(), Some("fit" | "fill" | "stretch")))
}

/// Port of `sanitizeFit` (`src/shared/canvas.ts:98`).
pub fn sanitize_fit(raw: Value) -> Result<String, String> {
    Ok(match raw.as_str() {
        Some("fit" | "fill" | "stretch") => raw.as_str().unwrap_or("fit").to_string(),
        _ => "fit".to_string(),
    })
}

/// Port of `contentRect` (`src/shared/canvas.ts:126`).
pub fn content_rect(canvas: Value, content: Option<Value>, fit: String) -> Result<Value, String> {
    let co = require_object(&canvas, "width")?;
    let cw_val = co.get("width").cloned().unwrap_or_else(js::undefined);
    let ch_val = co.get("height").cloned().unwrap_or_else(js::undefined);
    let whole = || {
        let mut m = Map::new();
        m.insert("x".into(), json!(0));
        m.insert("y".into(), json!(0));
        m.insert("width".into(), cw_val.clone());
        m.insert("height".into(), ch_val.clone());
        Value::Object(m)
    };
    let Some(content_val) = content else {
        return Ok(whole());
    };
    if content_val.is_null() || fit != "fit" {
        return Ok(whole());
    }
    let cnt = require_object(&content_val, "width")?;
    let cw = cnt.get("width").and_then(js::as_number).unwrap_or(f64::NAN);
    let ch = cnt
        .get("height")
        .and_then(js::as_number)
        .unwrap_or(f64::NAN);
    if !(cw.is_finite() && cw > 0.0 && ch.is_finite() && ch > 0.0) {
        return Ok(whole());
    }

    let canvas_w = js_to_number(Some(&cw_val));
    let canvas_h = js_to_number(Some(&ch_val));
    let scale = js_min(canvas_w / cw, canvas_h / ch);
    let width = js_min(canvas_w, js_max(2.0, even_down(cw * scale)));
    let height = js_min(canvas_h, js_max(2.0, even_down(ch * scale)));
    let x = js_max(
        0.0,
        js_min(canvas_w - width, even_down((canvas_w - width) / 2.0)),
    );
    let y = js_max(
        0.0,
        js_min(canvas_h - height, even_down((canvas_h - height) / 2.0)),
    );

    let mut out = Map::new();
    out.insert("x".into(), js::number(x));
    out.insert("y".into(), js::number(y));
    out.insert("width".into(), js::number(width));
    out.insert("height".into(), js::number(height));
    Ok(Value::Object(out))
}

/// Port of `slideShowSize` (`src/shared/canvas.ts:154`).
pub fn slide_show_size(
    canvas: Value,
    slides: Option<Value>,
    screen: Value,
) -> Result<Value, String> {
    let show_box = canvas_obj(1920.0, 1080.0);
    let slide_content = match slides {
        Some(ref s) if !s.is_null() && !js::is_undefined(s) => {
            let so = plain_object(s);
            let sw = so.and_then(|o| o.get("width"));
            let sh = so.and_then(|o| o.get("height"));
            if js_truthy(sw) && js_truthy(sh) {
                let mut m = Map::new();
                m.insert("width".into(), sw.cloned().unwrap_or_else(js::undefined));
                m.insert("height".into(), sh.cloned().unwrap_or_else(js::undefined));
                Some(Value::Object(m))
            } else {
                None
            }
        }
        _ => None,
    };
    let rect = content_rect(show_box, slide_content, "fit".to_string())?;
    let rw = js_to_number(rect.get("width"));
    let rh = js_to_number(rect.get("height"));

    let co = require_object(&canvas, "width")?;
    let cw = js_to_number(co.get("width"));
    let ch = js_to_number(co.get("height"));

    let so = require_object(&screen, "width")?;
    let scw = js_to_number(so.get("width"));
    let sch = js_to_number(so.get("height"));

    let wanted = js_max(cw / 1920.0, ch / 1080.0).ceil();
    let held = js_min(scw / 1920.0, sch / 1080.0).floor();
    let k = js_max(1.0, js_min(wanted, held));
    Ok(canvas_obj(rw * k, rh * k))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_canvas_rounds_even_and_bounds() {
        assert_eq!(
            sanitize_canvas(json!({ "width": 1921, "height": 1081 })).unwrap(),
            Some(json!({ "width": 1920, "height": 1080 }))
        );
        assert_eq!(
            sanitize_canvas(json!({ "width": 7680, "height": 4320 })).unwrap(),
            None
        );
        assert_eq!(
            sanitize_canvas(json!({ "width": 319, "height": 320 })).unwrap(),
            None
        );
    }

    #[test]
    fn content_rect_pillars_4_3_in_16_9() {
        let r = content_rect(
            json!({ "width": 1920, "height": 1080 }),
            Some(json!({ "width": 1440, "height": 1080 })),
            "fit".into(),
        )
        .unwrap();
        assert_eq!(
            r,
            json!({ "x": 240, "y": 0, "width": 1440, "height": 1080 })
        );
    }
}
