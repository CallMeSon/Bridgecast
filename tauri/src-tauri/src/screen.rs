//! Monitor and window rectangles read straight from Windows.
//!
//! Tauri answers these questions on the main thread. A thread that holds the state lock must not
//! ask it: a command on the main thread that waits for the same lock never lets it answer, and both
//! stop for good.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

#[derive(Clone, Debug, PartialEq)]
pub struct Monitor {
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: f64,
    pub primary: bool,
}

/// One app window: its handle, outer position and sizes in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WindowRect {
    pub hwnd: isize,
    pub x: i32,
    pub y: i32,
    pub outer: (u32, u32),
    pub inner: (u32, u32),
    pub scale: f64,
}

static HANDLES: LazyLock<Mutex<HashMap<String, isize>>> = LazyLock::new(Mutex::default);

/// Keeps the handle of a new window: asking Tauri for it later would wait for the main thread.
pub fn remember(label: &str, hwnd: isize) {
    if let Ok(mut h) = HANDLES.lock() {
        h.insert(label.to_string(), hwnd);
    }
}

/// The rectangle of a remembered window, or `None` once it is gone.
pub fn window(label: &str) -> Option<WindowRect> {
    let hwnd = *HANDLES.lock().ok()?.get(label)?;
    win::rect(hwnd)
}

/// Every monitor, in the order Windows lists them (the order Tauri uses).
pub fn monitors() -> Vec<Monitor> {
    win::monitors()
}

#[cfg(windows)]
mod win {
    use super::{Monitor, WindowRect};
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO, MONITORINFOEXW,
    };
    use windows::Win32::UI::HiDpi::{GetDpiForMonitor, GetDpiForWindow, MDT_EFFECTIVE_DPI};
    use windows::Win32::UI::WindowsAndMessaging::{GetClientRect, GetWindowRect};
    use windows::core::BOOL;

    const PRIMARY: u32 = 1;

    unsafe extern "system" fn collect(
        monitor: HMONITOR,
        _: HDC,
        _: *mut RECT,
        out: LPARAM,
    ) -> BOOL {
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
        // SAFETY: `info` is a MONITORINFOEXW with its size set, and `out` is the Vec of `monitors`.
        unsafe {
            if !GetMonitorInfoW(monitor, (&raw mut info).cast::<MONITORINFO>()).as_bool() {
                return true.into();
            }
            let (mut dpi, mut dpi_y) = (96, 96);
            let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi, &mut dpi_y);
            let r = info.monitorInfo.rcMonitor;
            let end = info.szDevice.iter().position(|&c| c == 0);
            (*(out.0 as *mut Vec<Monitor>)).push(Monitor {
                name: String::from_utf16_lossy(&info.szDevice[..end.unwrap_or(0)]),
                x: r.left,
                y: r.top,
                width: (r.right - r.left).max(0) as u32,
                height: (r.bottom - r.top).max(0) as u32,
                scale: f64::from(dpi) / 96.0,
                primary: info.monitorInfo.dwFlags & PRIMARY != 0,
            });
        }
        true.into()
    }

    pub fn monitors() -> Vec<Monitor> {
        let mut out: Vec<Monitor> = Vec::new();
        // SAFETY: the callback runs before the call returns, while `out` is alive.
        let _ = unsafe {
            EnumDisplayMonitors(None, None, Some(collect), LPARAM(&raw mut out as isize))
        };
        out
    }

    pub fn rect(hwnd: isize) -> Option<WindowRect> {
        let handle = HWND(hwnd as *mut _);
        let (mut outer, mut inner) = (RECT::default(), RECT::default());
        // SAFETY: a stale handle only makes these calls fail.
        unsafe {
            GetWindowRect(handle, &mut outer).ok()?;
            GetClientRect(handle, &mut inner).ok()?;
        }
        let dpi = unsafe { GetDpiForWindow(handle) };
        let size = |r: RECT| {
            (
                (r.right - r.left).max(0) as u32,
                (r.bottom - r.top).max(0) as u32,
            )
        };
        Some(WindowRect {
            hwnd,
            x: outer.left,
            y: outer.top,
            outer: size(outer),
            inner: size(inner),
            scale: if dpi == 0 {
                1.0
            } else {
                f64::from(dpi) / 96.0
            },
        })
    }
}

#[cfg(not(windows))]
mod win {
    use super::{Monitor, WindowRect};

    pub fn monitors() -> Vec<Monitor> {
        Vec::new()
    }

    pub fn rect(_hwnd: isize) -> Option<WindowRect> {
        None
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn lists_this_machines_monitors_with_one_primary() {
        let all = monitors();
        assert_eq!(all.iter().filter(|m| m.primary).count(), 1);
        assert!(
            all.iter()
                .all(|m| m.width > 0 && m.scale >= 1.0 && !m.name.is_empty())
        );
        assert_eq!(window("nobody"), None);
    }

    /// These files run under the state lock; a Tauri monitor or window question there deadlocks.
    #[test]
    fn code_under_the_state_lock_never_asks_tauri_about_screens_or_windows() {
        for (file, source) in [
            ("hdmi.rs", include_str!("hdmi.rs")),
            ("slideshow/stage.rs", include_str!("slideshow/stage.rs")),
        ] {
            for call in [
                ".primary_monitor()",
                ".available_monitors()",
                ".outer_position()",
                ".outer_size()",
                ".inner_size()",
                ".scale_factor()",
            ] {
                assert!(!source.contains(call), "{file} calls {call}");
            }
        }
    }
}
