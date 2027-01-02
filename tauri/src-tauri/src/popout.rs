//! Pop-out windows: a dockview panel dragged out of the operator window opens
//! `window.open('/popout.html', ...)`. Only that one URL is allowed (rule from
//! `src/main/popout-policy.ts`, ported in `popout-rs`); everything else is denied.
//! The pop-out page is a blank shell: dockview writes the operator's React tree into its
//! document, so the window has no IPC capability (see `capabilities/default.json`).

use crate::hdmi::{Rect, apply_bounds, quiet_rect, window_bounds};
use crate::screen::Monitor;
use crate::slideshow::sound::PcmFanout;
use serde_json::json;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::Duration;
use tauri::webview::{Color, NewWindowFeatures, NewWindowResponse};
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

const MIN_W: f64 = 240.0;
const MIN_H: f64 = 160.0;
const DEFAULT_W: f64 = 640.0;
const DEFAULT_H: f64 = 480.0;
/// The window colour before the operator's is known (`popoutWindowOptions` in Electron).
const FIRST_PAINT: Color = Color(0x0a, 0x0a, 0x0a, 0xff);

/// The colour each pop-out window was last given: Windows has no getter, the e2e control reads it.
#[cfg(feature = "e2e")]
pub static COLOURS: std::sync::Mutex<Vec<(String, Color)>> = std::sync::Mutex::new(Vec::new());

fn paint(window: &tauri::WebviewWindow, colour: Color) {
    #[cfg(feature = "e2e")]
    if let Ok(mut c) = COLOURS.lock() {
        c.retain(|(label, _)| label != window.label());
        c.push((window.label().to_string(), colour));
    }
    let _ = window.set_background_color(Some(colour));
}

/// An opaque CSS `rgb()` or `rgba()` colour as the webview returns it (a quoted JSON string).
fn css_colour(reported: &str) -> Option<Color> {
    let inner = reported.trim_matches('"').strip_prefix("rgb")?;
    let mut parts = inner
        .trim_start_matches('a')
        .strip_prefix('(')?
        .strip_suffix(')')?
        .split(',')
        .map(str::trim);
    let mut channel = || parts.next()?.parse::<u8>().ok();
    let (r, g, b) = (channel()?, channel()?, channel()?);
    let see_through = parts.next().is_some_and(|a| a.parse::<f64>() == Ok(0.0));
    (!see_through).then_some(Color(r, g, b, 0xff))
}

/// First paint in the operator's theme: only the operator window knows it.
fn follow_operator_colour(app: &AppHandle, window: &tauri::WebviewWindow) {
    paint(window, FIRST_PAINT);
    let Some(main) = app.get_webview_window("main") else {
        return;
    };
    let window = window.clone();
    let _ = main.eval_with_callback(
        "getComputedStyle(document.body).backgroundColor",
        move |reported| {
            if let Some(colour) = css_colour(&reported) {
                paint(&window, colour);
            }
        },
    );
}
/// Origins the operator page is served from: packaged WebView2, other platforms, `vite dev`.
const ORIGINS: [&str; 3] = [
    "http://tauri.localhost",
    "tauri://localhost",
    "http://localhost:1420",
];
/// `vite dev` counts only while developing and in the e2e build (`e2e/focus.mjs`).
const WITH_VITE: bool = tauri::is_dev() || cfg!(feature = "e2e");

fn origins(with_vite: bool) -> &'static [&'static str] {
    if with_vite { &ORIGINS } else { &ORIGINS[..2] }
}

static NEXT_ID: AtomicU32 = AtomicU32::new(1);

/// True when `url` is served by this app.
pub fn is_app_origin(url: &url::Url) -> bool {
    let origin = format!(
        "{}://{}{}",
        url.scheme(),
        url.host_str().unwrap_or(""),
        url.port().map_or(String::new(), |p| format!(":{p}"))
    );
    origins(WITH_VITE).contains(&origin.as_str())
}

/// True when `url` is the pop-out page of this app.
pub fn is_popout(url: &str) -> bool {
    origins(WITH_VITE).iter().any(|o| {
        popout_rs::port::is_popout_url(url.to_string(), Some((*o).to_string())).unwrap_or(false)
    })
}

/// Where a page sees each display (`window.screenX`, the unit of a saved pop-out): Chromium lays
/// them out from the main display, edge to edge, each divided by its own scale.
fn page_rects(monitors: &[Monitor]) -> Vec<Rect> {
    let px: Vec<Rect> = monitors.iter().map(Monitor::rect).collect();
    let by = |n: i64, m: &Monitor| (n as f64 / m.scale).round() as i64;
    let sized = |i: usize, x: i64, y: i64| Rect {
        x,
        y,
        width: by(px[i].width, &monitors[i]),
        height: by(px[i].height, &monitors[i]),
    };
    let mut out: Vec<Option<Rect>> = vec![None; px.len()];
    // The corner of the main display is 0,0 in both units.
    let mut todo: Vec<usize> = monitors.iter().position(|m| m.primary).into_iter().collect();
    if let Some(&main) = todo.first() {
        out[main] = Some(sized(main, 0, 0));
    }
    while let Some(p) = todo.pop() {
        let (a, Some(at)) = (px[p], out[p]) else { continue };
        for (i, &b) in px.iter().enumerate().filter(|(i, _)| *i != p) {
            // Along the shared edge the distance is divided by the scale of the display it lies on.
            let along = |d: i64| by(d, &monitors[if d < 0 { i } else { p }]);
            let me = sized(i, 0, 0);
            let beside = b.y < a.y + a.height && a.y < b.y + b.height;
            let stacked = b.x < a.x + a.width && a.x < b.x + b.width;
            let spot = if beside && b.x == a.x + a.width {
                (at.x + at.width, at.y + along(b.y - a.y))
            } else if beside && b.x + b.width == a.x {
                (at.x - me.width, at.y + along(b.y - a.y))
            } else if stacked && b.y == a.y + a.height {
                (at.x + along(b.x - a.x), at.y + at.height)
            } else if stacked && b.y + b.height == a.y {
                (at.x + along(b.x - a.x), at.y - me.height)
            } else {
                continue;
            };
            if out[i].is_none() {
                out[i] = Some(sized(i, spot.0, spot.1));
                todo.push(i);
            }
        }
    }
    // Displays that touch only at a corner.
    (0..px.len())
        .map(|i| out[i].unwrap_or_else(|| sized(i, by(px[i].x, &monitors[i]), by(px[i].y, &monitors[i]))))
        .collect()
}

/// The box of a new pop-out in physical pixels, from the page's `(width, height)` and place,
/// clamped into the displays like `clampToDisplays` in Electron. With no place it starts in the
/// corner of the console's display, to be centred there.
fn placed(
    monitors: &[Monitor],
    console: Option<Rect>,
    want: Option<(f64, f64)>,
    (w, h): (f64, f64),
) -> Rect {
    let main = monitors.iter().position(|m| m.primary).unwrap_or(0);
    let pages = page_rects(monitors);
    let clamped = want.and_then(|(x, y)| {
        let boxed = json!({ "x": x, "y": y, "width": w, "height": h });
        let areas = pages.iter().map(|d| d.to_value()).collect();
        let c = popout_rs::port::clamp_to_displays(boxed, areas, pages.get(main)?.to_value()).ok()?;
        let (x, y) = (c["x"].as_f64()?, c["y"].as_f64()?);
        let i = pages.iter().position(|p| p.holds((x as i64, y as i64)))?;
        Some((i, x - pages[i].x as f64, y - pages[i].y as f64))
    });
    let (i, x, y) = clamped.unwrap_or_else(|| {
        let on = |c: Rect| monitors.iter().position(|m| m.rect().holds(c.middle()));
        (console.and_then(on).unwrap_or(main), 0.0, 0.0)
    });
    let (left, top, scale) = monitors
        .get(i)
        .map_or((120, 120, 1.0), |m| (i64::from(m.x), i64::from(m.y), m.scale));
    let px = |n: f64| (n * scale).round() as i64;
    Rect {
        x: left + px(x),
        y: top + px(y),
        width: px(w),
        height: px(h),
    }
}

/// `on_new_window` handler for the operator window.
pub fn on_new_window(
    app: AppHandle,
    quiet: bool,
) -> impl Fn(tauri::Url, NewWindowFeatures) -> NewWindowResponse<tauri::Wry> + Send + 'static {
    move |url, features| {
        if !is_popout(url.as_str()) {
            return NewWindowResponse::Deny;
        }
        let monitors = crate::screen::monitors();
        let want = features.position().map(|p| (p.x, p.y));
        let size = features.size().map_or((DEFAULT_W, DEFAULT_H), |s| {
            (s.width.max(MIN_W), s.height.max(MIN_H))
        });
        let mut at = placed(&monitors, window_bounds("main"), want, size);
        if quiet {
            at = quiet_rect(at, &crate::park::monitor_rects());
        }
        // The operator page names the window (`?id=`) so it can close it again, see `popout_closed`.
        let id = url
            .query_pairs()
            .find(|(k, _)| k == "id")
            .map(|(_, v)| v.into_owned())
            .filter(|v| is_id(v) && app.get_webview_window(&format!("popout-{v}")).is_none())
            .unwrap_or_else(|| format!("n{}", NEXT_ID.fetch_add(1, Ordering::SeqCst)));
        let label = format!("popout-{id}");
        let builder = crate::window_setup::set_up(WebviewWindowBuilder::new(
            &app,
            &label,
            WebviewUrl::External("about:blank".parse().expect("about:blank")),
        ))
        .window_features(features)
        .title("Bridgecast")
        .min_inner_size(MIN_W, MIN_H)
        // Replaces the position of the `window.open` features, which `tao` cannot take. The window
        // is shown once it is in its place; a quiet run shows it off every display (`park`).
        .position(0.0, 0.0)
        .focused(!quiet)
        .focusable(!quiet)
        .skip_taskbar(quiet)
        .visible(false);
        match crate::window_setup::building(|| builder.build()) {
            Ok(window) => {
                apply_bounds(&window, at);
                if quiet {
                    let spot = PhysicalPosition::new(at.x as i32, at.y as i32);
                    if crate::park::show_off_screen(&window, spot).is_err() {
                        return NewWindowResponse::Deny;
                    }
                } else {
                    if want.is_none() {
                        // Electron centres it: the whole window, on the display it is on.
                        let _ = window.center();
                    }
                    let _ = window.show();
                }
                close_through_page(&window);
                #[cfg(windows)]
                crate::renderer_watch::watch(&window, || {});
                follow_operator_colour(&app, &window);
                #[cfg(windows)]
                if quiet && let Ok(h) = window.hwnd() {
                    crate::capture::win::make_non_activating(h.0 as isize);
                }
                NewWindowResponse::Create { window }
            }
            Err(_) => NewWindowResponse::Deny,
        }
    }
}

/// The OS closes the console or a pop-out (its X): WebView2 runs the page's unload handlers
/// reliably only when the page closes itself, so ask it to and destroy the window a moment later.
/// The handlers save a layout changed a moment ago, and tell dockview (which polls
/// `window.closed`) to dock a pop-out's panel back.
pub(crate) fn close_through_page(window: &tauri::WebviewWindow) {
    let asked = Arc::new(AtomicBool::new(false));
    let win = window.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            if asked.load(Ordering::SeqCst) {
                return;
            }
            // Before anything goes: on air the console stays as it is and asks.
            if win.label() == "main" && crate::close_guard::holds(&win) {
                api.prevent_close();
                return;
            }
            asked.store(true, Ordering::SeqCst);
            api.prevent_close();
            // Gone for the operator at once, as in Electron.
            let _ = win.hide();
            let win = win.clone();
            std::thread::spawn(move || {
                // A sound block on its way as the page unloads fails its fetch and the page logs
                // "data not found": stop this window's sound and let that block arrive first.
                if win
                    .try_state::<Arc<PcmFanout>>()
                    .is_some_and(|f| f.remove(win.label()))
                {
                    std::thread::sleep(Duration::from_millis(100));
                }
                let _ = win.eval("window.close()");
                crate::window_setup::destroy_later(win);
            });
        }
    });
}

fn is_id(v: &str) -> bool {
    !v.is_empty() && v.len() <= 24 && v.chars().all(|c| c.is_ascii_alphanumeric())
}

/// The opener closed a pop-out with `window.close()`: WebView2 closes the page but leaves the
/// native window, so the operator page (`tauri-api.ts`) asks for it to go.
pub fn closed(app: &AppHandle, id: &str) {
    if is_id(id)
        && let Some(win) = app.get_webview_window(&format!("popout-{id}"))
    {
        // Gone for the operator at once. This often arrives while the next pop-out is opening.
        let _ = win.hide();
        crate::window_setup::destroy_later(win);
    }
}

/// Closes every pop-out (when the operator window goes away).
pub fn close_all(app: &AppHandle) {
    for (label, win) in app.webview_windows() {
        if label.starts_with("popout-") {
            crate::window_setup::destroy_when_built(win);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(x: i32, y: i32, width: u32, height: u32, scale: f64) -> Monitor {
        Monitor {
            name: String::new(),
            label: String::new(),
            id: 0,
            x,
            y,
            width,
            height,
            scale,
            primary: (x, y) == (0, 0),
        }
    }

    fn rect(x: i64, y: i64, width: i64, height: i64) -> Rect {
        Rect { x, y, width, height }
    }

    /// The second display begins, for a page, where the main one ends.
    #[test]
    fn a_saved_pop_out_opens_on_the_display_the_page_saw_it_on() {
        let size = (640.0, 480.0);
        for (main, second, page_x, at) in [
            (monitor(0, 0, 1920, 1080, 1.0), monitor(1920, 0, 3840, 2160, 3.0), 2020.0, rect(2220, 150, 1920, 1440)),
            (monitor(0, 0, 1920, 1080, 1.25), monitor(1920, 0, 1920, 1080, 1.0), 1636.0, rect(2020, 50, 640, 480)),
            (monitor(0, 0, 3840, 2160, 2.0), monitor(3840, 0, 1920, 1080, 1.0), 2020.0, rect(3940, 50, 640, 480)),
            (monitor(0, 0, 1920, 1080, 1.5), monitor(-1920, 0, 1920, 1080, 1.0), -1820.0, rect(-1820, 50, 640, 480)),
        ] {
            let monitors = [main, second];
            assert_eq!(placed(&monitors, None, Some((page_x, 50.0)), size), at, "{monitors:?}");
            // A display that is gone, or a place off every display: inside the main one.
            for want in [(12000.0, 9000.0), (-9000.0, 50.0)] {
                let at = placed(&monitors, None, Some(want), size);
                let main = monitors[0].rect();
                assert!(
                    main.holds((at.x, at.y))
                        && main.holds((at.x + at.width - 1, at.y + at.height - 1)),
                    "{at:?} {monitors:?}"
                );
            }
        }
    }

    #[test]
    fn a_pop_out_without_a_place_starts_on_the_console_s_display() {
        let monitors = [monitor(0, 0, 1920, 1080, 1.0), monitor(1920, 0, 3840, 2160, 3.0)];
        let console = Some(rect(2000, 100, 1500, 1200));
        assert_eq!(
            placed(&monitors, console, None, (640.0, 480.0)),
            rect(1920, 0, 1920, 1440)
        );
    }

    #[test]
    fn only_the_popout_page_is_allowed() {
        assert!(is_popout("http://tauri.localhost/popout.html"));
        assert!(is_popout("http://localhost:1420/popout.html"));
        assert!(!is_popout("http://tauri.localhost/index.html"));
        assert!(!is_popout("https://example.com/popout.html"));
        assert!(!is_popout("http://tauri.localhost.evil.com/popout.html"));
        assert!(!is_popout("about:blank"));
    }

    #[test]
    fn only_the_app_s_own_pages_are_the_app() {
        let app = |url: &str| is_app_origin(&url.parse().expect(url));
        assert!(app("http://tauri.localhost/index.html#/prepare?deck=a"));
        assert!(app("tauri://localhost/index.html"));
        assert!(app("http://localhost:1420/index.html"));
        assert!(!app("https://example.com/"));
        assert!(!app("http://tauri.localhost.evil.com/index.html"));
        assert_eq!(
            origins(false),
            ["http://tauri.localhost", "tauri://localhost"],
            "a release build is not served from vite"
        );
    }
}
