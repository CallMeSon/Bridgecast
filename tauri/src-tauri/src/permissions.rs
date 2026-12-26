//! WebView2 lists sound devices without ids or names, and refuses `setSinkId`, until the page may
//! use the microphone. Electron grants `media` to the app's own pages (`src/main/permissions.ts`);
//! this is the same for the app's origin, set once in the app's WebView2 profile. Web decks run in
//! another process with another profile (`web-bridge.exe`) and get nothing.

use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, COREWEBVIEW2_PERMISSION_STATE_ALLOW, ICoreWebView2_13,
    ICoreWebView2Profile4,
};
use webview2_com::SetPermissionStateCompletedHandler;
use windows::core::{HSTRING, Interface};

/// The origin the app's own pages are served from.
pub(crate) fn app_origin() -> &'static str {
    if tauri::is_dev() {
        "http://localhost:1420"
    } else {
        "http://tauri.localhost"
    }
}

/// Failing leaves the device lists empty, so it is only logged.
pub fn grant_sound_devices(window: &tauri::WebviewWindow) {
    let attached = window.with_webview(|webview| {
        // SAFETY: plain WebView2 COM calls, on the thread that owns the webview.
        let result = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_13>()?.Profile())
                .and_then(|profile| {
                    profile.cast::<ICoreWebView2Profile4>()?.SetPermissionState(
                        COREWEBVIEW2_PERMISSION_KIND_MICROPHONE,
                        &HSTRING::from(app_origin()),
                        COREWEBVIEW2_PERMISSION_STATE_ALLOW,
                        &SetPermissionStateCompletedHandler::create(Box::new(|result| result)),
                    )
                })
        };
        if let Err(e) = result {
            eprintln!("[permissions] cannot allow sound devices: {e}");
        }
    });
    if let Err(e) = attached {
        eprintln!("[permissions] cannot allow sound devices: {e}");
    }
}
