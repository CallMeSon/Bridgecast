//! The Rust port of `src/main/slideshow/audio-pipe.ts`: which sound is wanted and what level
//! PowerPoint's own audio session gets. The classes stay where they are (`PcmBlocker` is ported by
//! hand in the app).

#![forbid(unsafe_code)]

use crate::js;
use serde_json::{Map, Value};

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

/// `s?.[key]` read of `shown?.playback` style optional access.
fn opt_prop<'a>(v: &'a Value, key: &str) -> &'a Value {
    static UNDEF: std::sync::LazyLock<Value> = std::sync::LazyLock::new(js::undefined);
    if is_plain_object(v)
        && let Some(o) = v.as_object()
    {
        return o.get(key).unwrap_or(&UNDEF);
    }
    &UNDEF
}

/// `kvOnAir` of `src/shared/program.ts`: `!s.black && s.kvUrl !== null && (s.kv || s.shown === null)`.
fn kv_on_air(s: &Value) -> Result<bool, String> {
    if is_truthy(get_prop(s, "black")?) {
        return Ok(false);
    }
    if get_prop(s, "kvUrl")?.is_null() {
        return Ok(false);
    }
    Ok(is_truthy(get_prop(s, "kv")?) || get_prop(s, "shown")?.is_null())
}

fn native_live_ref(s: &Value) -> Result<bool, String> {
    let shown = get_prop(s, "shown")?;
    Ok(opt_prop(shown, "playback").as_str() == Some("native"))
}

fn sound_wanted_ref(s: &Value) -> Result<bool, String> {
    if !native_live_ref(s)? {
        return Ok(false);
    }
    Ok(!(is_truthy(get_prop(s, "black")?) || kv_on_air(s)?))
}

/// Port of `nativeLive` (`src/main/slideshow/audio-pipe.ts:217`): a native deck's slide is shown.
pub fn native_live(s: Value) -> Result<bool, String> {
    native_live_ref(&s)
}

/// Port of `soundWanted` (`src/main/slideshow/audio-pipe.ts:226`): a native slide is on air and
/// neither Black nor a KV covers it.
pub fn sound_wanted(s: Value) -> Result<bool, String> {
    sound_wanted_ref(&s)
}

/// Port of `webSoundWanted` (`src/main/slideshow/audio-pipe.ts:234`).
pub fn web_sound_wanted(s: Value) -> Result<bool, String> {
    let shown = get_prop(&s, "shown")?;
    if !is_truthy(opt_prop(shown, "web")) {
        return Ok(false);
    }
    Ok(!(is_truthy(get_prop(&s, "black")?) || kv_on_air(&s)?))
}

/// Port of `sessionSound` (`src/main/slideshow/audio-pipe.ts:243`): PowerPoint's own audio session
/// for the program: the live native deck's level times the master (at most 1), muted when either is
/// muted or Black/KV covers the slide. `None` when no native slide is shown.
pub fn session_sound(s: Value, audio: Value) -> Result<Option<Value>, String> {
    if !native_live_ref(&s)? {
        return Ok(None);
    }
    let shown = get_prop(&s, "shown")?;
    let deck_audio = opt_prop(shown, "audio");
    // `shown?.audio ?? DEFAULT_DECK_AUDIO`
    let deck = if is_nullish(deck_audio) {
        let mut d = Map::new();
        d.insert("volume".into(), js::number(100.0));
        d.insert("muted".into(), Value::Bool(false));
        Value::Object(d)
    } else {
        deck_audio.clone()
    };
    let covered = !sound_wanted_ref(&s)?;
    // `pptSessionSound(deck, master, covered)` of `src/shared/audio-levels.ts`.
    let deck_volume = to_number(get_prop(&deck, "volume")?);
    let master_volume = to_number(get_prop(&audio, "masterVolume")?);
    let product = (deck_volume / 100.0) * (master_volume / 100.0);
    // `Math.min(1, Math.max(0, x))` is NaN for NaN and keeps +0 for -0; `clamp` does neither.
    #[allow(clippy::manual_clamp)]
    let volume = if product.is_nan() {
        f64::NAN
    } else {
        product.max(0.0).min(1.0)
    };
    // `covered || deck.muted || master.muted`: the first truthy value, else the last one.
    let muted = if covered {
        Value::Bool(true)
    } else {
        let d = get_prop(&deck, "muted")?;
        if is_truthy(d) {
            d.clone()
        } else {
            get_prop(&audio, "muted")?.clone()
        }
    };
    let mut out = Map::new();
    out.insert("volume".into(), js::number(volume));
    out.insert("muted".into(), muted);
    Ok(Some(Value::Object(out)))
}
