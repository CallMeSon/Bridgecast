//! Electron's `render-process-gone` for the output windows: WebView2 reports a dead renderer through
//! `ProcessFailed`. Without it a crashed output stays a dead window until the app is restarted.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{Manager, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED, COREWEBVIEW2_PROCESS_FAILED_REASON,
    ICoreWebView2ProcessFailedEventArgs2,
};
use webview2_com::ProcessFailedEventHandler;
use windows::core::Interface;

/// Calls `gone` once, on its own thread, when the window's renderer process dies. A separate thread
/// because the event arrives on the UI thread, where nothing may wait for the app state.
///
/// Every failure is logged. When the browser process dies every window is dead and none can be
/// rebuilt on it: the app starts again with what is on air (`crash.rs`).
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
                    let (mut reason, mut exit) = (COREWEBVIEW2_PROCESS_FAILED_REASON(-1), 0);
                    // Older runtimes have no reason or exit code.
                    if let Ok(more) = args.cast::<ICoreWebView2ProcessFailedEventArgs2>() {
                        more.Reason(&mut reason)?;
                        more.ExitCode(&mut exit)?;
                    }
                    crate::crash::process_failed(&app, kind.0, reason.0, exit);
                    if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
                        crate::crash::browser_died(&app);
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
