//! Every window of the app is set up alike. One WebView2 profile, inside the app's data folder: a
//! window given none gets Tauri's default under `%LOCALAPPDATA%`, a second browser profile with its
//! own storage. No browser keys (reload, print, find), no leaving the app's pages and no new
//! windows: the Electron app blocks them. A window that needs more (pop-outs, Prepare) sets its own
//! handler after `set_up`, which replaces the one here.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;
use tauri::webview::NewWindowResponse;
use tauri::{Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// WebView2 takes one argument list per profile, so every window gets this one. It replaces wry's
/// own list, repeated here (the first two entries), and adds what keeps a minimised or covered
/// window's page running, as `backgroundThrottling: false` and `CalculateNativeWinOcclusion` do in
/// the Electron app: the console draws the pop-outs, so a hidden console must not freeze them.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion \
    --autoplay-policy=no-user-gesture-required --disable-background-timer-throttling \
    --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

static PROFILE: OnceLock<PathBuf> = OnceLock::new();

/// Call once, before the first window is built.
pub fn set_data_root(data_root: &Path) {
    // The tests keep the profile apart from the data folder, which they delete while the browser
    // still holds files in it.
    #[cfg(feature = "e2e")]
    if let Some(dir) = std::env::var_os("BRIDGECAST_TAURI_WEBVIEW_DIR") {
        let _ = PROFILE.set(dir.into());
        return;
    }
    let _ = PROFILE.set(data_root.join("webview2"));
}

fn browser_args() -> String {
    // WebView2 ignores its own override variable in an elevated process, as on GitHub's runners,
    // and the test build's debug port comes in through it.
    #[cfg(feature = "e2e")]
    if let Ok(extra) = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") {
        return format!("{BROWSER_ARGS} {extra}");
    }
    BROWSER_ARGS.to_string()
}

pub fn set_up<'a, R: Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
) -> WebviewWindowBuilder<'a, R, M> {
    let builder = builder
        .additional_browser_args(&browser_args())
        .browser_accelerator_keys(false)
        // Tauri's own drop handler replaces WebView2's: with it no HTML5 drag works and no file
        // can be dropped.
        .disable_drag_drop_handler()
        .on_navigation(|url| url.scheme() == "about" || crate::popout::is_app_origin(url))
        .on_new_window(|_, _| NewWindowResponse::Deny);
    match PROFILE.get() {
        Some(dir) => builder.data_directory(dir.clone()),
        None => builder,
    }
}

/// Windows being built right now.
static BUILDING: AtomicUsize = AtomicUsize::new(0);

/// Runs a window build, so that [`destroy_later`] waits for it.
pub fn building<T>(build: impl FnOnce() -> T) -> T {
    BUILDING.fetch_add(1, Ordering::SeqCst);
    let built = build();
    BUILDING.fetch_sub(1, Ordering::SeqCst);
    built
}

/// Destroys a window, never while another is being built: the runtime holds its WebView2 lock
/// through a build, WebView2 handles window messages meanwhile, and a window destroyed then takes
/// the same lock, which freezes the app for good (tauri-runtime-wry 2.14.0). Every window goes
/// through here. It leaves the screen at once; its label stays taken until the destroy runs.
pub fn destroy_when_built<R: Runtime>(window: WebviewWindow<R>) {
    let _ = window.hide();
    let app = window.app_handle().clone();
    // Asked on the main thread, so no build there can start between the question and the destroy.
    let _ = app.run_on_main_thread(move || {
        if BUILDING.load(Ordering::SeqCst) == 0 {
            let _ = window.destroy();
            return;
        }
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(50));
            destroy_when_built(window);
        });
    });
}

/// [`destroy_when_built`] a moment from now, for a close that may come with a `window.open`.
pub fn destroy_later<R: Runtime>(window: WebviewWindow<R>) {
    std::thread::spawn(move || {
        // Long enough for the `window.open` to have started building.
        std::thread::sleep(Duration::from_millis(300));
        destroy_when_built(window);
    });
}

/// The start of a label, and how many more windows with it a test lets fail.
#[cfg(feature = "e2e")]
pub static FAULT: std::sync::Mutex<(String, u64)> = std::sync::Mutex::new((String::new(), 0));

/// Fails for as many windows as a test asked for (`/e2e/fail-windows`), never in the app.
pub fn test_fault(label: &str) -> Result<(), String> {
    #[cfg(feature = "e2e")]
    if let Ok(mut f) = FAULT.lock()
        && f.1 > 0
        && label.starts_with(&f.0)
    {
        f.1 -= 1;
        return Err(format!("the test refused window '{label}'"));
    }
    let _ = label;
    Ok(())
}

/// What a window that shows the deck files is built on; [`open_page`] then takes it to its page.
pub fn blank() -> WebviewUrl {
    WebviewUrl::External("about:blank".parse().expect("about:blank"))
}

/// Builds a window made on [`blank`] and takes it to `page` of the app. The folder mapping
/// (`slide_folder.rs`) is queued while the window is built, so it is set before this navigation.
/// A window built on its page can load it first, and a mapping set later does not reach it.
pub fn open_page<R: Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'_, R, M>,
    page: &str,
) -> tauri::Result<WebviewWindow<R>> {
    let window = building(|| builder.build())?;
    let url = format!("{}/{page}", crate::permissions::app_origin());
    window.navigate(url.parse().expect("app page"))?;
    Ok(window)
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    fn check(dir: &Path, found: &mut usize) {
        for entry in std::fs::read_dir(dir).expect("read src") {
            let path = entry.expect("entry").path();
            if path.is_dir() {
                check(&path, found);
            } else if !path.ends_with("window_setup.rs") {
                let source = std::fs::read_to_string(&path).expect("read source");
                for (at, _) in source.match_indices("WebviewWindowBuilder::new(") {
                    *found += 1;
                    assert!(
                        source[..at].trim_end().ends_with("window_setup::set_up("),
                        "{} builds a window without window_setup::set_up",
                        path.display()
                    );
                }
            }
        }
    }

    #[test]
    fn every_window_is_set_up_here() {
        let mut found = 0;
        check(
            Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/src")),
            &mut found,
        );
        assert!(found >= 6, "found {found} window builders");
    }

    /// Tauri's own folders are named after the bundle identifier, outside the data folder.
    #[test]
    fn nothing_is_written_to_a_folder_of_tauris_choosing() {
        fn walk(dir: &Path) {
            for entry in std::fs::read_dir(dir).expect("read src") {
                let path = entry.expect("entry").path();
                if path.is_dir() {
                    walk(&path);
                } else if !path.ends_with("window_setup.rs") {
                    let source = std::fs::read_to_string(&path).expect("read source");
                    for folder in ["data", "local_data", "config", "cache", "log"] {
                        assert!(
                            !source.contains(&format!(".app_{folder}_dir()")),
                            "{} uses a Tauri app folder",
                            path.display()
                        );
                    }
                }
            }
        }
        walk(Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/src")));
    }
}
