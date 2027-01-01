//! The Rust port of `src/shared/program.ts`.

#![forbid(unsafe_code)]

mod pinned;

use crate::js;
use serde_json::{Map, Value, json};

const ZOOM_MAX: f64 = 4.0;
const ZOOM_STEP: f64 = 1.25;
const DECK_VOLUME_MAX: f64 = 400.0;
const DEFAULT_DECK_VOLUME: f64 = 100.0;

fn zoom_off() -> Value {
    json!({ "scale": 1, "cx": 0.5, "cy": 0.5 })
}

fn type_err(msg: impl Into<String>) -> String {
    format!("TypeError: {}", msg.into())
}

fn is_nullish(v: &Value) -> bool {
    v.is_null() || js::is_undefined(v)
}

fn is_truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) => true,
        Value::Object(o) => {
            if js::is_undefined(v) {
                return false;
            }
            if let Some(x) = js::as_number(v) {
                return x != 0.0 && !x.is_nan();
            }
            if let Some(units) = js::string_units(v) {
                return !units.is_empty();
            }
            let _ = o;
            true
        }
    }
}

fn is_string_value(v: &Value) -> bool {
    v.is_string() || js::string_units(v).is_some()
}

fn is_plain_object(v: &Value) -> bool {
    let Some(o) = v.as_object() else {
        return false;
    };
    !js::is_undefined(v)
        && js::as_number(v).is_none()
        && js::string_units(v).is_none()
        && !o.contains_key("$regexp")
}

/// Property read `v[key]` that throws TypeError when `v` is null or undefined (JS non-optional access).
fn get_prop<'a>(v: &'a Value, key: &str) -> Result<&'a Value, String> {
    if is_nullish(v) {
        return Err(type_err(format!(
            "Cannot read properties of null (reading '{key}')"
        )));
    }
    static UNDEF: std::sync::LazyLock<Value> = std::sync::LazyLock::new(js::undefined);
    if is_plain_object(v)
        && let Some(o) = v.as_object()
    {
        return Ok(o.get(key).unwrap_or(&UNDEF));
    }
    Ok(&UNDEF)
}

/// Optional property read `v?.[key]`.
fn get_opt_prop<'a>(v: &'a Value, key: &str) -> &'a Value {
    static UNDEF: std::sync::LazyLock<Value> = std::sync::LazyLock::new(js::undefined);
    if is_nullish(v) {
        return &UNDEF;
    }
    if is_plain_object(v)
        && let Some(o) = v.as_object()
    {
        return o.get(key).unwrap_or(&UNDEF);
    }
    &UNDEF
}

/// JS `arr.length` when reading `.length` on an array/string/object.
fn prop_length(v: &Value) -> Result<Value, String> {
    if is_nullish(v) {
        return Err(type_err(
            "Cannot read properties of undefined (reading 'length')",
        ));
    }
    if let Some(arr) = v.as_array() {
        return Ok(js::number(arr.len() as f64));
    }
    if let Some(units) = js::string_units(v) {
        return Ok(js::number(units.len() as f64));
    }
    if let Some(s) = v.as_str() {
        return Ok(js::number(s.encode_utf16().count() as f64));
    }
    Ok(get_opt_prop(v, "length").clone())
}

/// JS `slides[index]` for numeric index (or arbitrary Value index when reading `slides[shown.index]`).
fn index_read<'a>(container: &'a Value, idx: &Value) -> Result<&'a Value, String> {
    if is_nullish(container) {
        return Err(type_err(
            "Cannot read properties of undefined (reading 'undefined')",
        ));
    }
    static UNDEF: std::sync::LazyLock<Value> = std::sync::LazyLock::new(js::undefined);
    if let Some(arr) = container.as_array() {
        if let Some(n) = js::as_number(idx)
            && n.is_finite()
            && n.fract() == 0.0
            && n >= 0.0
            && (n as usize) < arr.len()
        {
            return Ok(&arr[n as usize]);
        }
        return Ok(&UNDEF);
    }
    if is_plain_object(container)
        && let Some(o) = container.as_object()
    {
        let key = if let Some(s) = idx.as_str() {
            s.to_string()
        } else if let Some(n) = js::as_number(idx) {
            js::number_to_string(n)
        } else if idx.is_null() {
            "null".to_string()
        } else if js::is_undefined(idx) {
            "undefined".to_string()
        } else if let Some(b) = idx.as_bool() {
            b.to_string()
        } else {
            return Ok(&UNDEF);
        };
        return Ok(o.get(&key).unwrap_or(&UNDEF));
    }
    Ok(&UNDEF)
}

fn slides_vec(deck: &Value) -> Result<&[Value], String> {
    let slides = get_prop(deck, "slides")?;
    if is_nullish(slides) {
        return Err(type_err(
            "Cannot read properties of undefined (reading 'length')",
        ));
    }
    slides
        .as_array()
        .map(Vec::as_slice)
        .ok_or_else(|| type_err("deck.slides is not an array"))
}

fn slides_len(deck: &Value) -> Result<Option<f64>, String> {
    let slides = get_prop(deck, "slides")?;
    let len_v = prop_length(slides)?;
    Ok(js::as_number(&len_v))
}

fn js_strict_eq(a: &Value, b: &Value) -> bool {
    if a.is_null() && b.is_null() {
        return true;
    }
    if js::is_undefined(a) && js::is_undefined(b) {
        return true;
    }
    if let (Some(x), Some(y)) = (js::as_number(a), js::as_number(b)) {
        return x == y;
    }
    if let (Some(x), Some(y)) = (a.as_bool(), b.as_bool()) {
        return x == y;
    }
    if is_string_value(a) && is_string_value(b) {
        if let (Some(sa), Some(sb)) = (a.as_str(), b.as_str()) {
            return sa == sb;
        }
        let ua = js::string_units(a).unwrap_or_else(|| {
            a.as_str()
                .map(|s| s.encode_utf16().collect())
                .unwrap_or_default()
        });
        let ub = js::string_units(b).unwrap_or_else(|| {
            b.as_str()
                .map(|s| s.encode_utf16().collect())
                .unwrap_or_default()
        });
        return ua == ub;
    }
    false
}

fn to_number(v: &Value) -> f64 {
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
        Value::Array(a) => {
            if a.is_empty() {
                0.0
            } else if a.len() == 1 {
                to_number(&a[0])
            } else {
                f64::NAN
            }
        }
        Value::Object(_) => f64::NAN,
        Value::Number(_) => f64::NAN,
    }
}

fn is_js_integer(v: &Value) -> Option<f64> {
    let n = js::as_number(v)?;
    if n.is_finite() && n.fract() == 0.0 {
        Some(if n == 0.0 { 0.0 } else { n })
    } else {
        None
    }
}

fn is_js_finite(v: &Value) -> Option<f64> {
    let n = js::as_number(v)?;
    if n.is_finite() { Some(n) } else { None }
}

fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a < b || (a == 0.0 && b == 0.0 && a.is_sign_negative()) {
        a
    } else {
        b
    }
}

fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a > b || (a == 0.0 && b == 0.0 && a.is_sign_positive()) {
        a
    } else {
        b
    }
}

fn js_slice_bounds(len: usize, start: Option<f64>, end: Option<f64>) -> (usize, usize) {
    let len_f = len as f64;
    let conv = |v: f64| -> usize {
        if v.is_nan() {
            return 0;
        }
        let i = v.trunc();
        if i < 0.0 {
            let r = len_f + i;
            if r <= 0.0 { 0 } else { r.min(len_f) as usize }
        } else {
            i.min(len_f) as usize
        }
    };
    let s = start.map_or(0, conv);
    let e = end.map_or(len, conv);
    if e <= s { (s, s) } else { (s, e) }
}

// ---- shared helpers ported from playback.ts, canvas.ts, audio-levels.ts, sections.ts, zoom.ts, media.ts ----

fn playback_of(deck: &Value) -> Result<&'static str, String> {
    let p = get_prop(deck, "playback")?;
    match p.as_str() {
        Some("native") => Ok("native"),
        Some("vector") => Ok("vector"),
        Some("images") => Ok("images"),
        _ => Ok("images"),
    }
}

fn sanitize_fit(raw: &Value) -> &'static str {
    match raw.as_str() {
        Some("fit") => "fit",
        Some("fill") => "fill",
        Some("stretch") => "stretch",
        _ => "fit",
    }
}

fn sanitize_volume(raw: &Value, fallback: f64, max: f64) -> f64 {
    let Some(n) = is_js_finite(raw) else {
        return fallback;
    };
    js_min(max, js_max(0.0, js::math_round(n)))
}

fn sanitize_deck_audio(raw: &Value) -> Value {
    let (vol, muted) = if is_plain_object(raw) {
        let v = sanitize_volume(
            get_opt_prop(raw, "volume"),
            DEFAULT_DECK_VOLUME,
            DECK_VOLUME_MAX,
        );
        let m = get_opt_prop(raw, "muted").as_bool().unwrap_or(false);
        (v, m)
    } else {
        (DEFAULT_DECK_VOLUME, false)
    };
    let mut map = Map::new();
    map.insert("volume".into(), js::number(vol));
    map.insert("muted".into(), Value::Bool(muted));
    Value::Object(map)
}

fn clamp_at(at: f64, max: usize) -> f64 {
    js_min(js_max(at, 0.0), max as f64)
}

struct Segment<'a> {
    section: Option<&'a Value>,
    decks: Vec<&'a Value>,
}

fn segments_of<'a>(decks: &'a [Value], sections: &'a [Value]) -> Result<Vec<Segment<'a>>, String> {
    let mut ats = Vec::with_capacity(sections.len());
    for s in sections {
        let at_v = get_prop(s, "at")?;
        ats.push(clamp_at(to_number(at_v), decks.len()));
    }
    let mut segments = Vec::new();
    let lead_end = if ats.is_empty() {
        decks.len() as f64
    } else {
        let mut m = f64::INFINITY;
        for &a in &ats {
            m = js_min(m, a);
        }
        m
    };
    let (ls, le) = js_slice_bounds(decks.len(), Some(0.0), Some(lead_end));
    if le > ls {
        segments.push(Segment {
            section: None,
            decks: decks[ls..le].iter().collect(),
        });
    }
    for (i, s) in sections.iter().enumerate() {
        let end = ats[i + 1..]
            .iter()
            .copied()
            .find(|&a| a >= ats[i])
            .unwrap_or(decks.len() as f64);
        let (ss, se) = js_slice_bounds(decks.len(), Some(ats[i]), Some(end));
        segments.push(Segment {
            section: Some(s),
            decks: decks[ss..se].iter().collect(),
        });
    }
    Ok(segments)
}

fn clamp_zoom_raw(scale: f64, cx: f64, cy: f64) -> (f64, f64, f64) {
    if !scale.is_finite() || !cx.is_finite() || !cy.is_finite() {
        return (1.0, 0.5, 0.5);
    }
    let s = js_min(ZOOM_MAX, js_max(1.0, scale));
    if s == 1.0 {
        return (1.0, 0.5, 0.5);
    }
    let half = 1.0 / (2.0 * s);
    let ncx = js_min(1.0 - half, js_max(half, cx));
    let ncy = js_min(1.0 - half, js_max(half, cy));
    (s, ncx, ncy)
}

fn zoom_val(scale: f64, cx: f64, cy: f64) -> Value {
    let mut map = Map::new();
    map.insert("scale".into(), js::number(scale));
    map.insert("cx".into(), js::number(cx));
    map.insert("cy".into(), js::number(cy));
    Value::Object(map)
}

fn read_zoom(state: &Value) -> Result<(f64, f64, f64), String> {
    let z = get_prop(state, "zoom")?;
    let s = to_number(get_prop(z, "scale")?);
    let cx = to_number(get_prop(z, "cx")?);
    let cy = to_number(get_prop(z, "cy")?);
    Ok((s, cx, cy))
}

fn with_zoom(state: Value, next: (f64, f64, f64)) -> Result<Value, String> {
    if get_prop(&state, "shown")?.is_null() {
        return Ok(state);
    }
    let z = clamp_zoom_raw(next.0, next.1, next.2);
    let c = read_zoom(&state)?;
    if z.0 == c.0 && z.1 == c.1 && z.2 == c.2 {
        return Ok(state);
    }
    Ok(spread_obj(&state, [("zoom", zoom_val(z.0, z.1, z.2))]))
}

fn media_position(m: &Value, now: f64) -> Result<f64, String> {
    let playing = is_truthy(get_prop(m, "playing")?);
    let at = to_number(get_prop(m, "at")?);
    let since = to_number(get_prop(m, "since")?);
    let duration = to_number(get_prop(m, "duration")?);
    let looping = is_truthy(get_prop(m, "loop")?);

    let elapsed = if playing {
        at + js_max(0.0, now - since) / 1000.0
    } else {
        at
    };
    let t = js_max(0.0, elapsed);
    if duration.is_nan() || duration <= 0.0 {
        return Ok(t);
    }
    Ok(if looping {
        t % duration
    } else {
        js_min(t, duration)
    })
}

fn media_ended(m: &Value, now: f64) -> Result<bool, String> {
    let looping = is_truthy(get_prop(m, "loop")?);
    if looping {
        return Ok(false);
    }
    let duration = to_number(get_prop(m, "duration")?);
    if duration.is_nan() || duration <= 0.0 {
        return Ok(false);
    }
    Ok(media_position(m, now)? >= duration)
}

fn start_clock(now_val: &Value, duration: f64) -> Value {
    let mut map = Map::new();
    map.insert("playing".into(), Value::Bool(true));
    map.insert("at".into(), js::number(0.0));
    map.insert("since".into(), now_val.clone());
    map.insert("loop".into(), Value::Bool(false));
    map.insert("seek".into(), js::number(0.0));
    map.insert("duration".into(), js::number(duration));
    Value::Object(map)
}

fn is_array_or_err<'a>(v: &'a Value, method: &str) -> Result<&'a [Value], String> {
    v.as_array()
        .map(Vec::as_slice)
        .ok_or_else(|| type_err(format!("target.{method} is not a function")))
}

/// JS `{ ...obj, ...updates }`, preserving existing key order (and string/array index spread).
fn spread_obj<const N: usize>(obj: &Value, updates: [(&str, Value); N]) -> Value {
    let mut map = if let Some(o) = obj.as_object() {
        if is_plain_object(obj) {
            o.clone()
        } else if let Some(units) = js::string_units(obj) {
            let mut m = Map::new();
            for (i, u) in units.into_iter().enumerate() {
                m.insert(i.to_string(), js::utf16_string(&[u]));
            }
            m
        } else {
            Map::new()
        }
    } else if let Some(s) = obj.as_str() {
        let mut m = Map::new();
        for (i, u) in s.encode_utf16().enumerate() {
            let ch = String::from_utf16(&[u])
                .map(Value::String)
                .unwrap_or_else(|_| js::utf16_string(&[u]));
            m.insert(i.to_string(), ch);
        }
        m
    } else if let Some(arr) = obj.as_array() {
        let mut m = Map::new();
        for (i, v) in arr.iter().enumerate() {
            m.insert(i.to_string(), v.clone());
        }
        m
    } else {
        Map::new()
    };
    for (k, v) in updates {
        map.insert(k.to_string(), v);
    }
    Value::Object(map)
}

fn clicks_of(slide: &Value) -> f64 {
    let c = get_opt_prop(slide, "clicks");
    match is_js_integer(c) {
        Some(n) if n > 0.0 => n,
        _ => 0.0,
    }
}

fn find_deck<'a>(decks: &'a [Value], id: &Value) -> Result<Option<&'a Value>, String> {
    for d in decks {
        let did = get_prop(d, "id")?;
        if js_strict_eq(did, id) {
            return Ok(Some(d));
        }
    }
    Ok(None)
}

fn has_deck_id(decks: &[Value], id: &Value) -> Result<bool, String> {
    Ok(find_deck(decks, id)?.is_some())
}

fn move_to(
    state: &Value,
    deck: &Value,
    index: usize,
    step: f64,
    new_take: bool,
) -> Result<Value, String> {
    let slides = get_prop(deck, "slides")?;
    let slide = index_read(slides, &js::number(index as f64))?;
    let playback = playback_of(deck)?;
    let deck_id = get_prop(deck, "id")?.clone();
    let slide_file = get_prop(slide, "file")?.clone();
    let fit = sanitize_fit(get_prop(deck, "fit")?);
    let audio = sanitize_deck_audio(get_prop(deck, "audio")?);

    let mut shown_map = Map::new();
    shown_map.insert("deckId".into(), deck_id.clone());
    shown_map.insert("index".into(), js::number(index as f64));
    shown_map.insert("file".into(), slide_file);
    shown_map.insert("fit".into(), Value::String(fit.into()));
    shown_map.insert("audio".into(), audio);
    shown_map.insert(
        "step".into(),
        js::number(if playback == "native" { step } else { 0.0 }),
    );
    shown_map.insert("playback".into(), Value::String(playback.into()));

    let video = get_prop(slide, "video")?;
    if is_truthy(video) {
        shown_map.insert("video".into(), video.clone());
    }
    if get_prop(deck, "source")?.as_str() == Some("web") {
        let mut web_map = Map::new();
        web_map.insert("deckId".into(), deck_id.clone());
        shown_map.insert("web".into(), Value::Object(web_map));
    }

    let frozen = is_truthy(get_prop(state, "frozen")?);
    let shown_deck_id = get_opt_prop(get_prop(state, "shown")?, "deckId");
    let leaves = !frozen && !js_strict_eq(shown_deck_id, &deck_id);
    let web_hold = if leaves {
        Value::Bool(false)
    } else {
        get_prop(state, "webHold")?.clone()
    };
    let next_shown = if frozen {
        get_prop(state, "shown")?.clone()
    } else {
        Value::Object(shown_map)
    };
    let cur_take = get_prop(state, "take")?;
    let next_take = if frozen || !new_take {
        cur_take.clone()
    } else {
        js::number(to_number(cur_take) + 1.0)
    };
    let next_zoom = if frozen || !new_take {
        get_prop(state, "zoom")?.clone()
    } else {
        zoom_off()
    };

    Ok(spread_obj(
        state,
        [
            ("webHold", web_hold),
            ("deckId", deck_id),
            ("index", js::number(index as f64)),
            ("shown", next_shown),
            ("take", next_take),
            ("zoom", next_zoom),
        ],
    ))
}

fn on_live_web_deck(state: &Value, decks_val: &Value) -> Result<bool, String> {
    if is_truthy(get_prop(state, "frozen")?) {
        return Ok(false);
    }
    let decks = is_array_or_err(decks_val, "some")?;
    let state_deck_id = get_prop(state, "deckId")?;
    for d in decks {
        let id = get_prop(d, "id")?;
        if js_strict_eq(id, state_deck_id) && get_prop(d, "source")?.as_str() == Some("web") {
            return Ok(true);
        }
    }
    Ok(false)
}

fn native_live<'a>(state: &Value, decks: &'a [Value]) -> Result<Option<&'a Value>, String> {
    let shown = get_prop(state, "shown")?;
    if is_truthy(get_prop(state, "frozen")?)
        || !is_truthy(shown)
        || get_prop(shown, "playback")?.as_str() != Some("native")
    {
        return Ok(None);
    }
    let shown_deck_id = get_prop(shown, "deckId")?;
    let shown_index = get_prop(shown, "index")?;
    if !js_strict_eq(shown_deck_id, get_prop(state, "deckId")?)
        || !js_strict_eq(shown_index, get_prop(state, "index")?)
    {
        return Ok(None);
    }
    find_deck(decks, shown_deck_id)
}

fn step_inside(state: &Value, decks: &[Value], dir: f64) -> Result<Option<Value>, String> {
    let Some(deck) = native_live(state, decks)? else {
        return Ok(None);
    };
    let shown = get_prop(state, "shown")?;
    if !is_truthy(shown) {
        return Ok(None);
    }
    let step_v = get_prop(shown, "step")?;
    let cur = if is_nullish(step_v) {
        0.0
    } else {
        to_number(step_v)
    };
    let state_index = get_prop(state, "index")?;
    let slides = get_prop(deck, "slides")?;
    let slide = index_read(slides, state_index)?;
    let clicks = clicks_of(slide);
    let to = cur + dir;
    if to < 0.0 || to > clicks || to.is_nan() {
        return Ok(None);
    }
    let idx_num = to_number(state_index) as usize;
    Ok(Some(move_to(state, deck, idx_num, to, false)?))
}

fn step_slides(
    state: &Value,
    decks: &[Value],
    sections: &[Value],
    dir: i32,
) -> Result<Value, String> {
    let state_deck_id = get_prop(state, "deckId")?;
    let segments = segments_of(decks, sections)?;
    let mut matched_seg: Option<Vec<&Value>> = None;
    for seg in segments {
        let mut found = false;
        for &d in &seg.decks {
            if js_strict_eq(get_prop(d, "id")?, state_deck_id) {
                found = true;
                break;
            }
        }
        if found {
            matched_seg = Some(seg.decks);
            break;
        }
    }
    let auto_advance = is_truthy(get_prop(state, "autoAdvance")?);
    let source: Vec<&Value> = if auto_advance && let Some(seg_decks) = matched_seg {
        seg_decks
    } else {
        let mut filtered = Vec::new();
        for d in decks {
            if js_strict_eq(get_prop(d, "id")?, state_deck_id) {
                filtered.push(d);
            }
        }
        filtered
    };
    let mut flat: Vec<(&Value, usize)> = Vec::new();
    for d in source {
        let len = slides_len(d)?.unwrap_or(0.0);
        let count = if len > 0.0 && len.is_finite() {
            len as usize
        } else {
            0
        };
        for i in 0..count {
            flat.push((d, i));
        }
    }
    let state_index = get_prop(state, "index")?;
    let mut pos: Option<usize> = None;
    for (idx, (d, i)) in flat.iter().enumerate() {
        if js_strict_eq(get_prop(d, "id")?, state_deck_id)
            && js_strict_eq(&js::number(*i as f64), state_index)
        {
            pos = Some(idx);
            break;
        }
    }
    let Some(pos) = pos else {
        return Ok(state.clone());
    };
    let mut n = pos as isize + dir as isize;
    while n >= 0 && (n as usize) < flat.len() {
        let (d, i) = flat[n as usize];
        let slides = get_prop(d, "slides")?;
        let slide = index_read(slides, &js::number(i as f64))?;
        if !is_truthy(get_prop(slide, "hidden")?) {
            break;
        }
        n += dir as isize;
    }
    if n < 0 || (n as usize) >= flat.len() {
        return Ok(state.clone());
    }
    let (target_deck, target_idx) = flat[n as usize];
    let built = if dir == -1 {
        let slides = get_prop(target_deck, "slides")?;
        let slide = index_read(slides, &js::number(target_idx as f64))?;
        clicks_of(slide)
    } else {
        0.0
    };
    move_to(state, target_deck, target_idx, built, true)
}

fn jump_section(
    state: &Value,
    decks_val: &Value,
    sections_val: &Value,
    dir: i32,
) -> Result<Value, String> {
    let sec_len = prop_length(sections_val)?;
    if js_strict_eq(&sec_len, &js::number(0.0)) {
        return Ok(state.clone());
    }
    let decks = is_array_or_err(decks_val, "slice")?;
    let sections = is_array_or_err(sections_val, "map")?;
    let segments = segments_of(decks, sections)?;
    let state_deck_id = get_prop(state, "deckId")?;
    let from: isize = if state_deck_id.is_null() {
        -1
    } else {
        let mut found = -1;
        for (i, seg) in segments.iter().enumerate() {
            for &d in &seg.decks {
                if js_strict_eq(get_prop(d, "id")?, state_deck_id) {
                    found = i as isize;
                    break;
                }
            }
            if found >= 0 {
                break;
            }
        }
        found
    };
    let start = if dir == 1 && from >= 0 && pending_take_ref(state, decks_val)? {
        from
    } else {
        from + dir as isize
    };
    let mut i = start;
    while i >= 0 && (i as usize) < segments.len() {
        for &d in &segments[i as usize].decks {
            if slides_len(d)?.is_some_and(|l| l > 0.0) {
                return move_to(state, d, 0, 0.0, true);
            }
        }
        i += dir as isize;
    }
    Ok(state.clone())
}

fn step_deck(state: &Value, decks_val: &Value, dir: i32) -> Result<Value, String> {
    let decks = is_array_or_err(decks_val, "findIndex")?;
    let state_deck_id = get_prop(state, "deckId")?;
    let mut from: isize = -1;
    for (i, d) in decks.iter().enumerate() {
        if js_strict_eq(get_prop(d, "id")?, state_deck_id) {
            from = i as isize;
            break;
        }
    }
    if from < 0 {
        return Ok(state.clone());
    }
    if dir == 1 && pending_take_ref(state, decks_val)? {
        return move_to(state, &decks[from as usize], 0, 0.0, true);
    }
    let mut i = from + dir as isize;
    while i >= 0 && (i as usize) < decks.len() {
        if slides_len(&decks[i as usize])?.is_some_and(|l| l > 0.0) {
            return move_to(state, &decks[i as usize], 0, 0.0, true);
        }
        i += dir as isize;
    }
    Ok(state.clone())
}

fn take_slide(
    state: &Value,
    decks: &[Value],
    deck_id: &Value,
    file: &Value,
) -> Result<Value, String> {
    let deck = find_deck(decks, deck_id)?;
    let mut index: isize = -1;
    if let Some(d) = deck {
        let slides = slides_vec(d)?;
        for (i, s) in slides.iter().enumerate() {
            if js_strict_eq(get_prop(s, "file")?, file) {
                index = i as isize;
                break;
            }
        }
    }
    let Some(deck) = deck else {
        return Ok(state.clone());
    };
    if index < 0 {
        return Ok(state.clone());
    }
    let revealed = is_truthy(get_prop(state, "black")?) || kv_on_air_ref(state)?;
    let shown = get_prop(state, "shown")?;
    if js_strict_eq(get_opt_prop(shown, "deckId"), deck_id)
        && js_strict_eq(get_opt_prop(shown, "file"), file)
    {
        let same = js_strict_eq(get_prop(state, "deckId")?, deck_id)
            && js_strict_eq(get_prop(state, "index")?, &js::number(index as f64))
            && !is_truthy(get_prop(state, "frozen")?)
            && !is_truthy(get_prop(state, "black")?)
            && !is_truthy(get_prop(state, "kv")?);
        if same {
            return Ok(state.clone());
        }
        let web_hold = if revealed {
            Value::Bool(false)
        } else {
            get_prop(state, "webHold")?.clone()
        };
        return Ok(spread_obj(
            state,
            [
                ("frozen", Value::Bool(false)),
                ("black", Value::Bool(false)),
                ("kv", Value::Bool(false)),
                ("deckId", deck_id.clone()),
                ("index", js::number(index as f64)),
                ("webHold", web_hold),
            ],
        ));
    }
    let cleared = spread_obj(
        state,
        [
            ("frozen", Value::Bool(false)),
            ("black", Value::Bool(false)),
            ("kv", Value::Bool(false)),
        ],
    );
    move_to(&cleared, deck, index as usize, 0.0, true)
}

fn with_media(
    prev: &Value,
    next: Value,
    decks_val: &Value,
    now_val: &Value,
) -> Result<Value, String> {
    let shown = get_prop(&next, "shown")?;
    let deck = if is_truthy(shown) {
        let decks = is_array_or_err(decks_val, "find")?;
        find_deck(decks, get_prop(shown, "deckId")?)?
    } else {
        None
    };
    let is_media = deck
        .map(|d| get_prop(d, "source").map(|s| s.as_str() == Some("media")))
        .transpose()?
        .unwrap_or(false)
        && is_truthy(get_opt_prop(shown, "video"));
    if !is_media {
        if !is_truthy(get_prop(&next, "media")?) {
            return Ok(next);
        }
        let mut map = spread_obj(&next, [])
            .as_object()
            .cloned()
            .unwrap_or_default();
        map.shift_remove("media");
        return Ok(Value::Object(map));
    }
    if is_truthy(get_prop(&next, "media")?)
        && js_strict_eq(get_prop(&next, "take")?, get_prop(prev, "take")?)
    {
        return Ok(next);
    }
    let Some(deck) = deck else {
        return Ok(next);
    };
    let slides = get_prop(deck, "slides")?;
    let slide = index_read(slides, get_prop(shown, "index")?)?;
    let dur_v = get_opt_prop(slide, "duration");
    let duration = js::as_number(dur_v).unwrap_or(0.0);
    Ok(spread_obj(
        &next,
        [("media", start_clock(now_val, duration))],
    ))
}

fn reduce_media(state: Value, action: &Value, now_val: &Value) -> Result<Value, String> {
    let m = get_prop(&state, "media")?;
    if !is_truthy(m) {
        return Ok(state);
    }
    let now = to_number(now_val);
    let pos = media_position(m, now)?;
    let duration = to_number(get_prop(m, "duration")?);
    let end = if duration > 0.0 {
        duration
    } else {
        f64::INFINITY
    };
    let playing = is_truthy(get_prop(m, "playing")?);
    let seek = to_number(get_prop(m, "seek")?);
    let action_type = get_prop(action, "type")?.as_str().unwrap_or("");
    match action_type {
        "mediaPlay" => {
            if playing && !media_ended(m, now)? {
                return Ok(state);
            }
            let new_m = if media_ended(m, now)? {
                spread_obj(
                    m,
                    [
                        ("playing", Value::Bool(true)),
                        ("at", js::number(0.0)),
                        ("since", now_val.clone()),
                        ("seek", js::number(seek + 1.0)),
                    ],
                )
            } else {
                spread_obj(
                    m,
                    [
                        ("playing", Value::Bool(true)),
                        ("at", js::number(pos)),
                        ("since", now_val.clone()),
                    ],
                )
            };
            Ok(spread_obj(&state, [("media", new_m)]))
        }
        "mediaPause" => {
            if !playing {
                return Ok(state);
            }
            let new_m = spread_obj(
                m,
                [
                    ("playing", Value::Bool(false)),
                    ("at", js::number(pos)),
                    ("since", now_val.clone()),
                ],
            );
            Ok(spread_obj(&state, [("media", new_m)]))
        }
        "mediaSeek" => {
            let at_v = get_prop(action, "at")?;
            let Some(at_raw) = is_js_finite(at_v) else {
                return Ok(state);
            };
            let at = js_min(js_max(0.0, at_raw), end);
            let new_m = spread_obj(
                m,
                [
                    ("at", js::number(at)),
                    ("since", now_val.clone()),
                    ("seek", js::number(seek + 1.0)),
                ],
            );
            Ok(spread_obj(&state, [("media", new_m)]))
        }
        "mediaRestart" => {
            let new_m = spread_obj(
                m,
                [
                    ("playing", Value::Bool(true)),
                    ("at", js::number(0.0)),
                    ("since", now_val.clone()),
                    ("seek", js::number(seek + 1.0)),
                ],
            );
            Ok(spread_obj(&state, [("media", new_m)]))
        }
        "mediaLoop" => {
            let on_v = get_prop(action, "on")?;
            let Some(on_b) = on_v.as_bool() else {
                return Ok(state);
            };
            if js_strict_eq(on_v, get_prop(m, "loop")?) {
                return Ok(state);
            }
            let new_m = spread_obj(
                m,
                [
                    ("loop", Value::Bool(on_b)),
                    ("at", js::number(pos)),
                    ("since", now_val.clone()),
                ],
            );
            Ok(spread_obj(&state, [("media", new_m)]))
        }
        _ => Ok(state),
    }
}

fn reduce_core(
    state: Value,
    action: &Value,
    decks_val: &Value,
    sections_val: &Value,
) -> Result<Value, String> {
    let Some(action_type) = get_prop(action, "type")?.as_str() else {
        return Ok(js::undefined());
    };
    match action_type {
        "next" | "prev" => {
            if pending_take_ref(&state, decks_val)? {
                let decks = is_array_or_err(decks_val, "find")?;
                let state_deck_id = get_prop(&state, "deckId")?;
                let deck = find_deck(decks, state_deck_id)?.ok_or_else(|| {
                    type_err("Cannot read properties of undefined (reading 'slides')")
                })?;
                let idx = to_number(get_prop(&state, "index")?) as usize;
                return move_to(&state, deck, idx, 0.0, true);
            }
            if on_live_web_deck(&state, decks_val)? {
                return Ok(state);
            }
            let dir = if action_type == "next" { 1 } else { -1 };
            let decks = is_array_or_err(decks_val, "find")?;
            if let Some(next) = step_inside(&state, decks, f64::from(dir))? {
                return Ok(next);
            }
            let sections = is_array_or_err(sections_val, "map")?;
            step_slides(&state, decks, sections, dir)
        }
        "enginePosition" => {
            let decks = is_array_or_err(decks_val, "find")?;
            let shown = get_prop(&state, "shown")?;
            let act_deck_id = get_prop(action, "deckId")?;
            let deck = find_deck(decks, act_deck_id)?;
            if !is_truthy(shown)
                || deck.is_none()
                || !js_strict_eq(get_prop(shown, "deckId")?, act_deck_id)
                || get_prop(shown, "playback")?.as_str() != Some("native")
            {
                return Ok(state);
            }
            let Some(act_idx_f) = is_js_integer(get_prop(action, "index")?) else {
                return Ok(state);
            };
            let Some(act_step_f) = is_js_integer(get_prop(action, "step")?) else {
                return Ok(state);
            };
            let Some(deck) = deck else {
                return Ok(state);
            };
            let slides = get_prop(deck, "slides")?;
            let slide = index_read(slides, &js::number(act_idx_f))?;
            if !is_truthy(slide) {
                return Ok(state);
            }
            let clamped_step = js_max(0.0, js_min(act_step_f, clicks_of(slide)));
            let cur_step = get_prop(shown, "step")?;
            let cur_step_v = if is_nullish(cur_step) {
                js::number(0.0)
            } else {
                cur_step.clone()
            };
            if js_strict_eq(get_prop(shown, "index")?, &js::number(act_idx_f))
                && js_strict_eq(&cur_step_v, &js::number(clamped_step))
            {
                return Ok(state);
            }
            let mut moved = spread_obj(
                shown,
                [
                    ("index", js::number(act_idx_f)),
                    ("file", get_prop(slide, "file")?.clone()),
                    ("step", js::number(clamped_step)),
                ],
            );
            let video = get_prop(slide, "video")?;
            if let Some(m) = moved.as_object_mut() {
                if is_truthy(video) {
                    m.insert("video".into(), video.clone());
                } else {
                    m.shift_remove("video");
                }
            }
            let own = !is_truthy(get_prop(&state, "frozen")?)
                && js_strict_eq(get_prop(&state, "deckId")?, act_deck_id);
            let next_index = if own {
                js::number(act_idx_f)
            } else {
                get_prop(&state, "index")?.clone()
            };
            Ok(spread_obj(
                &state,
                [("shown", moved), ("index", next_index)],
            ))
        }
        "nativeFallback" => {
            let shown = get_prop(&state, "shown")?;
            if !js_strict_eq(get_opt_prop(shown, "deckId"), get_prop(action, "deckId")?) {
                return Ok(state);
            }
            // After a failure the slide show comes back with the slide as it was seen: finished.
            let mut new_shown = without_start(shown);
            if get_prop(shown, "playback")?.as_str() == Some("native") {
                new_shown["playback"] = Value::String("images".into());
                new_shown["step"] = js::number(0.0);
            }
            Ok(spread_obj(&state, [("shown", new_shown)]))
        }
        "resumeNative" => {
            let decks = is_array_or_err(decks_val, "find")?;
            let shown = get_prop(&state, "shown")?;
            let act_deck_id = get_prop(action, "deckId")?;
            let deck = find_deck(decks, act_deck_id)?;
            if !is_truthy(shown)
                || deck.is_none()
                || !js_strict_eq(get_prop(shown, "deckId")?, act_deck_id)
            {
                return Ok(state);
            }
            let Some(deck) = deck else {
                return Ok(state);
            };
            if get_prop(shown, "playback")?.as_str() != Some("images")
                || playback_of(deck)? != "native"
            {
                return Ok(state);
            }
            let slides = get_prop(deck, "slides")?;
            let slide = index_read(slides, get_prop(shown, "index")?)?;
            let step = if is_truthy(get_prop(shown, "fromStart")?) {
                0.0
            } else {
                clicks_of(slide)
            };
            let new_shown = spread_obj(
                &without_start(shown),
                [
                    ("playback", Value::String("native".into())),
                    ("step", js::number(step)),
                ],
            );
            Ok(spread_obj(&state, [("shown", new_shown)]))
        }
        "nextDeck" => step_deck(&state, decks_val, 1),
        "prevDeck" => step_deck(&state, decks_val, -1),
        "resumeWeb" => {
            if is_truthy(get_prop(&state, "webHold")?) {
                Ok(spread_obj(&state, [("webHold", Value::Bool(false))]))
            } else {
                Ok(state)
            }
        }
        "goto" => {
            let decks = is_array_or_err(decks_val, "find")?;
            let deck = find_deck(decks, get_prop(&state, "deckId")?)?;
            let act_idx = is_js_integer(get_prop(action, "index")?);
            let (Some(deck), Some(idx)) = (deck, act_idx) else {
                return Ok(state);
            };
            let len = slides_len(deck)?.unwrap_or(0.0);
            if idx < 0.0 || idx >= len {
                return Ok(state);
            }
            move_to(&state, deck, idx as usize, 0.0, true)
        }
        "selectDeck" => {
            let decks = is_array_or_err(decks_val, "find")?;
            let deck = find_deck(decks, get_prop(action, "deckId")?)?;
            let Some(deck) = deck else {
                return Ok(state);
            };
            if slides_len(deck)?.is_some_and(|l| l == 0.0) {
                return Ok(state);
            }
            move_to(&state, deck, 0, 0.0, true)
        }
        "take" => {
            let decks = is_array_or_err(decks_val, "find")?;
            take_slide(
                &state,
                decks,
                get_prop(action, "deckId")?,
                get_prop(action, "file")?,
            )
        }
        "nextSection" => jump_section(&state, decks_val, sections_val, 1),
        "prevSection" => jump_section(&state, decks_val, sections_val, -1),
        "selectSection" => {
            let sec_len = prop_length(sections_val)?;
            if js_strict_eq(&sec_len, &js::number(0.0)) {
                return Ok(state);
            }
            let decks = is_array_or_err(decks_val, "slice")?;
            let sections = is_array_or_err(sections_val, "map")?;
            let segments = segments_of(decks, sections)?;
            let sec_id = get_prop(action, "sectionId")?;
            let mut target_seg = None;
            for seg in segments {
                if let Some(sec) = seg.section
                    && js_strict_eq(get_opt_prop(sec, "id"), sec_id)
                {
                    target_seg = Some(seg);
                    break;
                }
            }
            if let Some(seg) = target_seg {
                for d in seg.decks {
                    if slides_len(d)?.is_some_and(|l| l > 0.0) {
                        return move_to(&state, d, 0, 0.0, true);
                    }
                }
            }
            Ok(state)
        }
        "toggleFreeze" => {
            if !is_truthy(get_prop(&state, "frozen")?) {
                return if get_prop(&state, "shown")?.is_null() {
                    Ok(state)
                } else {
                    Ok(spread_obj(&state, [("frozen", Value::Bool(true))]))
                };
            }
            let decks = is_array_or_err(decks_val, "find")?;
            let shown = get_prop(&state, "shown")?;
            let shown_deck_id = get_opt_prop(shown, "deckId");
            let deck = find_deck(decks, shown_deck_id)?;
            let live = locate_shown_ref(if is_nullish(shown) { None } else { Some(shown) }, deck)?;
            let Some(live) = live else {
                return Ok(spread_obj(&state, [("frozen", Value::Bool(false))]));
            };
            let live_deck_id = get_prop(&live, "deckId")?.clone();
            let live_index = get_prop(&live, "index")?.clone();
            Ok(spread_obj(
                &state,
                [
                    ("frozen", Value::Bool(false)),
                    ("deckId", live_deck_id),
                    ("index", live_index),
                    ("shown", live),
                ],
            ))
        }
        "toggleBlack" => {
            let black = is_truthy(get_prop(&state, "black")?);
            let kv = if black {
                get_prop(&state, "kv")?.clone()
            } else {
                Value::Bool(false)
            };
            Ok(spread_obj(
                &state,
                [
                    ("black", Value::Bool(!black)),
                    ("kv", kv),
                    ("webHold", Value::Bool(false)),
                ],
            ))
        }
        "toggleKv" => {
            if kv_on_air_ref(&state)? {
                let black = if get_prop(&state, "shown")?.is_null() {
                    Value::Bool(true)
                } else {
                    get_prop(&state, "black")?.clone()
                };
                return Ok(spread_obj(
                    &state,
                    [
                        ("kv", Value::Bool(false)),
                        ("black", black),
                        ("webHold", Value::Bool(false)),
                    ],
                ));
            }
            if get_prop(&state, "kvUrl")?.is_null() {
                return if is_truthy(get_prop(&state, "kv")?) {
                    Ok(spread_obj(
                        &state,
                        [("kv", Value::Bool(false)), ("webHold", Value::Bool(false))],
                    ))
                } else {
                    Ok(state)
                };
            }
            Ok(spread_obj(
                &state,
                [
                    ("kv", Value::Bool(true)),
                    ("black", Value::Bool(false)),
                    ("webHold", Value::Bool(false)),
                ],
            ))
        }
        "offAir" => {
            let shown_is_null = get_prop(&state, "shown")?.is_null();
            let black = is_truthy(get_prop(&state, "black")?);
            let kv = is_truthy(get_prop(&state, "kv")?);
            let frozen = is_truthy(get_prop(&state, "frozen")?);
            let web_hold = is_truthy(get_prop(&state, "webHold")?);
            let zoom_scale = get_prop(get_prop(&state, "zoom")?, "scale")?;
            if shown_is_null
                && !black
                && !kv
                && !frozen
                && !web_hold
                && js_strict_eq(zoom_scale, &js::number(1.0))
            {
                return Ok(state);
            }
            Ok(spread_obj(
                &state,
                [
                    ("shown", Value::Null),
                    ("frozen", Value::Bool(false)),
                    ("black", Value::Bool(false)),
                    ("kv", Value::Bool(false)),
                    ("webHold", Value::Bool(false)),
                    ("zoom", zoom_off()),
                ],
            ))
        }
        "zoomIn" => {
            let z = read_zoom(&state)?;
            with_zoom(state, (z.0 * ZOOM_STEP, z.1, z.2))
        }
        "zoomOut" => {
            let z = read_zoom(&state)?;
            with_zoom(state, (z.0 * (1.0 / ZOOM_STEP), z.1, z.2))
        }
        "zoomReset" => with_zoom(state, (1.0, 0.5, 0.5)),
        "zoomPan" => {
            let Some(dx) = is_js_finite(get_prop(action, "dx")?) else {
                return Ok(state);
            };
            let Some(dy) = is_js_finite(get_prop(action, "dy")?) else {
                return Ok(state);
            };
            let z = read_zoom(&state)?;
            let win = 1.0 / z.0;
            with_zoom(state, (z.0, z.1 + dx * win, z.2 + dy * win))
        }
        "zoomTo" => {
            let Some(cx) = is_js_finite(get_prop(action, "cx")?) else {
                return Ok(state);
            };
            let Some(cy) = is_js_finite(get_prop(action, "cy")?) else {
                return Ok(state);
            };
            let z = read_zoom(&state)?;
            with_zoom(state, (z.0, cx, cy))
        }
        "zoomSet" => {
            let Some(scale) = is_js_finite(get_prop(action, "scale")?) else {
                return Ok(state);
            };
            let Some(cx) = is_js_finite(get_prop(action, "cx")?) else {
                return Ok(state);
            };
            let Some(cy) = is_js_finite(get_prop(action, "cy")?) else {
                return Ok(state);
            };
            with_zoom(state, (scale, cx, cy))
        }
        "setTransition" => {
            let tr = get_prop(action, "transition")?.clone();
            Ok(spread_obj(&state, [("transition", tr)]))
        }
        "setAutoAdvance" => {
            let on_v = get_prop(action, "on")?;
            if let Some(b) = on_v.as_bool() {
                Ok(spread_obj(&state, [("autoAdvance", Value::Bool(b))]))
            } else {
                Ok(state)
            }
        }
        "mediaPlay" | "mediaPause" | "mediaSeek" | "mediaRestart" | "mediaLoop" => Ok(state),
        _ => Ok(js::undefined()),
    }
}

fn kv_on_air_ref(s: &Value) -> Result<bool, String> {
    let black = is_truthy(get_prop(s, "black")?);
    if black {
        return Ok(false);
    }
    if get_prop(s, "kvUrl")?.is_null() {
        return Ok(false);
    }
    Ok(is_truthy(get_prop(s, "kv")?) || get_prop(s, "shown")?.is_null())
}

fn locate_shown_ref(shown: Option<&Value>, deck: Option<&Value>) -> Result<Option<Value>, String> {
    let (Some(shown), Some(deck)) = (shown, deck) else {
        return Ok(None);
    };
    if !is_truthy(shown) || !is_truthy(deck) {
        return Ok(None);
    }
    if !js_strict_eq(get_prop(deck, "id")?, get_prop(shown, "deckId")?) {
        return Ok(None);
    }
    let slides = get_prop(deck, "slides")?;
    let shown_index = get_prop(shown, "index")?;
    let shown_file = get_prop(shown, "file")?;
    let at_cur = index_read(slides, shown_index)?;
    let index_val = if js_strict_eq(get_opt_prop(at_cur, "file"), shown_file) {
        shown_index.clone()
    } else {
        let arr = slides_vec(deck)?;
        let mut found: isize = -1;
        for (i, s) in arr.iter().enumerate() {
            if js_strict_eq(get_prop(s, "file")?, shown_file) {
                found = i as isize;
                break;
            }
        }
        if found < 0 {
            return Ok(None);
        }
        js::number(found as f64)
    };
    if let Some(n) = js::as_number(&index_val)
        && n < 0.0
    {
        return Ok(None);
    }
    let fit = sanitize_fit(get_prop(deck, "fit")?);
    let audio = sanitize_deck_audio(get_prop(deck, "audio")?);
    let had = get_prop(shown, "audio")?;
    let (had_vol, had_muted) = if is_nullish(had) {
        (js::number(DEFAULT_DECK_VOLUME), Value::Bool(false))
    } else {
        (
            get_prop(had, "volume")?.clone(),
            get_prop(had, "muted")?.clone(),
        )
    };
    let shown_fit = get_prop(shown, "fit")?;
    let shown_fit_str = if is_nullish(shown_fit) {
        Some("fit")
    } else {
        shown_fit.as_str()
    };
    if js_strict_eq(&index_val, shown_index)
        && shown_fit_str == Some(fit)
        && js_strict_eq(&had_vol, get_prop(&audio, "volume")?)
        && js_strict_eq(&had_muted, get_prop(&audio, "muted")?)
    {
        return Ok(Some(shown.clone()));
    }
    Ok(Some(spread_obj(
        shown,
        [
            ("index", index_val),
            ("fit", Value::String(fit.into())),
            ("audio", audio),
        ],
    )))
}

fn pending_take_ref(state: &Value, decks_val: &Value) -> Result<bool, String> {
    if is_truthy(get_prop(state, "frozen")?) || get_prop(state, "deckId")?.is_null() {
        return Ok(false);
    }
    let shown = get_prop(state, "shown")?;
    if is_truthy(shown) {
        let decks = is_array_or_err(decks_val, "some")?;
        if has_deck_id(decks, get_prop(shown, "deckId")?)? {
            return Ok(false);
        }
    }
    let decks = is_array_or_err(decks_val, "find")?;
    let state_deck_id = get_prop(state, "deckId")?;
    let Some(deck) = find_deck(decks, state_deck_id)? else {
        return Ok(false);
    };
    let Some(idx) = is_js_integer(get_prop(state, "index")?) else {
        return Ok(false);
    };
    let Some(len) = slides_len(deck)? else {
        return Ok(false);
    };
    Ok(idx >= 0.0 && idx < len)
}

// ---- Exported functions ----

/// Port of `kvOnAir` (`src/shared/program.ts:135`).
pub fn kv_on_air(s: Value) -> Result<bool, String> {
    kv_on_air_ref(&s)
}

/// Port of `zoomApplies` (`src/shared/program.ts:143`).
pub fn zoom_applies(s: Value) -> Result<bool, String> {
    if get_prop(&s, "shown")?.is_null() {
        return Ok(false);
    }
    Ok(!kv_on_air_ref(&s)?)
}

/// Port of `segmentOfDeck` (`src/shared/program.ts:203`).
pub fn segment_of_deck(decks: Value, sections: Value, deck_id: Value) -> Result<f64, String> {
    if deck_id.is_null() {
        return Ok(-1.0);
    }
    let decks = is_array_or_err(&decks, "slice")?;
    let sections = is_array_or_err(&sections, "map")?;
    let segments = segments_of(decks, sections)?;
    for (i, seg) in segments.iter().enumerate() {
        for &d in &seg.decks {
            if js_strict_eq(get_prop(d, "id")?, &deck_id) {
                return Ok(i as f64);
            }
        }
    }
    Ok(-1.0)
}

/// Port of `locateShown` (`src/shared/program.ts:298`).
pub fn locate_shown(shown: Option<Value>, deck: Option<Value>) -> Result<Option<Value>, String> {
    locate_shown_ref(shown.as_ref(), deck.as_ref())
}

/// `shown` without its `fromStart` mark.
fn without_start(shown: &Value) -> Value {
    let mut rest = shown.clone();
    if let Some(o) = rest.as_object_mut() {
        o.shift_remove("fromStart");
    }
    rest
}

/// Port of `playAsImages` (`src/shared/program.ts`): `next`, whose native deck has no slide show
/// yet, as still images. Only a take marks the slide `fromStart`: after a move inside the deck the
/// operator keeps the finished slide they saw.
pub fn play_as_images(prev: &Value, next: &mut Value) {
    let before = &prev["shown"];
    let shown = &mut next["shown"];
    let fresh = shown["step"].as_f64().unwrap_or(0.0) == 0.0
        && (before["deckId"] != shown["deckId"]
            || (before["fromStart"] == true && before["index"] == shown["index"]));
    shown["playback"] = Value::String("images".into());
    shown["step"] = js::number(0.0);
    if fresh {
        shown["fromStart"] = Value::Bool(true);
    }
}

/// Port of `followSlideOrder` (`src/shared/program.ts:336`).
pub fn follow_slide_order(state: Value, deck_id: String, order: Vec<f64>) -> Result<Value, String> {
    let target = Value::String(deck_id);
    let mut max_index = -1.0_f64;
    let state_deck_id = get_prop(&state, "deckId")?;
    let state_index = get_prop(&state, "index")?;
    if js_strict_eq(state_deck_id, &target) {
        max_index = js_max(max_index, to_number(state_index));
    }
    let state_shown = get_prop(&state, "shown")?;
    if js_strict_eq(get_opt_prop(state_shown, "deckId"), &target) {
        max_index = js_max(max_index, to_number(get_prop(state_shown, "index")?));
    }
    let n = order.len();
    let is_perm = {
        let mut seen = vec![false; n];
        let mut ok = true;
        for &v in &order {
            if !v.is_finite() || v.fract() != 0.0 || v < 0.0 || (v as usize) >= n {
                ok = false;
                break;
            }
            let u = v as usize;
            if seen[u] {
                ok = false;
                break;
            }
            seen[u] = true;
        }
        ok
    };
    if max_index < 0.0 || !is_perm || max_index >= n as f64 {
        return Ok(state);
    }
    let remap = |i_val: &Value| -> Value {
        let target_f = js::as_number(i_val);
        if let Some(tf) = target_f
            && let Some(pos) = order.iter().position(|&x| x == tf)
        {
            return js::number(pos as f64);
        }
        i_val.clone()
    };
    let next_index = if js_strict_eq(state_deck_id, &target) {
        remap(state_index)
    } else {
        state_index.clone()
    };
    let next_shown =
        if is_truthy(state_shown) && js_strict_eq(get_prop(state_shown, "deckId")?, &target) {
            let remapped = remap(get_prop(state_shown, "index")?);
            spread_obj(state_shown, [("index", remapped)])
        } else {
            state_shown.clone()
        };
    if js_strict_eq(&next_index, state_index)
        && js_strict_eq(
            get_opt_prop(&next_shown, "index"),
            get_opt_prop(state_shown, "index"),
        )
    {
        return Ok(state);
    }
    Ok(spread_obj(
        &state,
        [("index", next_index), ("shown", next_shown)],
    ))
}

/// Port of `pendingTake` (`src/shared/program.ts:365`).
pub fn pending_take(state: Value, decks: Value) -> Result<bool, String> {
    pending_take_ref(&state, &decks)
}

/// Port of `webKey` (`src/shared/program.ts:385`).
pub fn web_key(state: Value, decks: Value, action: Value) -> Result<Option<String>, String> {
    let action_type = get_prop(&action, "type")?.as_str();
    if action_type != Some("next") && action_type != Some("prev") {
        return Ok(None);
    }
    let shown = get_prop(&state, "shown")?;
    if !is_truthy(get_opt_prop(shown, "web"))
        || !js_strict_eq(get_prop(shown, "deckId")?, get_prop(&state, "deckId")?)
    {
        return Ok(None);
    }
    if !on_live_web_deck(&state, &decks)? {
        return Ok(None);
    }
    Ok(Some(
        if action_type == Some("next") {
            "ArrowRight"
        } else {
            "ArrowLeft"
        }
        .to_string(),
    ))
}

/// Port of `reduce` (`src/shared/program.ts:446`).
pub fn reduce(
    state: Value,
    action: Value,
    decks: Value,
    sections: Value,
    now: Value,
) -> Result<Value, String> {
    let now_val = if js::is_undefined(&now) {
        js::number(pinned::now_ms())
    } else {
        now
    };
    let sections_val = if js::is_undefined(&sections) {
        Value::Array(Vec::new())
    } else {
        sections
    };
    let act_type = get_prop(&action, "type")?;
    if act_type.as_str().is_some_and(|s| s.starts_with("media")) {
        return reduce_media(state, &action, &now_val);
    }
    let prev = state.clone();
    let next = reduce_core(state, &action, &decks, &sections_val)?;
    if is_truthy(&next) {
        with_media(&prev, next, &decks, &now_val)
    } else {
        Ok(next)
    }
}

/// Port of `reconcile` (`src/shared/program.ts:679`).
pub fn reconcile(state: Value, decks: Value) -> Result<Value, String> {
    let state_shown = get_prop(&state, "shown")?;
    let decks_slice = is_array_or_err(&decks, "find")?;
    let shown = if is_truthy(state_shown) {
        let deck = find_deck(decks_slice, get_prop(state_shown, "deckId")?)?;
        locate_shown_ref(Some(state_shown), deck)?
    } else {
        None
    };

    let mut deck_id = get_prop(&state, "deckId")?.clone();
    let mut index = get_prop(&state, "index")?.clone();
    let cur = find_deck(decks_slice, &deck_id)?;
    let cur_len = match cur {
        Some(d) => slides_len(d)?,
        None => None,
    };
    if cur.is_none() || cur_len == Some(0.0) {
        let mut first_id = Value::Null;
        for d in decks_slice {
            if slides_len(d)?.is_some_and(|l| l > 0.0) {
                first_id = get_prop(d, "id")?.clone();
                break;
            }
        }
        deck_id = first_id;
        index = js::number(0.0);
    } else if let Some(len) = cur_len {
        let idx_num = to_number(&index);
        if idx_num >= len {
            index = js::number(len - 1.0);
        } else if idx_num < 0.0 {
            index = js::number(0.0);
        }
    }

    let state_frozen = get_prop(&state, "frozen")?;
    let frozen_val = if !is_truthy(state_frozen) {
        state_frozen.clone()
    } else if shown.is_none() {
        Value::Bool(false)
    } else {
        Value::Bool(cur.is_some())
    };
    let shown_val = shown.unwrap_or(Value::Null);
    let shown_same = shown_val == *state_shown;
    if js_strict_eq(&deck_id, get_prop(&state, "deckId")?)
        && js_strict_eq(&index, get_prop(&state, "index")?)
        && shown_same
        && js_strict_eq(&frozen_val, state_frozen)
    {
        return Ok(state);
    }
    let mut next = spread_obj(
        &state,
        [
            ("deckId", deck_id),
            ("index", index),
            ("shown", shown_val.clone()),
            ("frozen", frozen_val),
        ],
    );
    if !is_truthy(&shown_val)
        && let Some(m) = next.as_object_mut()
    {
        m.shift_remove("media");
    }
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn initial_state() -> Value {
        json!({
            "deckId": null,
            "index": 0,
            "shown": null,
            "frozen": false,
            "black": false,
            "kv": false,
            "kvUrl": null,
            "transition": "cut",
            "autoAdvance": false,
            "take": 0,
            "webHold": false,
            "webPageSounds": false,
            "canvas": { "width": 1920, "height": 1080, "origin": "default" },
            "airEvent": null,
            "zoom": { "scale": 1, "cx": 0.5, "cy": 0.5 }
        })
    }

    fn deck(id: &str, count: usize) -> Value {
        let slides: Vec<Value> = (1..=count)
            .map(|i| json!({ "file": format!("{i:03}.png"), "notes": "" }))
            .collect();
        json!({ "id": id, "slides": slides, "fit": "fit", "audio": { "volume": 100, "muted": false } })
    }

    #[test]
    fn next_prev_and_black_roundtrip() {
        let decks = json!([deck("d1", 3)]);
        let s = reduce(
            initial_state(),
            json!({ "type": "selectDeck", "deckId": "d1" }),
            decks.clone(),
            js::undefined(),
            json!(1000),
        )
        .expect("selectDeck");
        assert_eq!(s["index"], 0);
        assert_eq!(s["shown"]["file"], "001.png");
        assert_eq!(s["take"], 1);

        let s = reduce(
            s,
            json!({ "type": "next" }),
            decks.clone(),
            js::undefined(),
            json!(2000),
        )
        .expect("next");
        assert_eq!(s["index"], 1);
        assert_eq!(s["shown"]["file"], "002.png");
        assert_eq!(s["take"], 2);

        let s = reduce(
            s,
            json!({ "type": "prev" }),
            decks.clone(),
            js::undefined(),
            json!(3000),
        )
        .expect("prev");
        assert_eq!(s["index"], 0);
        assert_eq!(s["shown"]["file"], "001.png");

        let s = reduce(
            s,
            json!({ "type": "toggleBlack" }),
            decks.clone(),
            js::undefined(),
            json!(4000),
        )
        .expect("black on");
        assert_eq!(s["black"], true);
        let s = reduce(
            s,
            json!({ "type": "toggleBlack" }),
            decks,
            js::undefined(),
            json!(5000),
        )
        .expect("black off");
        assert_eq!(s["black"], false);
    }

    #[test]
    fn kv_and_zoom_applies() {
        let mut s = initial_state();
        s["kvUrl"] = json!("slide://kv/e1/kv.jpg");
        assert!(kv_on_air(s.clone()).expect("standby kv"));
        assert!(!zoom_applies(s.clone()).expect("no zoom on kv"));
        s["black"] = json!(true);
        assert!(!kv_on_air(s).expect("black hides kv"));
    }

    #[test]
    fn media_clock_lifecycle() {
        let decks = json!([{
            "id": "m1",
            "source": "media",
            "slides": [{ "file": "001.png", "video": "001.mp4", "duration": 30, "notes": "" }],
            "fit": "fit",
            "audio": { "volume": 100, "muted": false }
        }]);
        let s = reduce(
            initial_state(),
            json!({ "type": "selectDeck", "deckId": "m1" }),
            decks.clone(),
            js::undefined(),
            json!(10_000),
        )
        .expect("select media");
        assert_eq!(s["media"]["playing"], true);
        assert_eq!(s["media"]["since"], 10_000);
        let s = reduce(
            s,
            json!({ "type": "mediaPause" }),
            decks.clone(),
            js::undefined(),
            json!(15_000),
        )
        .expect("pause");
        assert_eq!(s["media"]["playing"], false);
        assert_eq!(s["media"]["at"], 5);
        let s = reduce(
            s,
            json!({ "type": "mediaSeek", "at": 12 }),
            decks,
            js::undefined(),
            json!(16_000),
        )
        .expect("seek");
        assert_eq!(s["media"]["at"], 12);
        assert_eq!(s["media"]["seek"], 1);
    }

    #[test]
    fn follow_slide_order_remaps_indices() {
        let mut s = initial_state();
        s["deckId"] = json!("d1");
        s["index"] = json!(0);
        s["shown"] = json!({ "deckId": "d1", "index": 1, "file": "002.png" });
        let next = follow_slide_order(s, "d1".into(), vec![2.0, 0.0, 1.0]).expect("remap");
        assert_eq!(next["index"], 1);
        assert_eq!(next["shown"]["index"], 2);
    }
}
