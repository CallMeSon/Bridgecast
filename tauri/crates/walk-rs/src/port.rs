//! The Rust port of `src/main/slideshow/walk.ts`.

#![forbid(unsafe_code)]

use crate::js;
use serde_json::{Value, json};

fn js_truthy(v: &Value) -> bool {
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

/// `v[name]` as JS reads it: a throw for null and undefined, `undefined` for what is not there.
fn prop(v: &Value, name: &str) -> Result<Value, String> {
    if v.is_null() || js::is_undefined(v) {
        let what = if v.is_null() { "null" } else { "undefined" };
        return Err(format!(
            "TypeError: Cannot read properties of {what} (reading '{name}')"
        ));
    }
    let index = name.parse::<usize>().ok();
    Ok(match v {
        Value::Object(m) => m.get(name).cloned().unwrap_or_else(js::undefined),
        Value::Array(a) => {
            if name == "length" {
                js::number(a.len() as f64)
            } else {
                index
                    .and_then(|i| a.get(i).cloned())
                    .unwrap_or_else(js::undefined)
            }
        }
        Value::String(s) => {
            let units: Vec<u16> = s.encode_utf16().collect();
            if name == "length" {
                js::number(units.len() as f64)
            } else {
                index
                    .and_then(|i| units.get(i))
                    .map_or_else(js::undefined, |u| js::utf16_string(&[*u]))
            }
        }
        _ => js::undefined(),
    })
}

/// JS `ToNumber` for the values a slide count can hold.
fn to_number(v: &Value) -> f64 {
    if js::is_undefined(v) {
        return f64::NAN;
    }
    if let Some(n) = js::as_number(v) {
        return n;
    }
    match v {
        Value::Null => 0.0,
        Value::Bool(b) => f64::from(u8::from(*b)),
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        Value::Array(a) if a.is_empty() => 0.0,
        _ => f64::NAN,
    }
}

/// `Math.max(0, n)`: NaN stays NaN.
fn max0(n: f64) -> f64 {
    if n.is_nan() { n } else { n.max(0.0) }
}

fn is_integer_value(v: &Value) -> Option<f64> {
    js::as_number(v).filter(|n| n.is_finite() && n.fract() == 0.0)
}

/// `Math.max(0, slides[i].clicks)`.
fn clicks_at(slides: &Value, i: f64) -> Result<f64, String> {
    let slide = prop(slides, &js::number_to_string(i))?;
    Ok(max0(to_number(&prop(&slide, "clicks")?)))
}

fn hidden_at(slides: &Value, i: f64) -> Result<bool, String> {
    let slide = prop(slides, &js::number_to_string(i))?;
    Ok(js_truthy(&prop(&slide, "hidden")?))
}

/// Zero-based position of a slide show position in show order (`ordinal`, not exported).
fn ordinal(slides: &Value, pos: &Value) -> Result<Option<f64>, String> {
    let index = prop(pos, "index")?;
    let Some(idx) = is_integer_value(&index) else {
        return Ok(None);
    };
    if idx < 0.0 {
        return Ok(None);
    }
    if idx >= to_number(&prop(slides, "length")?) {
        return Ok(None);
    }
    if hidden_at(slides, idx)? {
        return Ok(None);
    }
    let clicks = clicks_at(slides, idx)?;
    let step = prop(pos, "step")?;
    let Some(st) = is_integer_value(&step) else {
        return Ok(None);
    };
    if st < 0.0 || st > clicks {
        return Ok(None);
    }
    let mut total = 0.0;
    let mut i = 0.0;
    while i < idx {
        if !hidden_at(slides, i)? {
            total += clicks_at(slides, i)? + 1.0;
        }
        i += 1.0;
    }
    Ok(Some(total + st))
}

/// Port of `walkSteps` (`src/main/slideshow/walk.ts:16`).
pub fn walk_steps(slides: Value, from: Value, to: Value, max: f64) -> Result<Option<f64>, String> {
    let Some(from_ordinal) = ordinal(&slides, &from)? else {
        return Ok(None);
    };
    let Some(to_ordinal) = ordinal(&slides, &to)? else {
        return Ok(None);
    };
    let distance = to_ordinal - from_ordinal;
    Ok(if distance.abs() > max {
        None
    } else {
        Some(distance)
    })
}

/// Port of `stepOnce` (`src/main/slideshow/walk.ts:40`).
pub fn step_once(slides: Value, pos: Value, dir: Value) -> Result<Option<Value>, String> {
    if ordinal(&slides, &pos)?.is_none() {
        return Ok(None);
    }
    // Ordinal succeeded: index and step are integers in range.
    let index = prop(&pos, "index")
        .ok()
        .and_then(|v| js::as_number(&v))
        .unwrap_or(0.0);
    let step = prop(&pos, "step")
        .ok()
        .and_then(|v| js::as_number(&v))
        .unwrap_or(0.0);
    let len = to_number(&prop(&slides, "length")?);
    if js::as_number(&dir) == Some(1.0) {
        if step < clicks_at(&slides, index)? {
            return Ok(Some(json!({ "index": index, "step": step + 1.0 })));
        }
        let mut j = index + 1.0;
        while j < len {
            if !hidden_at(&slides, j)? {
                return Ok(Some(json!({ "index": j, "step": 0 })));
            }
            j += 1.0;
        }
        return Ok(None);
    }
    if step > 0.0 {
        return Ok(Some(json!({ "index": index, "step": step - 1.0 })));
    }
    let mut j = index - 1.0;
    while j >= 0.0 {
        if !hidden_at(&slides, j)? {
            return Ok(Some(json!({ "index": j, "step": clicks_at(&slides, j)? })));
        }
        j -= 1.0;
    }
    Ok(None)
}
