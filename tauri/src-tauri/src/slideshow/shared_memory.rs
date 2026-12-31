//! Memory that the app and its windows both see (WebView2 shared buffers): the app writes a picture
//! once and every window reads it from there. WebView2 gives it to the page of a window only, never
//! to a frame in it.

use super::frames::{Memory, Windows};
use serde_json::Value;
use std::mem::ManuallyDrop;
use std::sync::Arc;
use std::sync::mpsc::channel;
use std::time::Duration;
use tauri::webview::PlatformWebview;
use tauri::{AppHandle, Manager};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE,
    ICoreWebView2_17, ICoreWebView2Environment12, ICoreWebView2SharedBuffer,
};
use windows::core::{HSTRING, Interface, Result as WinResult};

pub struct AppWindows(pub AppHandle);

struct Buffer {
    app: AppHandle,
    com: ManuallyDrop<ICoreWebView2SharedBuffer>,
    at: *mut u8,
}

// SAFETY: `com` is used on the main thread only; the memory at `at` belongs to no thread.
unsafe impl Send for Buffer {}
// SAFETY: As above.
unsafe impl Sync for Buffer {}

/// Runs `call` on the main thread with this window's web view. A window that closed is no fault.
fn in_window(app: &AppHandle, label: &str, call: impl FnOnce(PlatformWebview) -> WinResult<()> + Send + 'static) {
    let name = label.to_string();
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.with_webview(move |w| {
            if let Err(e) = call(w) {
                eprintln!("[{name}] shared picture: {e}");
            }
        });
    }
}

impl Windows for AppWindows {
    /// Any window takes memory made by another one. The main window is always there.
    /// Waits for the main thread, so no caller holds the state lock or is that thread.
    fn memory(&self, bytes: usize) -> Result<Arc<dyn Memory>, String> {
        let (tx, rx) = channel();
        let app = self.0.clone();
        in_window(&self.0, "main", move |w| {
            // SAFETY: Plain WebView2 calls on the main thread; `at` is a valid out pointer.
            let buffer = unsafe {
                let com = w
                    .environment()
                    .cast::<ICoreWebView2Environment12>()?
                    .CreateSharedBuffer(bytes as u64)?;
                let mut at = std::ptr::null_mut();
                com.Buffer(&mut at)?;
                Buffer {
                    app,
                    com: ManuallyDrop::new(com),
                    at,
                }
            };
            let _ = tx.send(buffer);
            Ok(())
        });
        rx.recv_timeout(Duration::from_secs(2))
            .map(|b| Arc::new(b) as Arc<dyn Memory>)
            .map_err(|_| "no shared memory from WebView2".to_string())
    }

    fn tell(&self, label: &str, message: String) {
        let trace_label = label.to_string();
        in_window(&self.0, label, move |w| {
            // SAFETY: Plain WebView2 calls on the main thread.
            let res = unsafe {
                w.controller()
                    .CoreWebView2()?
                    .PostWebMessageAsString(&HSTRING::from(message))
            };
            if res.is_ok() {
                crate::press_trace::mark("tell_posted", &trace_label);
            }
            res
        });
    }
}

impl Memory for Buffer {
    fn at(&self) -> *mut u8 {
        self.at
    }

    fn share(self: Arc<Self>, label: &str, writable: bool, about: Value) {
        let access = if writable {
            COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE
        } else {
            COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY
        };
        let app = self.app.clone();
        in_window(&app, label, move |w| {
            // SAFETY: Plain WebView2 calls on the main thread.
            unsafe {
                w.controller()
                    .CoreWebView2()?
                    .cast::<ICoreWebView2_17>()?
                    .PostSharedBufferToScript(&*self.com, access, &HSTRING::from(about.to_string()))
            }
        });
    }
}

impl Drop for Buffer {
    /// The pages keep what they have until they let go of it themselves.
    fn drop(&mut self) {
        struct OnMain(ICoreWebView2SharedBuffer);
        // SAFETY: Moved to the main thread, where it is used and released.
        unsafe impl Send for OnMain {}
        // SAFETY: Taken once, here.
        let com = OnMain(unsafe { ManuallyDrop::take(&mut self.com) });
        let _ = self.app.run_on_main_thread(move || {
            let com = com;
            // SAFETY: Nobody has the address any more.
            let _ = unsafe { com.0.Close() };
        });
    }
}
