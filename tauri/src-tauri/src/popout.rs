//! Pop-out windows: a dockview panel dragged out of the operator window opens
//! `window.open('/popout.html', ...)`. Only that one URL is allowed (rule from
//! `src/main/popout-policy.ts`, ported in `popout-rs`); everything else is denied.
//! The pop-out page is a blank shell: dockview writes the operator's React tree into its
//! document, so the window has no IPC capability (see `capabilities/default.json`).

use crate::hdmi::{HdmiManager, Rect};
use crate::slideshow::sound::PcmFanout;
use serde_json::{Value, json};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::Duration;
use tauri::webview::{Color, NewWindowFeatures, NewWindowResponse};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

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

static NEXT_ID: AtomicU32 = AtomicU32::new(1);

/// True when `url` is served by this app.
pub fn is_app_origin(url: &url::Url) -> bool {
    let origin = format!(
        "{}://{}{}",
        url.scheme(),
        url.host_str().unwrap_or(""),
        url.port().map_or(String::new(), |p| format!(":{p}"))
    );
    ORIGINS.contains(&origin.as_str())
}

/// True when `url` is the pop-out page of this app.
pub fn is_popout(url: &str) -> bool {
    ORIGINS.iter().any(|o| {
        popout_rs::port::is_popout_url(url.to_string(), Some((*o).to_string())).unwrap_or(false)
    })
}

/// Top left corner of a `w` by `h` window in the middle of `area`, never above or left of it.
fn centred(area: (f64, f64, f64, f64), w: f64, h: f64) -> (f64, f64) {
    let (x, y, width, height) = area;
    (
        x + ((width - w) / 2.0).round().max(0.0),
        y + ((height - h) / 2.0).round().max(0.0),
    )
}

/// Outer box of a new pop-out, clamped into the displays like `clampToDisplays` in Electron.
fn placed(app: &AppHandle, features: &NewWindowFeatures, quiet: bool) -> (f64, f64, f64, f64) {
    let size = features.size();
    let w = size.map_or(DEFAULT_W, |s| s.width).max(MIN_W);
    let h = size.map_or(DEFAULT_H, |s| s.height).max(MIN_H);
    let displays = HdmiManager::real_display_rects(app);
    let want = features.position().map(|p| (p.x, p.y));
    // Electron centres a pop-out with no saved position.
    let (mut x, mut y) = want
        .or_else(|| crate::screen::work_area("main").map(|area| centred(area, w, h)))
        .unwrap_or((120.0, 120.0));
    if let Some(primary) = displays.first() {
        let areas: Vec<Value> = displays.iter().map(|d| d.to_value()).collect();
        let boxed = json!({ "x": x, "y": y, "width": w, "height": h });
        if let Ok(c) =
            popout_rs::port::clamp_to_displays(boxed, Value::Array(areas), primary.to_value())
        {
            x = c["x"].as_f64().unwrap_or(x);
            y = c["y"].as_f64().unwrap_or(y);
        }
    }
    if quiet {
        let q = crate::hdmi::quiet_rect(
            Rect {
                x: x as i64,
                y: y as i64,
                width: w as i64,
                height: h as i64,
            },
            &displays,
        );
        return (q.x as f64, q.y as f64, w, h);
    }
    (x, y, w, h)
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
        let (x, y, w, h) = placed(&app, &features, quiet);
        // The operator page names the window (`?id=`) so it can close it again, see `popout_closed`.
        let id = url
            .query_pairs()
            .find(|(k, _)| k == "id")
            .map(|(_, v)| v.into_owned())
            .filter(|v| is_id(v) && app.get_webview_window(&format!("popout-{v}")).is_none())
            .unwrap_or_else(|| format!("n{}", NEXT_ID.fetch_add(1, Ordering::SeqCst)));
        let label = format!("popout-{id}");
        let mut builder = crate::window_setup::set_up(WebviewWindowBuilder::new(
            &app,
            &label,
            WebviewUrl::External("about:blank".parse().expect("about:blank")),
        ))
        .window_features(features)
        .title("Bridgecast")
        .min_inner_size(MIN_W, MIN_H)
        .inner_size(w, h)
        .focused(!quiet)
        .skip_taskbar(quiet);
        // Always set: it replaces the position of the `window.open` features, which `tao` cannot
        // take. A quiet run shows the window only once it is off every display (`park`).
        builder = builder.position(x, y);
        if quiet {
            builder = builder.focusable(false).visible(false);
        }
        match crate::window_setup::building(|| builder.build()) {
            Ok(window) => {
                if quiet
                    && crate::park::show_off_screen(&window, tauri::LogicalPosition::new(x, y))
                        .is_err()
                {
                    return NewWindowResponse::Deny;
                }
                close_through_page(&window);
                crate::zoom::apply(&window);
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
            if asked.swap(true, Ordering::SeqCst) {
                return;
            }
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
    use super::is_popout;

    #[test]
    fn only_the_popout_page_is_allowed() {
        assert!(is_popout("http://tauri.localhost/popout.html"));
        assert!(is_popout("http://localhost:1420/popout.html"));
        assert!(!is_popout("http://tauri.localhost/index.html"));
        assert!(!is_popout("https://example.com/popout.html"));
        assert!(!is_popout("http://tauri.localhost.evil.com/popout.html"));
        assert!(!is_popout("about:blank"));
    }
}
