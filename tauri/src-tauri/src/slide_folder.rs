//! The app's windows read slides, videos and PDFs straight from the decks folder, through a
//! WebView2 folder mapping: far faster than asking the app through `slide://`. A window that cannot
//! read [`CHECK_FILE`] from the folder keeps `slide://` (`tauri/src/ipc-tauri.ts`).

use std::path::{Path, PathBuf};
use tauri::plugin::TauriPlugin;
use tauri::{Runtime, Webview};

/// Both names are repeated in `ipc-tauri.ts`.
const HOST: &str = "bridgecast-slides.example";
const CHECK_FILE: &str = "folder-check.txt";

pub fn plugin<R: Runtime>(decks: PathBuf) -> TauriPlugin<R> {
    if let Err(e) = std::fs::write(decks.join(CHECK_FILE), "ok") {
        eprintln!("[slides] no check file, slides come through slide://: {e}");
    }
    tauri::plugin::Builder::new("slide-folder")
        .on_webview_ready(move |webview| map(&webview, &decks))
        .build()
}

fn map<R: Runtime>(webview: &Webview<R>, decks: &Path) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW, ICoreWebView2_3,
    };
    use windows::core::{HSTRING, Interface};

    // For the test of the fallback: an app whose windows have no mapping.
    #[cfg(feature = "e2e")]
    if std::env::var_os("PPT_SLIDE_FOLDER_OFF").is_some() {
        return;
    }
    // Only the app's own windows. A web deck's page never gets the folder.
    let label = webview.label().to_string();
    if label != "main"
        && !["output", "omt-", "popout-", "prepare-"]
            .iter()
            .any(|p| label.starts_with(p))
    {
        return;
    }
    let folder = HSTRING::from(decks);
    // Fails only when the app is closing.
    let _ = webview.with_webview(move |w| {
        // SAFETY: plain COM calls, on the thread that owns the webview.
        let set = unsafe {
            w.controller()
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_3>())
                .and_then(|core| {
                    core.SetVirtualHostNameToFolderMapping(
                        &HSTRING::from(HOST),
                        &folder,
                        COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW,
                    )
                })
        };
        if let Err(e) = set {
            eprintln!("[slides] {label}: no folder mapping: {e}");
        }
    });
}
