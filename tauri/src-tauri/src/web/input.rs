//! Operator input for a live web page (Interact), checked and turned into the helper's
//! normalised events (`validatePrepareInput` in `src/main/web/policy.ts` followed by the
//! WebView2 backend's `input`). Hand port: that file imports Electron, so it is not a pure unit
//! for rust-anything; the cases of `policy.test.ts` are repeated below.

use serde_json::{Value, json};

const MOUSE_TYPES: [&str; 4] = ["mouseDown", "mouseUp", "mouseMove", "mouseLeave"];
const BUTTONS: [&str; 3] = ["left", "right", "middle"];
const KEY_TYPES: [&str; 3] = ["keyDown", "keyUp", "char"];
const MODIFIERS: [&str; 4] = ["shift", "control", "alt", "meta"];
const MAX_KEY_LENGTH: usize = 32;
const MAX_WHEEL_DELTA: f64 = 100_000.0;

/// Interact may be turned on only for a page on air; off is always allowed.
pub fn interact_allowed(on: bool, live: bool) -> bool {
    !on || live
}

fn unit(v: &Value) -> Option<f64> {
    v.as_f64()
        .filter(|n| n.is_finite() && (0.0..=1.0).contains(n))
}

/// A canvas pixel for a 0..1 position, then back to 0..1 for the helper (as Electron did).
fn through_pixels(v: f64, size: i64) -> f64 {
    let size = size.max(1);
    let px = ((v * size as f64).round() as i64).clamp(0, (size - 1).max(0));
    (px as f64 / size as f64).clamp(0.0, 1.0)
}

fn wheel(v: &Value) -> Option<f64> {
    v.as_f64()
        .filter(|n| n.is_finite() && n.abs() <= MAX_WHEEL_DELTA)
}

/// The helper's key name: the DOM name, with `space` spellings as a space.
fn key_name(dom: &str) -> String {
    match dom {
        "space" | "Space" => " ".into(),
        other => other.into(),
    }
}

/// One input event of the operator, or `None` for anything wrong, and for any input while the
/// deck is on air, not frozen and without Interact.
pub fn prepare_input(
    raw: &Value,
    canvas: (i64, i64),
    live: bool,
    frozen: bool,
    interact: bool,
) -> Option<Value> {
    if live && !frozen && !interact {
        return None;
    }
    let r = raw.as_object()?;
    let text = |k: &str| r.get(k).and_then(Value::as_str);
    match text("kind")? {
        "mouse" => {
            let kind = text("type").filter(|t| MOUSE_TYPES.contains(t))?;
            let (x, y) = (unit(r.get("x")?)?, unit(r.get("y")?)?);
            let button = text("button").filter(|b| BUTTONS.contains(b))?;
            let clicks = r
                .get("clickCount")?
                .as_i64()
                .filter(|c| (0..=3).contains(c))?;
            if kind == "mouseLeave" {
                return Some(
                    json!({ "kind": "mouse", "type": kind, "x": 0, "y": 0, "button": "left", "clickCount": 0 }),
                );
            }
            Some(json!({
                "kind": "mouse", "type": kind,
                "x": through_pixels(x, canvas.0), "y": through_pixels(y, canvas.1),
                "button": button, "clickCount": clicks
            }))
        }
        "wheel" => {
            let (x, y) = (unit(r.get("x")?)?, unit(r.get("y")?)?);
            let (dx, dy) = (wheel(r.get("deltaX")?)?, wheel(r.get("deltaY")?)?);
            // DOM sign in, Electron sign (negated) to the helper, as before.
            let flip = |d: f64| if d == 0.0 { 0.0 } else { -d };
            Some(json!({
                "kind": "wheel",
                "x": through_pixels(x, canvas.0), "y": through_pixels(y, canvas.1),
                "deltaX": flip(dx), "deltaY": flip(dy)
            }))
        }
        "key" => {
            let kind = text("type").filter(|t| KEY_TYPES.contains(t))?;
            let code =
                text("keyCode").filter(|k| !k.is_empty() && k.chars().count() <= MAX_KEY_LENGTH)?;
            let mods = r
                .get("modifiers")?
                .as_array()
                .filter(|m| m.len() <= MODIFIERS.len())?;
            if !mods
                .iter()
                .all(|m| m.as_str().is_some_and(|m| MODIFIERS.contains(&m)))
            {
                return None;
            }
            let key = if kind == "char" {
                code.to_string()
            } else {
                key_name(code)
            };
            Some(json!({ "kind": "key", "type": kind, "keyCode": key, "modifiers": mods }))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CANVAS: (i64, i64) = (1920, 1080);
    fn click() -> Value {
        json!({ "kind": "mouse", "type": "mouseDown", "x": 0.5, "y": 0.5, "button": "left", "clickCount": 1 })
    }
    fn idle(raw: &Value) -> Option<Value> {
        prepare_input(raw, CANVAS, false, false, false)
    }
    fn with(base: Value, k: &str, v: Value) -> Value {
        let mut b = base;
        b[k] = v;
        b
    }

    #[test]
    fn live_input_needs_freeze_or_interact() {
        assert!(prepare_input(&click(), CANVAS, true, false, false).is_none());
        assert!(prepare_input(&click(), CANVAS, true, true, false).is_some());
        assert!(prepare_input(&click(), CANVAS, true, false, true).is_some());
        assert!(prepare_input(&click(), CANVAS, false, false, false).is_some());
        assert!(prepare_input(&click(), CANVAS, false, false, true).is_some());
    }

    #[test]
    fn positions_go_through_canvas_pixels_and_stay_inside() {
        let e = idle(&click()).unwrap();
        assert_eq!(e["x"].as_f64().unwrap(), 960.0 / 1920.0);
        assert_eq!(e["y"].as_f64().unwrap(), 540.0 / 1080.0);
        let edge = idle(&with(with(click(), "x", json!(1)), "y", json!(1))).unwrap();
        assert_eq!(edge["x"].as_f64().unwrap(), 1919.0 / 1920.0);
        assert_eq!(edge["y"].as_f64().unwrap(), 1079.0 / 1080.0);
        let origin = idle(&with(with(click(), "x", json!(0)), "y", json!(0))).unwrap();
        assert_eq!(
            (origin["x"].as_f64(), origin["y"].as_f64()),
            (Some(0.0), Some(0.0))
        );
        for bad in [json!(-0.1), json!(1.1), json!("0.5"), json!(null)] {
            assert!(idle(&with(click(), "x", bad)).is_none());
        }
    }

    #[test]
    fn unknown_kinds_types_buttons_and_junk_are_refused() {
        assert!(idle(&with(click(), "kind", json!("touch"))).is_none());
        assert!(idle(&with(click(), "type", json!("mouseEnter"))).is_none());
        assert!(idle(&with(click(), "button", json!("back"))).is_none());
        assert!(idle(&with(click(), "clickCount", json!(99))).is_none());
        assert!(idle(&json!(null)).is_none());
        assert!(idle(&json!("x")).is_none());
    }

    #[test]
    fn mouse_leave_has_no_position() {
        let leave = json!({ "kind": "mouse", "type": "mouseLeave", "x": 0.2, "y": 0.9, "button": "left", "clickCount": 0 });
        let e = idle(&leave).unwrap();
        assert_eq!((e["x"].as_i64(), e["y"].as_i64()), (Some(0), Some(0)));
        assert!(prepare_input(&leave, CANVAS, true, false, false).is_none());
    }

    #[test]
    fn wheel_flips_the_sign_and_refuses_junk() {
        let w = json!({ "kind": "wheel", "x": 0.5, "y": 0.5, "deltaX": 0, "deltaY": 120 });
        let e = idle(&w).unwrap();
        assert_eq!(
            (e["deltaX"].as_f64(), e["deltaY"].as_f64()),
            (Some(0.0), Some(-120.0))
        );
        assert!(idle(&with(w.clone(), "deltaY", json!(1e9))).is_none());
        assert!(idle(&with(w, "deltaY", json!("x"))).is_none());
    }

    #[test]
    fn keys_keep_dom_names_and_chars_stay_literal() {
        let k = json!({ "kind": "key", "type": "keyDown", "keyCode": "ArrowRight", "modifiers": ["shift"] });
        assert_eq!(idle(&k).unwrap()["keyCode"], json!("ArrowRight"));
        assert_eq!(
            idle(&with(k.clone(), "keyCode", json!(" "))).unwrap()["keyCode"],
            json!(" ")
        );
        assert_eq!(
            idle(&with(k.clone(), "keyCode", json!("Space"))).unwrap()["keyCode"],
            json!(" ")
        );
        let c = json!({ "kind": "key", "type": "char", "keyCode": "a", "modifiers": [] });
        assert_eq!(idle(&c).unwrap()["keyCode"], json!("a"));
        assert_eq!(
            idle(&with(c, "keyCode", json!("Space"))).unwrap()["keyCode"],
            json!("Space")
        );
    }

    #[test]
    fn bad_keys_are_refused() {
        let k = json!({ "kind": "key", "type": "keyDown", "keyCode": "a", "modifiers": [] });
        assert!(idle(&with(k.clone(), "keyCode", json!("x".repeat(33)))).is_none());
        assert!(idle(&with(k.clone(), "keyCode", json!(""))).is_none());
        assert!(idle(&with(k.clone(), "type", json!("keyPress"))).is_none());
        assert!(idle(&with(k.clone(), "modifiers", json!(["hyper"]))).is_none());
        assert!(idle(&with(k, "modifiers", json!("shift"))).is_none());
    }

    #[test]
    fn interact_turns_on_only_for_a_page_on_air() {
        assert!(interact_allowed(false, false));
        assert!(interact_allowed(true, true));
        assert!(!interact_allowed(true, false));
    }
}
