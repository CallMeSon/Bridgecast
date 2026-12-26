//! What Electron does around its start: a second start shows the running window
//! (`requestSingleInstanceLock` and `second-instance`), and a start that cannot go on says why in a
//! message box (`dialog.showErrorBox`) instead of ending without a word.

use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::Path;
use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
use windows::Win32::System::Threading::{
    CreateEventW, EVENT_MODIFY_STATE, INFINITE, OpenEventW, SetEvent, WaitForMultipleObjects, WaitForSingleObject,
};
use windows::Win32::UI::WindowsAndMessaging::{
    ASFW_ANY, AllowSetForegroundWindow, FindWindowW, MB_ICONERROR, MB_ICONINFORMATION, MB_OK,
    MESSAGEBOX_STYLE, MessageBoxW, PostMessageW, WM_CLOSE,
};
use windows::core::{HSTRING, w};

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

/// The event a restarted app sets for the crashed one that waits to hand over the display.
pub struct ReadyEvent(Option<HANDLE>);

impl ReadyEvent {
    pub fn new(name: &str) -> Self {
        // SAFETY: a named event, closed with this value. Manual reset: every process that waits on
        // the name is woken, not one of them.
        Self(unsafe { CreateEventW(None, true, false, &HSTRING::from(name)) }.ok())
    }

    /// Waits, with no time limit, until the event is set (true) or `process` has ended without
    /// setting it (false): the caller's cover must not go while the other one is still starting.
    pub fn wait_or_exit(&self, process: &std::process::Child) -> bool {
        use std::os::windows::io::AsRawHandle;
        let Some(event) = self.0 else { return false };
        let handles = [event, HANDLE(process.as_raw_handle())];
        // SAFETY: both handles are open for the length of the call.
        unsafe { WaitForMultipleObjects(&handles, false, INFINITE) == WAIT_OBJECT_0 }
    }
}

impl Drop for ReadyEvent {
    fn drop(&mut self) {
        if let Some(event) = self.0 {
            // SAFETY: opened in `new`, closed once.
            let _ = unsafe { CloseHandle(event) };
        }
    }
}

pub fn set_ready(name: &str) {
    // SAFETY: plain calls on a handle this function opens and closes.
    unsafe {
        if let Ok(event) = OpenEventW(EVENT_MODIFY_STATE, false, &HSTRING::from(name)) {
            let _ = SetEvent(event);
            let _ = CloseHandle(event);
        }
    }
}

pub fn error_box(text: &str) {
    message_box(text, w!("Bridgecast"), MB_ICONERROR);
}

fn message_box(text: &str, title: windows::core::PCWSTR, icon: MESSAGEBOX_STYLE) {
    // SAFETY: both strings outlive the call.
    unsafe {
        MessageBoxW(None, &HSTRING::from(text), title, MB_OK | icon);
    }
}

/// A quiet test run shows no box. The e2e build writes what it would say to a file instead.
fn quiet(text: &str) -> bool {
    #[cfg(feature = "e2e")]
    if let Ok(log) = std::env::var("BRIDGECAST_E2E_NOTICE_LOG") {
        use std::io::Write;
        if let Ok(mut file) = std::fs::OpenOptions::new().append(true).create(true).open(log) {
            let _ = writeln!(file, "{text}");
        }
    }
    let _ = text;
    std::env::var("BRIDGECAST_TAURI_QUIET").as_deref() == Ok("1")
}

/// Says how a command-line job ended. A release build has no console, so this is a message box.
pub fn notice(text: &str, ok: bool) {
    if !quiet(text) {
        let icon = if ok { MB_ICONINFORMATION } else { MB_ICONERROR };
        message_box(text, w!("Bridgecast"), icon);
    }
}

/// Runs `work` with a box on screen that says so. The box closes when the work ends.
pub fn while_running<T>(text: &str, work: impl FnOnce() -> T) -> T {
    if quiet(text) {
        return work();
    }
    // A title of its own, so that it is this box that gets closed.
    const TITLE: windows::core::PCWSTR = w!("Bridgecast is working");
    let text = text.to_string();
    let shown = std::thread::spawn(move || message_box(&text, TITLE, MB_ICONINFORMATION));
    let result = work();
    while !shown.is_finished() {
        // SAFETY: a plain lookup and a posted message; a window that is gone is an error.
        unsafe {
            if let Ok(window) = FindWindowW(w!("#32770"), TITLE) {
                let _ = PostMessageW(Some(window), WM_CLOSE, Default::default(), Default::default());
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    result
}

#[cfg(test)]
mod tests {
    use super::{ReadyEvent, on_second_start, set_ready, show_running};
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

    fn quiet(program: &str, args: &[&str]) -> std::process::Child {
        std::process::Command::new(program)
            .args(args)
            .stdout(std::process::Stdio::null())
            .spawn()
            .expect(program)
    }

    /// The crashed process keeps its cover for as long as the new one is still starting.
    #[test]
    fn the_wait_ends_with_the_other_process_or_with_its_signal() {
        let name = format!("Local\\BridgecastTauri-test-exit-{}", std::process::id());
        let ready = ReadyEvent::new(&name);
        let gone = quiet("cmd", &["/C", "exit"]);
        let asked = std::time::Instant::now();
        assert!(!ready.wait_or_exit(&gone));
        assert!(asked.elapsed() < Duration::from_secs(10));
        let mut running = quiet("ping", &["-n", "60", "127.0.0.1"]);
        set_ready(&name);
        assert!(ready.wait_or_exit(&running));
        running.kill().expect("end ping");
    }

    /// Every crashed process of a chain waits on the same name, and each has to be told.
    #[test]
    fn one_signal_reaches_every_waiting_process() {
        let name = format!("Local\\BridgecastTauri-test-all-{}", std::process::id());
        let waiting = [ReadyEvent::new(&name), ReadyEvent::new(&name)];
        let mut running = quiet("ping", &["-n", "8", "127.0.0.1"]);
        set_ready(&name);
        for ready in &waiting {
            assert!(ready.wait_or_exit(&running));
        }
        running.kill().expect("end ping");
    }
}
