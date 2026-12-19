//! The Rust port of `src/main/popout-policy.ts`.

#![forbid(unsafe_code)]

use crate::js;
use serde_json::{Map, Value, json};
use url::Url;

const APP_ORIGIN: &str = "app://bridgecast";
const VISIBLE_MIN_W: f64 = 100.0;
const VISIBLE_MIN_H: f64 = 60.0;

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

fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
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

fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a < b {
        a
    } else if b < a {
        b
    } else if a == 0.0 && a.is_sign_negative() {
        a
    } else {
        b
    }
}

fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a > b {
        a
    } else if b > a {
        b
    } else if a == 0.0 && a.is_sign_positive() {
        a
    } else {
        b
    }
}

fn f64_to_val(n: f64) -> Value {
    if n.is_finite() {
        if n == 0.0 && n.is_sign_negative() {
            return json!({ "$num": "-0" });
        }
        if n.fract() == 0.0 && n >= (i64::MIN as f64) && n <= (i64::MAX as f64) {
            return json!(n as i64);
        }
        serde_json::Number::from_f64(n)
            .map(Value::Number)
            .unwrap_or_else(|| json!({ "$num": "NaN" }))
    } else if n.is_nan() {
        json!({ "$num": "NaN" })
    } else if n.is_sign_positive() {
        json!({ "$num": "Infinity" })
    } else {
        json!({ "$num": "-Infinity" })
    }
}

/// Port of `isPopoutUrl` (`src/main/popout-policy.ts:18`).
pub fn is_popout_url(url: String, dev_url: Option<String>) -> Result<bool, String> {
    let Ok(u) = Url::parse(&url) else {
        return Ok(false);
    };
    if u.path() != "/popout.html" || !u.username().is_empty() || u.password().is_some() {
        return Ok(false);
    }
    if u.scheme() == "app" {
        let host = u.host_str().unwrap_or("");
        return Ok(format!("{}://{host}", u.scheme()) == APP_ORIGIN);
    }
    let Some(dev) = dev_url.filter(|s| !s.is_empty()) else {
        return Ok(false);
    };
    if !u.scheme().starts_with("http") {
        return Ok(false);
    }
    let Ok(du) = Url::parse(&dev) else {
        return Ok(false);
    };
    Ok(u.origin().ascii_serialization() == du.origin().ascii_serialization())
}

/// Port of `parseWindowFeatures` (`src/main/popout-policy.ts:36`).
pub fn parse_window_features(features: String) -> Result<Value, String> {
    let mut out = Map::new();
    for part in features.split(',') {
        let mut it = part.split('=');
        let k = it.next().map(js_trim).unwrap_or("");
        let v = it.next().map(js_trim);
        let name = match k {
            "left" => Some("x"),
            "top" => Some("y"),
            "width" => Some("width"),
            "height" => Some("height"),
            _ => None,
        };
        let n = match v {
            None | Some("") => f64::NAN,
            Some(s) => s.parse::<f64>().unwrap_or(f64::NAN),
        };
        if let Some(key) = name
            && n.is_finite()
        {
            out.insert(key.to_string(), f64_to_val(js::math_round(n)));
        }
    }
    Ok(Value::Object(out))
}

#[derive(Clone, Copy)]
struct BoxF {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

fn read_box(v: &Value) -> Result<BoxF, String> {
    if v.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'x')".into());
    }
    if js::is_undefined(v) {
        return Err("TypeError: Cannot read properties of undefined (reading 'x')".into());
    }
    Ok(BoxF {
        x: js_num(v.get("x")),
        y: js_num(v.get("y")),
        width: js_num(v.get("width")),
        height: js_num(v.get("height")),
    })
}

fn fit_box(b: BoxF, area: BoxF) -> BoxF {
    let width = js_min(b.width, area.width);
    let height = js_min(b.height, area.height);
    BoxF {
        width,
        height,
        x: js_min(js_max(b.x, area.x), area.x + area.width - width),
        y: js_min(js_max(b.y, area.y), area.y + area.height - height),
    }
}

fn read_box_lenient(v: &Value) -> BoxF {
    // `{ ...box }` of null, undefined or a primitive is `{}`: every field reads as NaN.
    BoxF {
        x: js_num(v.get("x")),
        y: js_num(v.get("y")),
        width: js_num(v.get("width")),
        height: js_num(v.get("height")),
    }
}

/// `for (const w of workAreas)`: an array yields its items, a string its characters, anything
/// else is not iterable.
fn iterate(v: &Value) -> Result<Vec<Value>, String> {
    match v {
        Value::Array(a) => Ok(a.clone()),
        Value::String(s) => Ok(s.chars().map(|c| Value::String(c.to_string())).collect()),
        other if js::is_undefined(other) => Err("TypeError: workAreas is not iterable".into()),
        _ => Err("TypeError: workAreas is not iterable".into()),
    }
}

/// Port of `clampToDisplays` (`src/main/popout-policy.ts:59`).
pub fn clamp_to_displays(r#box: Value, work_areas: Value, primary: Value) -> Result<Value, String> {
    let areas = iterate(&work_areas)?;
    let mut best: Option<BoxF> = None;
    let mut best_area = 0.0_f64;
    for w_val in &areas {
        let b = read_box(&r#box)?;
        let w = read_box(w_val)?;
        let ow = js_min(b.x + b.width, w.x + w.width) - js_max(b.x, w.x);
        let oh = js_min(b.y + b.height, w.y + w.height) - js_max(b.y, w.y);
        if ow >= js_min(VISIBLE_MIN_W, b.width)
            && oh >= js_min(VISIBLE_MIN_H, b.height)
            && ow * oh > best_area
        {
            best = Some(w);
            best_area = ow * oh;
        }
    }
    let res = if let Some(best_w) = best {
        fit_box(read_box(&r#box)?, best_w)
    } else {
        let b = read_box_lenient(&r#box);
        let p = read_box(&primary)?;
        let c = fit_box(
            BoxF {
                x: 0.0,
                y: 0.0,
                width: b.width,
                height: b.height,
            },
            BoxF {
                x: 0.0,
                y: 0.0,
                width: p.width,
                height: p.height,
            },
        );
        BoxF {
            width: c.width,
            height: c.height,
            x: p.x + js::math_round((p.width - c.width) / 2.0),
            y: p.y + js::math_round((p.height - c.height) / 2.0),
        }
    };
    Ok(json!({
        "width": f64_to_val(res.width),
        "height": f64_to_val(res.height),
        "x": f64_to_val(res.x),
        "y": f64_to_val(res.y),
    }))
}
