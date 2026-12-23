//! Electron's `render-process-gone` for the output windows: WebView2 reports a dead renderer through
//! `ProcessFailed`. Without it a crashed output stays a dead window until the app is restarted.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{Manager, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
};
use webview2_com::ProcessFailedEventHandler;

/// Calls `gone` once, on its own thread, when the window's renderer process dies. A separate thread
/// because the event arrives on the UI thread, where nothing may wait for the app state.
///
/// When the browser process dies every window is dead and none can be rebuilt on it: the app
/// starts again, with its usual cleanup first.
pub fn watch(window: &WebviewWindow, gone: impl FnOnce() + Send + 'static) {
    let label = window.label().to_string();
    let app = window.app_handle().clone();
    let attached = window.with_webview(move |webview| {
        let mut gone = Some(gone);
        let fired = AtomicBool::new(false);
        // SAFETY: plain WebView2 COM calls, on the thread that owns the webview.
        let result = unsafe {
            webview.controller().CoreWebView2().and_then(|core| {
                let handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                    args.ProcessFailedKind(&mut kind)?;
                    if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
                        app.request_restart();
                    }
                    if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED
                        && !fired.swap(true, Ordering::SeqCst)
                        && let Some(gone) = gone.take()
                    {
                        std::thread::spawn(gone);
                    }
                    Ok(())
                }));
                let mut token = 0;
                core.add_ProcessFailed(&handler, &mut token)
            })
        };
        if let Err(e) = result {
            eprintln!("[{label}] cannot watch its renderer: {e}");
        }
    });
    if let Err(e) = attached {
        eprintln!("[{}] cannot watch its renderer: {e}", window.label());
    }
}
