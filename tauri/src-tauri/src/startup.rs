//! What Electron does around its start: a second start shows the running window
//! (`requestSingleInstanceLock` and `second-instance`), and a start that cannot go on says why in a
//! message box (`dialog.showErrorBox`) instead of ending without a word.

use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::Path;
use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
use windows::Win32::System::Threading::{
    CreateEventW, EVENT_MODIFY_STATE, INFINITE, OpenEventW, SetEvent, WaitForSingleObject,
};
use windows::Win32::UI::WindowsAndMessaging::{
    ASFW_ANY, AllowSetForegroundWindow, MB_ICONERROR, MB_OK, MessageBoxW,
};
use windows::core::HSTRING;

/// One event per data folder: two folders are two apps.
fn event_name(data_root: &Path) -> HSTRING {
    let mut hash = DefaultHasher::new();
    data_root.to_string_lossy().to_lowercase().hash(&mut hash);
    HSTRING::from(format!("Local\\BridgecastTauri-show-{:x}", hash.finish()))
}

/// In the running instance: calls `show` for every later start on the same data folder.
pub fn on_second_start(data_root: &Path, show: impl Fn() + Send + 'static) {
    // SAFETY: an auto-reset named event; the handle lives as long as the process.
    let event = unsafe { CreateEventW(None, false, false, &event_name(data_root)) };
    let event = match event {
        Ok(event) => event.0 as isize,
        Err(e) => return eprintln!("[start] cannot wait for a second start: {e}"),
    };
    std::thread::spawn(move || {
        // SAFETY: the handle above is never closed.
        while unsafe { WaitForSingleObject(HANDLE(event as *mut _), INFINITE) } == WAIT_OBJECT_0 {
            show();
        }
    });
}

/// In a second start: asks the running instance to show itself. False when there is none to ask.
pub fn show_running(data_root: &Path) -> bool {
    // SAFETY: plain calls on a handle this function opens and closes.
    unsafe {
        let Ok(event) = OpenEventW(EVENT_MODIFY_STATE, false, &event_name(data_root)) else {
            return false;
        };
        // This process was just started by the user, so it may hand on the right to take focus.
        let _ = AllowSetForegroundWindow(ASFW_ANY);
        let asked = SetEvent(event).is_ok();
        let _ = CloseHandle(event);
        asked
    }
}

pub fn error_box(text: &str) {
    // SAFETY: both strings outlive the call.
    unsafe {
        MessageBoxW(
            None,
            &HSTRING::from(text),
            &HSTRING::from("Bridgecast"),
            MB_OK | MB_ICONERROR,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::{on_second_start, show_running};
    use std::sync::mpsc::channel;
    use std::time::Duration;

    #[test]
    fn a_second_start_reaches_the_first_one_of_the_same_folder_only() {
        let folder = std::env::temp_dir().join(format!("bc-start-{}", std::process::id()));
        assert!(!show_running(&folder));
        let (tx, rx) = channel();
        on_second_start(&folder, move || {
            let _ = tx.send(());
        });
        assert!(!show_running(&folder.join("other")));
        assert!(show_running(&folder));
        rx.recv_timeout(Duration::from_secs(5))
            .expect("asked to show");
    }
}
