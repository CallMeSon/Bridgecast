//! The operator window as Electron creates it (`createWindow` in `src/main/index.ts`): 1440x900,
//! never smaller than 800x640, centred, dark before the page paints. Electron's sizes are those
//! of the whole window; `tao` sizes the client area, so the frame is subtracted.

use tauri::{LogicalSize, WebviewWindow};

const SIZE: (f64, f64) = (1440.0, 900.0);
const MIN_SIZE: (f64, f64) = (800.0, 640.0);
/// Electron's `backgroundColor: '#0c0e12'`.
pub const BACKGROUND: tauri::window::Color = tauri::window::Color(0x0c, 0x0e, 0x12, 0xff);

/// Client size of a window whose outer size is `outer`, given the frame around the client area.
fn client(outer: (f64, f64), frame: (f64, f64)) -> (f64, f64) {
    ((outer.0 - frame.0).max(1.0), (outer.1 - frame.1).max(1.0))
}

/// Sizes and centres the still hidden operator window.
pub fn size_like_electron(win: &WebviewWindow) -> tauri::Result<()> {
    let scale = win.scale_factor()?;
    let outer = win.outer_size()?.to_logical::<f64>(scale);
    let inner = win.inner_size()?.to_logical::<f64>(scale);
    let frame = (outer.width - inner.width, outer.height - inner.height);
    let min = client(MIN_SIZE, frame);
    let size = client(SIZE, frame);
    win.set_min_size(Some(LogicalSize::new(min.0, min.1)))?;
    win.set_size(LogicalSize::new(size.0, size.1))?;
    win.center()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_client_size_leaves_room_for_the_frame() {
        assert_eq!(client(SIZE, (16.0, 39.0)), (1424.0, 861.0));
        assert_eq!(client((10.0, 10.0), (16.0, 39.0)), (1.0, 1.0));
    }

    /// The numbers are Electron's: a change there must reach this window too.
    #[test]
    fn the_numbers_match_the_electron_operator_window() {
        let main = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../src/main/index.ts"
        ))
        .expect("read src/main/index.ts");
        let create = &main[main.find("function createWindow(").expect("createWindow")..];
        let create = &create[..create.find("webPreferences").expect("webPreferences")];
        for line in [
            format!("width: {},", SIZE.0),
            format!("height: {},", SIZE.1),
            format!("minWidth: {},", MIN_SIZE.0),
            format!("minHeight: {},", MIN_SIZE.1),
            format!(
                "backgroundColor: '#{:02x}{:02x}{:02x}',",
                BACKGROUND.0, BACKGROUND.1, BACKGROUND.2
            ),
        ] {
            assert!(
                create.contains(&line),
                "createWindow no longer has `{line}`"
            );
        }
    }

    /// The tool-window style (the thin title bar with only a close button) is for quiet runs.
    #[test]
    fn only_a_quiet_run_gets_the_tool_window_style() {
        let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs"))
            .expect("read lib.rs");
        let main = &lib[lib.find("let mut main_builder").expect("main window")..];
        let styled = main.find("make_non_activating").expect("quiet styles");
        let quiet = main.find("if quiet_operator {").expect("quiet branch");
        assert!(quiet < styled);
    }
}
