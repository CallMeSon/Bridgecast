//! Prepare window for web decks (`src/main/web/prepare-window.ts`): one resizable window per
//! web deck (`#/prepare?deck=<id>`) on the operator display, never on the HDMI display. Its
//! bounds are saved per PC in `<data_root>/prepare-window.json` and clamped to reachable
//! displays when reopened. Never opens pop-ups, never navigates off the app origin, and
//! never counts for the ready gate.

use crate::hdmi::{HdmiManager, Rect};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

const PREPARE_MIN_W: i64 = 800;
const PREPARE_MIN_H: i64 = 560;
const PREPARE_MAX_BOUND: f64 = 20_000.0;
/// Part of a saved window that must sit on a display for the saved spot to count as reachable.
const MIN_VISIBLE_W: i64 = 160;
const MIN_VISIBLE_H: i64 = 80;
/// Origins the Prepare window is allowed to load (packaged WebView2, other platforms, Vite dev).
const APP_ORIGINS: [&str; 3] = [
    "http://tauri.localhost",
    "tauri://localhost",
    "http://localhost:1420",
];

/// The deck a Prepare window was opened for, or `None` when `label` is not a Prepare window.
pub fn deck_of_label(label: &str) -> Option<&str> {
    label.strip_prefix("prepare-")
}

/// Label for a deck's Prepare window, or `None` when `deck_id` has characters that cannot go into
/// a window label or hash query.
pub fn label_for(deck_id: &str) -> Option<String> {
    if deck_id.is_empty()
        || deck_id.len() > 128
        || !deck_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return None;
    }
    Some(format!("prepare-{deck_id}"))
}

/// 92% of the work area, at most 1600x1000, centred (`prepareBounds` in `prepare-window.ts`).
pub fn prepare_bounds(work_area: Rect) -> Rect {
    let width = 1600_i64.min(((work_area.width as f64) * 0.92).round() as i64);
    let height = 1000_i64.min(((work_area.height as f64) * 0.92).round() as i64);
    Rect {
        width,
        height,
        x: work_area.x + (((work_area.width - width) as f64) / 2.0).round() as i64,
        y: work_area.y + (((work_area.height - height) as f64) / 2.0).round() as i64,
    }
}

fn overlap(a: Rect, b: Rect) -> (i64, i64) {
    (
        (a.x + a.width).min(b.x + b.width) - a.x.max(b.x),
        (a.y + a.height).min(b.y + b.height) - a.y.max(b.y),
    )
}

/// A saved window rectangle made safe for the displays that exist now, or `None` when it is
/// corrupt or not reachable (`clampSavedBounds` in `prepare-window.ts`).
pub fn clamp_saved_bounds(saved: &Value, work_areas: &[Rect]) -> Option<Rect> {
    let obj = saved.as_object()?;
    let read = |k: &str| obj.get(k)?.as_f64().filter(|n| n.is_finite());
    let (x, y, w, h) = (read("x")?, read("y")?, read("width")?, read("height")?);
    if w < PREPARE_MIN_W as f64
        || h < PREPARE_MIN_H as f64
        || w > PREPARE_MAX_BOUND
        || h > PREPARE_MAX_BOUND
    {
        return None;
    }
    let rect = Rect {
        x: x.round() as i64,
        y: y.round() as i64,
        width: w.round() as i64,
        height: h.round() as i64,
    };
    let mut best: Option<Rect> = None;
    let mut best_area: i64 = 0;
    for &wa in work_areas {
        let (ow, oh) = overlap(rect, wa);
        if ow < MIN_VISIBLE_W || oh < MIN_VISIBLE_H {
            continue;
        }
        let area = ow.saturating_mul(oh);
        if area > best_area {
            best_area = area;
            best = Some(wa);
        }
    }
    let best = best?;
    let width = rect
        .width
        .min(best.width)
        .max(PREPARE_MIN_W.min(best.width));
    let height = rect
        .height
        .min(best.height)
        .max(PREPARE_MIN_H.min(best.height));
    Some(Rect {
        width,
        height,
        x: rect.x.max(best.x).min(best.x + best.width - width),
        y: rect.y.max(best.y).min(best.y + best.height - height),
    })
}

fn is_app_origin(url: &str) -> bool {
    APP_ORIGINS
        .iter()
        .any(|origin| url == *origin || url.starts_with(&format!("{origin}/")))
}

fn work_areas(app: &AppHandle) -> Vec<Rect> {
    let areas: Vec<Rect> = app
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .map(|m| {
            let s = m.scale_factor().max(0.1);
            let wa = m.work_area();
            Rect {
                x: (wa.position.x as f64 / s).round() as i64,
                y: (wa.position.y as f64 / s).round() as i64,
                width: (wa.size.width as f64 / s).round() as i64,
                height: (wa.size.height as f64 / s).round() as i64,
            }
        })
        .filter(|r| r.width > 0 && r.height > 0)
        .collect();
    if areas.is_empty() {
        HdmiManager::real_display_rects(app)
    } else {
        areas
    }
}

fn operator_work_area(app: &AppHandle, areas: &[Rect], quiet: bool) -> Rect {
    let fallback = areas.first().copied().unwrap_or(Rect {
        x: 0,
        y: 0,
        width: 1920,
        height: 1040,
    });
    if quiet {
        return fallback;
    }
    let Some(main_win) = app.get_webview_window("main") else {
        return fallback;
    };
    let Some(main_rect) = HdmiManager::window_bounds(&main_win) else {
        return fallback;
    };
    let cx = main_rect.x + main_rect.width / 2;
    let cy = main_rect.y + main_rect.height / 2;
    areas
        .iter()
        .copied()
        .find(|a| cx >= a.x && cx < a.x + a.width && cy >= a.y && cy < a.y + a.height)
        .unwrap_or(fallback)
}

fn bounds_file(data_root: &Path) -> PathBuf {
    data_root.join("prepare-window.json")
}

fn load_bounds(data_root: &Path, areas: &[Rect]) -> Option<Rect> {
    let raw = std::fs::read_to_string(bounds_file(data_root)).ok()?;
    let parsed: Value = serde_json::from_str(&raw).ok()?;
    clamp_saved_bounds(&parsed, areas)
}

fn save_bounds(win: &WebviewWindow, data_root: &Path) {
    if win.is_minimized().unwrap_or(false) || win.is_fullscreen().unwrap_or(false) {
        return;
    }
    let Some(r) = HdmiManager::window_bounds(win) else {
        return;
    };
    let payload = json!({
        "x": r.x,
        "y": r.y,
        "width": r.width,
        "height": r.height
    });
    let _ = std::fs::write(bounds_file(data_root), payload.to_string());
}

/// Opens the Prepare window of `deck_id`, or focuses it if already open. `on_closed` runs once
/// when the window closes or is destroyed (so the web host drops any Interact switch it owned).
pub fn open(
    app: &AppHandle,
    deck_id: &str,
    data_root: &Path,
    quiet: bool,
    on_closed: impl FnOnce() + Send + 'static,
) -> Result<(), String> {
    let label = label_for(deck_id).ok_or_else(|| "Invalid deck ID.".to_string())?;
    if let Some(existing) = app.get_webview_window(&label) {
        if existing.is_minimized().unwrap_or(false) {
            let _ = existing.unminimize();
        }
        let _ = existing.show();
        if !quiet {
            let _ = existing.set_focus();
        }
        return Ok(());
    }

    let areas = work_areas(app);
    let base = load_bounds(data_root, &areas)
        .unwrap_or_else(|| prepare_bounds(operator_work_area(app, &areas, quiet)));
    let placed = if quiet {
        let displays = HdmiManager::real_display_rects(app);
        crate::hdmi::quiet_rect(base, &displays)
    } else {
        base
    };

    let name = label.clone();
    let page = format!("index.html#/prepare?deck={deck_id}");
    let (at, wh) = (
        (placed.x as f64, placed.y as f64),
        (placed.width as f64, placed.height as f64),
    );
    let win = crate::probe_window(app, page, move |app, url| {
        let mut builder = crate::window_setup::set_up(WebviewWindowBuilder::new(&app, &name, url))
            .title("Prepare web page")
            .min_inner_size(PREPARE_MIN_W as f64, PREPARE_MIN_H as f64)
            .inner_size(wh.0, wh.1)
            .resizable(true)
            .focused(!quiet)
            .focusable(!quiet)
            .skip_taskbar(quiet)
            .visible(!quiet)
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .on_navigation(|url| url.scheme() == "about" || is_app_origin(url.as_str()));
        if !quiet {
            builder = builder.position(at.0, at.1);
        }
        builder.build()
    })
    .map_err(|e| e.to_string())?;
    #[cfg(windows)]
    crate::renderer_watch::watch(&win, || {});
    if quiet {
        let at = tauri::LogicalPosition::new(placed.x as f64, placed.y as f64);
        crate::park::show_off_screen(&win, at)?;
    }

    #[cfg(windows)]
    if quiet && let Ok(h) = win.hwnd() {
        crate::capture::win::make_non_activating(h.0 as isize);
    }

    let cb = Arc::new(Mutex::new(Some(
        Box::new(on_closed) as Box<dyn FnOnce() + Send>
    )));
    let root = data_root.to_path_buf();
    let win_for_events = win.clone();
    win.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { .. } => {
            if !quiet {
                save_bounds(&win_for_events, &root);
            }
            if let Ok(mut slot) = cb.lock()
                && let Some(f) = slot.take()
            {
                f();
            }
        }
        WindowEvent::Destroyed => {
            if let Ok(mut slot) = cb.lock()
                && let Some(f) = slot.take()
            {
                f();
            }
        }
        WindowEvent::Resized(_) | WindowEvent::Moved(_) if !quiet => {
            save_bounds(&win_for_events, &root);
        }
        _ => {}
    });

    Ok(())
}

/// Closes every Prepare window (when the operator window goes away).
pub fn close_all(app: &AppHandle) {
    for (label, win) in app.webview_windows() {
        if deck_of_label(&label).is_some() {
            let _ = win.destroy();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: i64, y: i64, width: i64, height: i64) -> Rect {
        Rect {
            x,
            y,
            width,
            height,
        }
    }

    #[test]
    fn prepare_bounds_uses_92_percent_capped_and_centred() {
        assert_eq!(
            prepare_bounds(rect(0, 0, 1920, 1040)),
            rect(160, 42, 1600, 957)
        );
        let small = prepare_bounds(rect(0, 0, 1366, 728));
        assert_eq!((small.width, small.height), (1257, 670));
        assert_eq!(
            prepare_bounds(rect(1920, 0, 3840, 2100)),
            rect(1920 + 1120, 550, 1600, 1000)
        );
    }

    #[test]
    fn clamp_saved_bounds_matches_electron_rules() {
        let a = rect(0, 0, 1920, 1040);
        let b = rect(1920, 0, 1920, 1040);
        let ok = json!({ "x": 100, "y": 50, "width": 1200, "height": 800 });

        assert_eq!(
            clamp_saved_bounds(&ok, &[a, b]),
            Some(rect(100, 50, 1200, 800))
        );

        for bad in [
            json!(null),
            json!("x"),
            json!(42),
            json!({}),
            json!({ "x": "100", "y": 50, "width": 1200, "height": 800 }),
            json!({ "x": 100, "y": 50, "width": 100, "height": 800 }),
            json!({ "x": 100, "y": 50, "width": 1200, "height": 300 }),
            json!({ "x": 100, "y": 50, "width": 1_000_000_000, "height": 800 }),
        ] {
            assert_eq!(clamp_saved_bounds(&bad, &[a]), None);
        }

        // Saved display is gone.
        assert_eq!(
            clamp_saved_bounds(
                &json!({ "x": 2000, "y": 50, "width": 1200, "height": 800 }),
                &[a]
            ),
            None
        );
        assert_eq!(
            clamp_saved_bounds(
                &json!({ "x": -3000, "y": 50, "width": 1200, "height": 800 }),
                &[a]
            ),
            None
        );

        // Partly off-screen pulled back inside.
        assert_eq!(
            clamp_saved_bounds(
                &json!({ "x": 1000, "y": 700, "width": 1200, "height": 800 }),
                &[a]
            ),
            Some(rect(720, 240, 1200, 800))
        );

        // Shrinks a window larger than the display.
        let small = rect(0, 0, 1366, 728);
        assert_eq!(
            clamp_saved_bounds(
                &json!({ "x": 0, "y": 0, "width": 1600, "height": 1000 }),
                &[small]
            ),
            Some(rect(0, 0, 1366, 728))
        );

        // Snaps to the display it mostly sits on.
        assert_eq!(
            clamp_saved_bounds(
                &json!({ "x": 1800, "y": 0, "width": 1200, "height": 800 }),
                &[a, b]
            )
            .map(|r| r.x),
            Some(1920)
        );
    }

    #[test]
    fn label_and_origin_guards() {
        assert_eq!(label_for("abc-123").as_deref(), Some("prepare-abc-123"));
        assert_eq!(deck_of_label("prepare-abc-123"), Some("abc-123"));
        assert_eq!(deck_of_label("main"), None);
        assert_eq!(label_for(""), None);
        assert_eq!(label_for("../evil"), None);
        assert!(is_app_origin(
            "http://tauri.localhost/index.html#/prepare?deck=a"
        ));
        assert!(is_app_origin("tauri://localhost/index.html"));
        assert!(is_app_origin("http://localhost:1420/index.html"));
        assert!(!is_app_origin("https://example.com/"));
        assert!(!is_app_origin("http://tauri.localhost.evil.com/index.html"));
    }
}
