//! The Rust port of `src/main/park.ts`.

#![forbid(unsafe_code)]

use crate::js;
use serde_json::{Map, Value};

/// A coordinate of a display as JS reads it: a number, or NaN for anything else.
fn coord(d: &Value, key: &str) -> f64 {
    d.get(key).and_then(js::as_number).unwrap_or(f64::NAN)
}

/// `Math.min(...values)`: NaN when any value is NaN.
fn js_min(values: impl Iterator<Item = f64>) -> f64 {
    let mut min = f64::INFINITY;
    for v in values {
        if v.is_nan() {
            return f64::NAN;
        }
        // Math.min treats -0 as smaller than +0.
        if v < min || (v == 0.0 && min == 0.0 && v.is_sign_negative()) {
            min = v;
        }
    }
    min
}

/// Port of `parkAt` (`src/main/park.ts:5`).
pub fn park_at(displays: Vec<Value>, width: f64) -> Result<Value, String> {
    let (x, y) = if displays.is_empty() {
        (-width - 200.0, 0.0)
    } else {
        let left = js_min(displays.iter().map(|d| coord(d, "x")));
        let top = js_min(displays.iter().map(|d| coord(d, "y")));
        (left - width - 200.0, top)
    };
    let mut out = Map::new();
    out.insert("x".into(), js::number(x));
    out.insert("y".into(), js::number(y));
    Ok(Value::Object(out))
}
