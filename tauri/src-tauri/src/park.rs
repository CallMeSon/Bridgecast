//! Windows that must never appear on a display: every window of a quiet test run, and the output
//! windows that wait off-screen before they are placed.
//!
//! `tao` silently drops a builder position that no monitor contains and opens the window at
//! `CW_USEDEFAULT`, on the primary display. So such a window is built hidden, moved afterwards,
//! checked by its real rectangle and only then shown, without taking focus.

use crate::hdmi::Rect;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Manager, Position, WebviewWindow};

static QUIET: AtomicBool = AtomicBool::new(false);

/// Set once at startup from `BRIDGECAST_TAURI_QUIET`.
pub fn set_quiet(on: bool) {
    QUIET.store(on, Ordering::SeqCst);
}

pub fn quiet() -> bool {
    QUIET.load(Ordering::SeqCst)
}

/// True when `r` shares at least one pixel with a display.
pub fn overlaps(r: Rect, displays: &[Rect]) -> bool {
    displays.iter().any(|d| {
        r.x < d.x + d.width && d.x < r.x + r.width && r.y < d.y + d.height && d.y < r.y + r.height
    })
}

/// The real monitors in physical pixels, the unit of the window rectangles below.
pub fn monitor_rects(win: &WebviewWindow) -> Vec<Rect> {
    win.app_handle()
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| Rect {
            x: i64::from(m.position().x),
            y: i64::from(m.position().y),
            width: i64::from(m.size().width),
            height: i64::from(m.size().height),
        })
        .collect()
}

/// Fails unless the real window rectangle (`GetWindowRect`) is off every display. Anything that
/// cannot be read counts as on a display.
fn verify(win: &WebviewWindow) -> Result<(), String> {
    let pos = win.outer_position().map_err(|e| e.to_string())?;
    let size = win.outer_size().map_err(|e| e.to_string())?;
    let rect = Rect {
        x: i64::from(pos.x),
        y: i64::from(pos.y),
        width: i64::from(size.width),
        height: i64::from(size.height),
    };
    let displays = monitor_rects(win);
    if displays.is_empty() || overlaps(rect, &displays) {
        return Err(format!(
            "window '{}' is on a display: {rect:?}, displays {displays:?}",
            win.label()
        ));
    }
    Ok(())
}

/// A window that failed the check is destroyed; a quiet run then quits with an error.
fn refuse(win: &WebviewWindow, why: &str) {
    eprintln!("[park] refused: {why}");
    let _ = win.destroy();
    if quiet() {
        win.app_handle().exit(2);
    }
}

/// `win` was built with `visible(false)` and `focused(false)`: moves it to `at`, proves it is off
/// every display, and shows it without activating it.
pub fn show_off_screen(win: &WebviewWindow, at: impl Into<Position>) -> Result<(), String> {
    let shown = win
        .set_position(at.into())
        .map_err(|e| e.to_string())
        .and_then(|()| verify(win))
        .and_then(|()| show_without_focus(win))
        .and_then(|()| verify(win));
    if let Err(why) = &shown {
        refuse(win, why);
    }
    shown
}

/// In a quiet run, destroys a window that a later move put on a display and quits.
pub fn enforce_quiet(win: &WebviewWindow) -> bool {
    if !quiet() {
        return true;
    }
    match verify(win) {
        Ok(()) => true,
        Err(why) => {
            refuse(win, &why);
            false
        }
    }
}

/// `tao` shows a window that was built hidden with `SW_SHOW`, which activates it. A thread-local
/// CBT hook refuses the activation and focus change for the length of the call.
#[cfg(windows)]
fn show_without_focus(win: &WebviewWindow) -> Result<(), String> {
    use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, HCBT_ACTIVATE, HCBT_SETFOCUS, SetWindowsHookExW, UnhookWindowsHookEx,
        WH_CBT,
    };

    unsafe extern "system" fn deny(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
        if code == HCBT_ACTIVATE as i32 || code == HCBT_SETFOCUS as i32 {
            return LRESULT(1);
        }
        // SAFETY: passes the hook arguments on unchanged.
        unsafe { CallNextHookEx(None, code, w, l) }
    }

    let (tx, rx) = std::sync::mpsc::channel();
    let target = win.clone();
    win.run_on_main_thread(move || {
        // SAFETY: a hook on the current thread only, removed before this closure returns.
        let result = unsafe {
            SetWindowsHookExW(WH_CBT, Some(deny), None, GetCurrentThreadId())
                .map_err(|e| e.to_string())
                .and_then(|hook| {
                    let shown = target.show().map_err(|e| e.to_string());
                    let _ = UnhookWindowsHookEx(hook);
                    shown
                })
        };
        let _ = tx.send(result);
    })
    .map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())?
}

#[cfg(not(windows))]
fn show_without_focus(win: &WebviewWindow) -> Result<(), String> {
    win.show().map_err(|e| e.to_string())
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
    fn a_window_that_shares_one_pixel_with_a_display_overlaps_it() {
        let one = [rect(0, 0, 1920, 1080)];
        // The spot the operator window of a quiet run showed up on.
        assert!(overlaps(rect(130, 130, 1296, 839), &one));
        assert!(overlaps(rect(-99, 0, 100, 100), &one));
        assert!(!overlaps(rect(-100, 0, 100, 100), &one));
        assert!(!overlaps(rect(1920, 0, 100, 100), &one));
        assert!(!overlaps(rect(-32000, -32000, 1920, 1080), &one));
        let two = [rect(0, 0, 1920, 1080), rect(-1920, 0, 1920, 1080)];
        assert!(overlaps(rect(-100, 0, 100, 100), &two));
    }

    /// `tao` ignores an off-screen builder position, so no window builder may be shown at one.
    #[test]
    fn every_parked_window_is_built_hidden() {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/src/");
        for file in [
            "lib.rs",
            "hdmi.rs",
            "net/window.rs",
            "popout.rs",
            "web/prepare.rs",
        ] {
            let src = std::fs::read_to_string(format!("{dir}{file}")).expect("read source");
            assert!(
                !src.contains(".visible(true)"),
                "{file}: build hidden and use park::show_off_screen"
            );
            assert!(src.contains("park::show_off_screen"), "{file}");
        }
    }
}
