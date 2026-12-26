//! Monitor and window rectangles read straight from Windows.
//!
//! Tauri answers these questions on the main thread. A thread that holds the state lock must not
//! ask it: a command on the main thread that waits for the same lock never lets it answer, and both
//! stop for good.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

#[derive(Clone, Debug, PartialEq)]
pub struct Monitor {
    /// The GDI name (`\\.\DISPLAY1`): a place in Windows' list, not a monitor.
    pub name: String,
    /// The monitor's own name, empty when it gives none.
    pub label: String,
    /// From the monitor's device path, so it stays with that monitor on that port whatever order
    /// Windows lists the displays in. Above 2^32, well below JavaScript's safe integer limit.
    pub id: i64,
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

/// The work area (without the taskbar) of the display a remembered window is on, in DIP.
pub fn work_area(label: &str) -> Option<(f64, f64, f64, f64)> {
    let hwnd = *HANDLES.lock().ok()?.get(label)?;
    win::work_area(hwnd)
}

/// Every monitor, in the order Windows lists them (the order Tauri uses).
pub fn monitors() -> Vec<Monitor> {
    win::monitors()
}

/// FNV-1a: the same number in every build and run, as a saved setting needs.
fn monitor_id(path: &str) -> i64 {
    let hash = path.to_lowercase().bytes().fold(0x811c_9dc5_u32, |h, b| {
        (h ^ u32::from(b)).wrapping_mul(0x0100_0193)
    });
    (1 << 32) | i64::from(hash)
}

#[cfg(windows)]
mod win {
    use super::{Monitor, WindowRect, monitor_id};
    use std::collections::HashMap;
    use std::sync::{LazyLock, Mutex, PoisonError};
    use windows::Win32::Devices::Display::{
        DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME,
        DISPLAYCONFIG_DEVICE_INFO_HEADER, DISPLAYCONFIG_MODE_INFO, DISPLAYCONFIG_PATH_INFO,
        DISPLAYCONFIG_SOURCE_DEVICE_NAME, DISPLAYCONFIG_TARGET_DEVICE_NAME,
        DisplayConfigGetDeviceInfo, GetDisplayConfigBufferSizes, QDC_ONLY_ACTIVE_PATHS,
        QueryDisplayConfig,
    };
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITOR_DEFAULTTONEAREST, MONITORINFO,
        MONITORINFOEXW, MonitorFromWindow,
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
            let name = String::from_utf16_lossy(&info.szDevice[..end.unwrap_or(0)]);
            (*(out.0 as *mut Vec<Monitor>)).push(Monitor {
                label: String::new(),
                id: monitor_id(&name),
                name,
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
        let targets = targets_or_last(
            query_targets,
            &mut LAST_TARGETS.lock().unwrap_or_else(PoisonError::into_inner),
        );
        for m in &mut out {
            if let Some((path, label)) = targets.get(&m.name) {
                m.id = monitor_id(path);
                m.label.clone_from(label);
            }
        }
        out
    }

    fn text(wide: &[u16]) -> String {
        let end = wide.iter().position(|&c| c == 0).unwrap_or(wide.len());
        String::from_utf16_lossy(&wide[..end])
    }

    pub type Targets = HashMap<String, (String, String)>;

    static LAST_TARGETS: LazyLock<Mutex<Targets>> = LazyLock::new(Mutex::default);

    /// Windows' query fails while the layout changes (the path count can change between its two
    /// calls). A failure must not rename every monitor: a chosen output would be hidden.
    /// shortcut: a GDI name that moves to another monitor while the query keeps failing gets the
    /// old id; keep the whole last list if that shows up.
    pub fn targets_or_last(
        mut query: impl FnMut() -> Option<Targets>,
        last: &mut Targets,
    ) -> Targets {
        if let Some(now) = (0..3).find_map(|_| query()) {
            *last = now;
        }
        last.clone()
    }

    /// Each active display's GDI name, with the device path and the own name of its monitor.
    fn query_targets() -> Option<Targets> {
        let mut out = HashMap::new();
        let (mut path_count, mut mode_count) = (0, 0);
        // SAFETY: the buffers have the sizes the first call asks for, and each request carries its
        // own size and type.
        unsafe {
            if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut path_count, &mut mode_count)
                .0
                != 0
            {
                return None;
            }
            let mut paths = vec![DISPLAYCONFIG_PATH_INFO::default(); path_count as usize];
            let mut modes = vec![DISPLAYCONFIG_MODE_INFO::default(); mode_count as usize];
            if QueryDisplayConfig(
                QDC_ONLY_ACTIVE_PATHS,
                &mut path_count,
                paths.as_mut_ptr(),
                &mut mode_count,
                modes.as_mut_ptr(),
                None,
            )
            .0 != 0
            {
                return None;
            }
            for path in paths.iter().take(path_count as usize) {
                let mut source = DISPLAYCONFIG_SOURCE_DEVICE_NAME {
                    header: DISPLAYCONFIG_DEVICE_INFO_HEADER {
                        r#type: DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME,
                        size: size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32,
                        adapterId: path.sourceInfo.adapterId,
                        id: path.sourceInfo.id,
                    },
                    ..Default::default()
                };
                let mut target = DISPLAYCONFIG_TARGET_DEVICE_NAME {
                    header: DISPLAYCONFIG_DEVICE_INFO_HEADER {
                        r#type: DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME,
                        size: size_of::<DISPLAYCONFIG_TARGET_DEVICE_NAME>() as u32,
                        adapterId: path.targetInfo.adapterId,
                        id: path.targetInfo.id,
                    },
                    ..Default::default()
                };
                if DisplayConfigGetDeviceInfo(&mut source.header) == 0
                    && DisplayConfigGetDeviceInfo(&mut target.header) == 0
                {
                    out.entry(text(&source.viewGdiDeviceName)).or_insert((
                        text(&target.monitorDevicePath),
                        text(&target.monitorFriendlyDeviceName),
                    ));
                }
            }
        }
        Some(out)
    }

    pub fn work_area(hwnd: isize) -> Option<(f64, f64, f64, f64)> {
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        let (mut dpi, mut dpi_y) = (96, 96);
        // SAFETY: a stale handle gives the nearest display, and `info` has its size set.
        unsafe {
            let monitor = MonitorFromWindow(HWND(hwnd as *mut _), MONITOR_DEFAULTTONEAREST);
            GetMonitorInfoW(monitor, &mut info).ok().ok()?;
            let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi, &mut dpi_y);
        }
        let scale = f64::from(dpi) / 96.0;
        let r = info.rcWork;
        Some((
            (f64::from(r.left) / scale).round(),
            (f64::from(r.top) / scale).round(),
            (f64::from(r.right - r.left) / scale).round(),
            (f64::from(r.bottom - r.top) / scale).round(),
        ))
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

    pub fn work_area(_hwnd: isize) -> Option<(f64, f64, f64, f64)> {
        None
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn a_monitor_id_stays_with_its_device_path() {
        let path = r"\\?\DISPLAY#GSM5B08#5&1a2b&0&UID4353#{e6f07b5f}";
        assert_eq!(monitor_id(path), monitor_id(&path.to_uppercase()));
        assert_ne!(monitor_id(path), monitor_id(&path.replace("UID4353", "UID4354")));
        assert!(monitor_id(path) > i64::from(u32::MAX) && monitor_id(path) < 1 << 53);
        // read from Windows, not from the list's order: the path, not the GDI name
        let start = std::time::Instant::now();
        let all = monitors();
        println!("monitors(): {:?}", start.elapsed());
        assert!(all.iter().all(|m| m.id != monitor_id(&m.name)));
    }

    #[cfg(windows)]
    #[test]
    fn a_failed_display_query_keeps_the_monitors_names() {
        let tv = HashMap::from([(
            r"\\.\DISPLAY2".to_string(),
            ("path".to_string(), "TV".to_string()),
        )]);
        // the path count changed between Windows' two calls: the next try answers
        let mut tries = 0;
        let changing = || {
            tries += 1;
            (tries > 1).then(|| tv.clone())
        };
        let mut last = HashMap::new();
        assert_eq!(win::targets_or_last(changing, &mut last), tv);
        // it keeps failing: the chosen monitor keeps its id and label, so the output stays
        assert_eq!(win::targets_or_last(|| None, &mut last), tv);
    }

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

    /// Split so that the `window_setup` source check does not read this file as a window builder.
    const BUILDS: &str = concat!("WebviewWindow", "Builder::new(");

    /// Calls that wait for the main thread. A helper two calls away from a locked section
    /// deadlocks just as well, so the whole crate is searched and every use is listed below.
    const WAITS_FOR_MAIN: &[&str] = &[
        ".available_monitors(",
        ".primary_monitor(",
        ".current_monitor(",
        ".monitor_from_point(",
        ".cursor_position(",
        ".outer_position(",
        ".inner_position(",
        ".outer_size(",
        ".inner_size()",
        ".scale_factor()",
        ".is_visible()",
        ".is_focused()",
        ".is_minimized()",
        ".is_maximized()",
        ".is_fullscreen()",
        ".hwnd()",
        ".url()",
        ".title()",
        ".sync_wait()",
        ".global_shortcut()",
        "run_on_main_thread(",
        BUILDS,
    ];

    /// `(file, call, count)`. Add to a count only after checking that no caller holds the state
    /// lock. Anything about monitors belongs in this module instead.
    const ALLOWED: &[(&str, &str, usize)] = &[
        // The e2e control server: its own thread, and it asks with the lock free.
        ("control.rs", ".outer_position(", 1),
        ("control.rs", ".inner_size()", 2),
        ("control.rs", ".scale_factor()", 2),
        ("control.rs", ".is_visible()", 1),
        ("control.rs", ".is_minimized()", 1),
        ("control.rs", ".is_focused()", 1),
        ("control.rs", ".url()", 1),
        ("control.rs", ".title()", 1),
        ("control.rs", ".sync_wait()", 2),
        // The clicker's own thread; it holds no lock while it registers.
        ("clicker/output.rs", ".global_shortcut()", 2),
        // Window creation and its handle, always after the lock is dropped.
        ("hdmi.rs", BUILDS, 1),
        ("hdmi.rs", ".hwnd()", 1),
        ("lib.rs", BUILDS, 2),
        ("lib.rs", ".hwnd()", 3),
        // Async commands only.
        ("lib.rs", ".sync_wait()", 3),
        ("net/window.rs", BUILDS, 1),
        ("net/window.rs", ".hwnd()", 1),
        ("popout.rs", BUILDS, 1),
        ("popout.rs", ".hwnd()", 1),
        ("web/prepare.rs", BUILDS, 1),
        ("web/prepare.rs", ".hwnd()", 1),
        // The Prepare window: an async command or its own window events. Work areas have no
        // Win32 counterpart in this module.
        ("web/prepare.rs", ".available_monitors(", 1),
        ("web/prepare.rs", ".scale_factor()", 1),
        ("web/prepare.rs", ".is_minimized()", 2),
        ("web/prepare.rs", ".is_fullscreen()", 1),
        // Setup, on the main thread.
        ("operator.rs", ".scale_factor()", 1),
        ("operator.rs", ".outer_size(", 1),
        ("operator.rs", ".inner_size()", 1),
        // Parking a new window: setup or a thread that holds no lock.
        ("park.rs", ".outer_position(", 1),
        ("park.rs", ".outer_size(", 1),
        ("park.rs", "run_on_main_thread(", 1),
        // A late destroy, from its own thread with no lock; nothing waits for an answer.
        ("window_setup.rs", "run_on_main_thread(", 1),
        // The crash cover, from a thread that holds no lock, with a time limit on the answer.
        ("crash/cover.rs", "run_on_main_thread(", 1),
    ];

    #[test]
    fn nothing_new_waits_for_the_main_thread() {
        fn walk(root: &std::path::Path, dir: &std::path::Path, found: &mut Vec<String>) {
            for entry in std::fs::read_dir(dir).expect("read src") {
                let path = entry.expect("entry").path();
                if path.is_dir() {
                    walk(root, &path, found);
                    continue;
                }
                let file = path.strip_prefix(root).expect("under src");
                let file = file.to_string_lossy().replace('\\', "/");
                if file == "screen.rs" {
                    continue;
                }
                let source = std::fs::read_to_string(&path)
                    .expect("read source")
                    .replace("\r\n", "\n");
                // Tests are at the end of a file and drive no window.
                let source = source.split("#[cfg(test)]\nmod ").next().unwrap_or("");
                for call in WAITS_FOR_MAIN {
                    let count = source.matches(call).count();
                    let allowed = ALLOWED
                        .iter()
                        .find(|a| a.0 == file && a.1 == *call)
                        .map_or(0, |a| a.2);
                    if count != allowed {
                        found.push(format!("{file}: {call} {count} (allowed {allowed})"));
                    }
                }
                // On the main thread this wait can never be answered in time.
                for (at, _) in source.match_indices(".sync_wait()") {
                    let before = &source[..at];
                    let is_command = before.rfind("#[tauri::command]").is_some();
                    let signature = before.rfind("\nfn ").max(before.rfind("\nasync fn "));
                    if is_command
                        && file == "lib.rs"
                        && signature == before.rfind("\nfn ")
                    {
                        found.push(format!("{file}: .sync_wait() in a command that is not async"));
                    }
                }
            }
        }
        let root = std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/src"));
        let mut found = Vec::new();
        walk(root, root, &mut found);
        assert!(found.is_empty(), "{}", found.join("\n"));
    }
}
