//! Interface zoom of the console and its pop-outs. The keys and steps are in `tauri/src/zoom.ts`.
//! Outputs, network outputs and Prepare windows are never zoomed.

use tauri::{AppHandle, Manager, WebviewWindow};

#[tauri::command]
pub fn ui_zoom(app: AppHandle, window: WebviewWindow, factor: f64) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the console sets the zoom.".into());
    }
    for (label, window) in app.webview_windows() {
        if crate::window_role(&label) == "operator" {
            window
                .set_zoom(factor.clamp(0.25, 5.0))
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}
