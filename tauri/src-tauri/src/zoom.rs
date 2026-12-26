//! Interface zoom of the console and its pop-outs. The keys and steps are in `tauri/src/zoom.ts`.
//! Outputs, network outputs and Prepare windows are never zoomed.

use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Manager, WebviewWindow};

/// The zoom factor as `f64` bits; 0 until the console sets one.
static FACTOR: AtomicU64 = AtomicU64::new(0);

/// Gives a new pop-out the console's zoom.
pub fn apply(window: &WebviewWindow) {
    let factor = f64::from_bits(FACTOR.load(Ordering::SeqCst));
    if factor > 0.0 {
        let _ = window.set_zoom(factor);
    }
}

#[tauri::command]
pub fn ui_zoom(app: AppHandle, window: WebviewWindow, factor: f64) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the console sets the zoom.".into());
    }
    FACTOR.store(factor.clamp(0.25, 5.0).to_bits(), Ordering::SeqCst);
    for (label, window) in app.webview_windows() {
        if crate::window_role(&label) == "operator" {
            apply(&window);
        }
    }
    Ok(())
}
