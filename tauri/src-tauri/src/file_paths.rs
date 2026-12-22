//! A WebView2 page cannot read where a file it was given lives, and the core needs that path to
//! import it. The console posts the `File` to the core, which reads its path and answers. Only the
//! main window listens (a pop-out runs in the console's JavaScript), and only for this app's own
//! console page; web decks run in another process (`web-bridge.exe`) and cannot reach this.
//! Electron does the same with `webUtils.getPathForFile`.

use serde_json::json;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2,
};
use webview2_com::{WebMessageReceivedEventHandler, take_pwstr};
use windows::core::{HSTRING, Interface, PWSTR};

/// True for the operator console, the only page that may ask for a path.
fn is_operator_page(source: &str) -> bool {
    let Ok(url) = url::Url::parse(source) else {
        return false;
    };
    crate::popout::is_app_origin(&url)
        && matches!(url.path(), "/" | "/index.html")
        && !url
            .fragment()
            .is_some_and(|f| f.starts_with("/output") || f.starts_with("/prepare"))
}

/// The id in a `"bc-file:<id>"` message. It must be a string: wry's handler runs first and fails on
/// anything else, and WebView2 then skips this one. Tauri's IPC reads it too and reports it with
/// `console.error`, which `tauri-api.ts` drops by this prefix.
fn request_id(message: &str) -> Option<u64> {
    serde_json::from_str::<String>(message)
        .ok()?
        .strip_prefix("bc-file:")?
        .parse()
        .ok()
}

/// Answers path requests from this window's page. Failing to attach leaves imports failing with
/// the app's own "file location" message, so it is only logged.
pub fn listen(window: &tauri::WebviewWindow) {
    let attached = window.with_webview(|webview| {
        // SAFETY: plain WebView2 COM calls, on the thread that owns the webview.
        let result = unsafe {
            webview.controller().CoreWebView2().and_then(|core| {
                let handler = WebMessageReceivedEventHandler::create(Box::new(|view, args| {
                    let (Some(view), Some(args)) = (view, args) else {
                        return Ok(());
                    };
                    let mut text = PWSTR::null();
                    args.Source(&mut text)?;
                    if !is_operator_page(&take_pwstr(text)) {
                        return Ok(());
                    }
                    let mut text = PWSTR::null();
                    args.TryGetWebMessageAsString(&mut text)?;
                    let Some(id) = request_id(&take_pwstr(text)) else {
                        return Ok(());
                    };
                    let file: ICoreWebView2File = args
                        .cast::<ICoreWebView2WebMessageReceivedEventArgs2>()?
                        .AdditionalObjects()?
                        .GetValueAtIndex(0)?
                        .cast()?;
                    let mut text = PWSTR::null();
                    file.Path(&mut text)?;
                    let script =
                        format!("window.__bcFilePath?.({id}, {})", json!(take_pwstr(text)));
                    view.ExecuteScript(&HSTRING::from(script), None)
                }));
                let mut token = 0;
                core.add_WebMessageReceived(&handler, &mut token)
            })
        };
        if let Err(e) = result {
            eprintln!("[files] cannot listen for file paths: {e}");
        }
    });
    if let Err(e) = attached {
        eprintln!("[files] cannot listen for file paths: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::{is_operator_page, request_id};

    #[test]
    fn only_the_console_may_ask_for_a_path() {
        for ok in [
            "http://tauri.localhost/index.html#/?skipHome=1",
            "http://tauri.localhost/",
        ] {
            assert!(is_operator_page(ok), "{ok}");
        }
        for bad in [
            "https://example.com/index.html",
            "http://tauri.localhost.example.com/index.html",
            "http://slide.localhost/index.html",
            "http://tauri.localhost/index.html#/output",
            "http://tauri.localhost/index.html#/prepare?deck=1",
            "http://tauri.localhost/popout.html?id=abc",
            "about:blank",
            "",
        ] {
            assert!(!is_operator_page(bad), "{bad}");
        }
    }

    #[test]
    fn only_a_path_request_is_read() {
        assert_eq!(request_id(r#""bc-file:7""#), Some(7));
        assert_eq!(request_id(r#"{"cmd":"events_delete"}"#), None);
        assert_eq!(request_id("bc-file:7"), None);
        assert_eq!(request_id(r#""bc-file:""#), None);
    }
}
