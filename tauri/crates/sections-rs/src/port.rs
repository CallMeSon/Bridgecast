//! The Rust port of `src/shared/sections.ts`.

#![forbid(unsafe_code)]

use crate::js;
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};

fn plain_obj(v: &Value) -> Option<&Map<String, Value>> {
    let o = v.as_object()?;
    let m = o.len() == 1
        && o.keys().next().is_some_and(|k| {
            matches!(
                k.as_str(),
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
        });
    (!m).then_some(o)
}

fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.min(b)
    }
}

fn clamp_at(at: f64, max: f64) -> f64 {
    let hi = if at.is_nan() { f64::NAN } else { at.max(0.0) };
    js_min(hi, max)
}

fn num_or_nan(v: Option<&Value>) -> f64 {
    let Some(v) = v.filter(|x| !js::is_undefined(x)) else {
        return f64::NAN;
    };
    if let Some(n) = js::as_number(v) {
        return n;
    }
    match v {
        Value::Null => 0.0,
        Value::Bool(b) => f64::from(*b),
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse().unwrap_or(f64::NAN)
            }
        }
        _ => f64::NAN,
    }
}

fn check_prop(v: &Value, prop: &str) -> Result<(), String> {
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
    Ok(())
}

fn slice_range(len: usize, start: f64, end: f64) -> std::ops::Range<usize> {
    let n = len as isize;
    let idx = |v: f64, def: isize| -> usize {
        if v.is_nan() {
            def.clamp(0, n) as usize
        } else if v == f64::INFINITY {
            len
        } else if v == f64::NEG_INFINITY {
            0
        } else {
            let i = v.trunc() as isize;
            (if i < 0 { (n + i).max(0) } else { i.min(n) }) as usize
        }
    };
    let (s, e) = (idx(start, 0), idx(end, n));
    if e <= s { 0..0 } else { s..e }
}

/// Port of `isOrderItem` (`src/shared/sections.ts:7`).
pub fn is_order_item(v: Value) -> Result<bool, String> {
    Ok(plain_obj(&v)
        .filter(|o| o.len() == 1)
        .and_then(|o| o.iter().next())
        .is_some_and(|(k, val)| (k == "deck" || k == "section") && val.is_string()))
}

/// Port of `orderItems` (`src/shared/sections.ts:23`).
pub fn order_items(deck_ids: Vec<String>, sections: Value) -> Result<Vec<Value>, String> {
    let secs = if js::is_undefined(&sections) {
        Vec::new()
    } else {
        match sections {
            Value::Array(arr) => arr,
            Value::String(s) => s.chars().map(|c| Value::String(c.to_string())).collect(),
            _ => return Err("TypeError: sections is not iterable".into()),
        }
    };
    let max = deck_ids.len() as f64;
    let mut items = Vec::with_capacity(deck_ids.len() + secs.len());
    for i in 0..=deck_ids.len() {
        for s in &secs {
            check_prop(s, "at")?;
            if clamp_at(num_or_nan(s.get("at")), max) == i as f64 {
                items
                    .push(json!({ "section": s.get("id").cloned().unwrap_or_else(js::undefined) }));
            }
        }
        if let Some(id) = deck_ids.get(i) {
            items.push(json!({ "deck": id }));
        }
    }
    Ok(items)
}

/// Port of `splitOrder` (`src/shared/sections.ts:40`).
pub fn split_order(items: Vec<Value>, sections: Vec<Value>) -> Result<Value, String> {
    let mut by_id: HashMap<String, Value> = HashMap::new();
    for s in &sections {
        check_prop(s, "id")?;
        if let Some(id) = s.get("id").and_then(Value::as_str) {
            by_id.insert(id.to_string(), s.clone());
        }
    }
    let (mut deck_ids, mut out) = (Vec::new(), Vec::new());
    for item in &items {
        let Some(obj) = plain_obj(item) else {
            return Err("TypeError: Cannot use 'in' operator to search for 'deck' in null".into());
        };
        if obj.contains_key("deck") {
            deck_ids.push(obj.get("deck").cloned().unwrap_or_else(js::undefined));
        } else if let Some(sec_id) = obj.get("section").and_then(Value::as_str)
            && let Some(Value::Object(base)) = by_id.get(sec_id)
        {
            let mut copy = base.clone();
            copy.insert("at".into(), json!(deck_ids.len()));
            out.push(Value::Object(copy));
        }
    }
    Ok(json!({ "deckIds": deck_ids, "sections": out }))
}

/// Port of `sanitizeSections` (`src/shared/sections.ts:61`).
pub fn sanitize_sections(raw: Value, deck_count: f64) -> Result<Vec<Value>, String> {
    let Some(arr) = raw.as_array() else {
        return Ok(Vec::new());
    };
    let mut seen = HashSet::new();
    let mut out: Vec<(f64, Value)> = Vec::new();
    for r in arr {
        let Some(o) = plain_obj(r) else { continue };
        let Some(id) = o.get("id").and_then(Value::as_str) else {
            continue;
        };
        let Some(name) = o.get("name").and_then(Value::as_str) else {
            continue;
        };
        if name.is_empty() || !seen.insert(id.to_string()) {
            continue;
        }
        let n = o
            .get("at")
            .and_then(js::as_number)
            .filter(|v| v.is_finite())
            .map_or(0.0, f64::trunc);
        let at = clamp_at(n, deck_count);
        out.push((at, json!({ "id": id, "name": name, "at": js::number(at) })));
    }
    js::sort(&mut out, |a, b| a.0 - b.0);
    Ok(out.into_iter().map(|(_, v)| v).collect())
}

/// Port of `segmentsOf` (`src/shared/sections.ts:87`).
pub fn segments_of(decks: Value, sections: Value) -> Result<Vec<Value>, String> {
    let secs = if js::is_undefined(&sections) {
        Vec::new()
    } else if let Value::Array(arr) = sections {
        arr
    } else if sections.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'map')".into());
    } else {
        return Err("TypeError: sections.map is not a function".into());
    };
    check_prop(&decks, "slice")?;
    let (arr_opt, utf16_opt) = match &decks {
        Value::Array(arr) => (Some(arr.as_slice()), None),
        Value::String(s) => (None, Some(s.encode_utf16().collect::<Vec<_>>())),
        _ => return Err("TypeError: decks.slice is not a function".into()),
    };
    let len = arr_opt.map_or_else(|| utf16_opt.as_ref().map_or(0, Vec::len), |a| a.len());
    let max = len as f64;
    let mut ats = Vec::with_capacity(secs.len());
    for s in &secs {
        check_prop(s, "at")?;
        ats.push(clamp_at(num_or_nan(s.get("at")), max));
    }
    let slice_val = |s: f64, e: f64| -> (Value, bool) {
        let r = slice_range(
            len,
            if s.is_nan() { 0.0 } else { s },
            if e.is_nan() { 0.0 } else { e },
        );
        let ok = !r.is_empty();
        let v = match (arr_opt, &utf16_opt) {
            (Some(a), _) => Value::Array(a[r].to_vec()),
            (_, Some(u)) => js::utf16_string(&u[r]),
            _ => Value::Array(Vec::new()),
        };
        (v, ok)
    };
    let mut segments = Vec::new();
    let lead_end = if ats.is_empty() {
        max
    } else {
        ats.iter().copied().fold(f64::INFINITY, js_min)
    };
    let (lead_val, has_lead) = slice_val(0.0, lead_end);
    if has_lead {
        segments.push(json!({ "section": Value::Null, "decks": lead_val }));
    }
    for (i, s) in secs.iter().enumerate() {
        let end = ats[i + 1..]
            .iter()
            .copied()
            .find(|&a| a >= ats[i])
            .unwrap_or(max);
        segments.push(json!({ "section": s, "decks": slice_val(ats[i], end).0 }));
    }
    Ok(segments)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn order_and_split_roundtrip() {
        let decks = vec!["d1".into(), "d2".into(), "d3".into()];
        let secs = vec![json!({ "id": "s1", "name": "Part 2", "at": 1 })];
        let items = order_items(decks.clone(), Value::Array(secs.clone())).unwrap();
        assert_eq!(items.len(), 4);
        let split = split_order(items, secs).unwrap();
        assert_eq!(split["deckIds"], json!(decks));
        assert_eq!(split["sections"][0]["at"], json!(1));
    }

    #[test]
    fn sanitize_sections_clamps_and_sorts() {
        let out = sanitize_sections(
            json!([{ "id": "b", "name": "Two", "at": 99 }, { "id": "a", "name": "One", "at": -3 }, { "id": "a", "name": "Dup", "at": 1 }]),
            2.0,
        ).unwrap();
        assert_eq!(
            out,
            vec![
                json!({ "id": "a", "name": "One", "at": 0 }),
                json!({ "id": "b", "name": "Two", "at": 2 })
            ]
        );
    }
}
