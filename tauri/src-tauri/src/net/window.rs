//! The offscreen network window (`src/main/net-output.ts` `createOmtWindow`) on Tauri.
//!
//! Electron paints the page without a real window. WebView2 has none of that, so this is a real
//! window parked outside every display (never on screen, never in the taskbar, never focused),
//! rendering `#/output?role=omt`, and its pictures come from Windows Graphics Capture of its
//! HWND. WGC delivers a frame only when the page changes, exactly like Electron's `paint`: the
//! frame clock repeats the last picture for a static slide.

use super::controller::{Event, NetWindow, WinEvent};
use super::types::Size;
use crate::capture::win::{WgcSession, make_non_activating, make_square};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, Sender, TryRecvError, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

/// Far outside any display, like the HDMI window's warm-up spot.
/// Parked off every display, so no monitor ever shows it (the picture is captured, not seen).
const PARK: i32 = -32000;

enum Cmd {
    Resize(u32, u32),
    Invalidate,
}

/// How long the window may go without a picture before the outputs report an error. The slowest
/// start seen took 0.33 s, and a refusal is tried again every 0.3 s.
const NO_PICTURE_LIMIT: Duration = Duration::from_secs(3);

/// Set by a test: the window is refused, as some Windows builds do.
#[cfg(feature = "e2e")]
pub static REFUSE_CAPTURE: AtomicBool = AtomicBool::new(false);

fn start_capture(hwnd: isize) -> Result<WgcSession, String> {
    #[cfg(feature = "e2e")]
    if REFUSE_CAPTURE.load(Ordering::SeqCst) {
        return Err("refused by the test".into());
    }
    WgcSession::start(hwnd)
}

type LastFrame = Arc<Mutex<Option<(u32, u32, Arc<Vec<u8>>)>>>;

pub struct TauriNetWindow {
    app: AppHandle,
    label: String,
    stop: Arc<AtomicBool>,
    fps: Arc<AtomicU32>,
    cmd: Sender<Cmd>,
}

/// The label of the network window with this sequence number (`omt-<seq>`).
pub fn label_for(seq: u64) -> String {
    format!("omt-{seq}")
}

/// The sequence number a window label carries, or `None` for any other window.
pub fn seq_of_label(label: &str) -> Option<u64> {
    label.strip_prefix("omt-")?.parse().ok()
}

impl TauriNetWindow {
    pub fn create(
        app: &AppHandle,
        seq: u64,
        events: Sender<Event>,
        size: Size,
        fps: u32,
    ) -> Result<Self, String> {
        let label = label_for(seq);
        let builder = crate::window_setup::set_up(WebviewWindowBuilder::new(
            app,
            &label,
            crate::window_setup::blank(),
        ))
        .title("Bridgecast OMT")
        .inner_size(f64::from(size.width), f64::from(size.height))
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .focused(false)
        .focusable(false)
        .skip_taskbar(true)
        .visible(false);
        let win = crate::window_setup::open_page(builder, "index.html#/output?role=omt")
            .map_err(|e| format!("could not create the network window: {e}"))?;
        let started = Self::start(app, label, win.clone(), seq, events, size, fps);
        if started.is_err() {
            // The controller makes another one; this one would stay for good.
            crate::window_setup::destroy_when_built(win);
        }
        started
    }

    fn start(
        app: &AppHandle,
        label: String,
        win: WebviewWindow,
        seq: u64,
        events: Sender<Event>,
        size: Size,
        fps: u32,
    ) -> Result<Self, String> {
        // Physical pixels: the picture must be exactly the Canvas size at any display scale.
        let _ = win.set_size(PhysicalSize::new(size.width, size.height));
        crate::park::show_off_screen(&win, PhysicalPosition::new(PARK, PARK))?;
        crate::window_setup::test_fault(&label)?;
        let hwnd = win.hwnd().map_err(|e| e.to_string())?.0 as isize;
        make_non_activating(hwnd);
        make_square(hwnd);
        #[cfg(windows)]
        {
            let events = events.clone();
            crate::renderer_watch::watch(&win, move || {
                let _ = events.send(Event::Window {
                    seq,
                    ev: WinEvent::Gone,
                });
            });
        }
        let allow_close = Arc::new(AtomicBool::new(false));
        let allow = Arc::clone(&allow_close);
        win.on_window_event(move |ev| {
            if let WindowEvent::CloseRequested { api, .. } = ev
                && !allow.load(Ordering::SeqCst)
            {
                api.prevent_close();
            }
        });

        let stop = Arc::new(AtomicBool::new(false));
        let fps = Arc::new(AtomicU32::new(fps.max(1)));
        let (cmd, cmd_rx) = channel();
        let last: LastFrame = Arc::new(Mutex::new(None));
        {
            let (stop, fps) = (Arc::clone(&stop), Arc::clone(&fps));
            std::thread::Builder::new()
                .name("net-capture".into())
                .spawn(move || capture_loop(&win, hwnd, seq, &events, &stop, &fps, &cmd_rx, &last))
                .map_err(|e| e.to_string())?;
        }
        Ok(Self {
            app: app.clone(),
            label,
            stop,
            fps,
            cmd,
        })
    }
}

#[allow(clippy::too_many_arguments)]
fn capture_loop(
    win: &WebviewWindow,
    hwnd: isize,
    seq: u64,
    events: &Sender<Event>,
    stop: &AtomicBool,
    fps: &AtomicU32,
    cmd_rx: &Receiver<Cmd>,
    last: &LastFrame,
) {
    let send = |ev: WinEvent| {
        let _ = events.send(Event::Window { seq, ev });
    };
    let mut session: Option<WgcSession> = None;
    // Since when there is no picture; `None` while there is one or once the outputs were told.
    let mut missing_since = Some(Instant::now());
    let mut dirty = false;
    let mut last_sent = Instant::now() - Duration::from_secs(1);
    while !stop.load(Ordering::SeqCst) {
        loop {
            match cmd_rx.try_recv() {
                Ok(Cmd::Resize(w, h)) => {
                    // A WGC frame pool keeps its size: start a new session at the new one.
                    session = None;
                    missing_since.get_or_insert_with(Instant::now);
                    let _ = win.set_size(PhysicalSize::new(w, h));
                    let _ = win.set_position(PhysicalPosition::new(PARK, PARK));
                    std::thread::sleep(Duration::from_millis(150));
                }
                Ok(Cmd::Invalidate) => {
                    dirty = true;
                    last_sent = Instant::now() - Duration::from_secs(1);
                }
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => return,
            }
        }
        #[cfg(feature = "e2e")]
        if REFUSE_CAPTURE.load(Ordering::SeqCst) && session.take().is_some() {
            missing_since = Some(Instant::now());
        }
        if missing_since.is_some_and(|t| t.elapsed() >= NO_PICTURE_LIMIT) {
            missing_since = None;
            send(WinEvent::CaptureFailed);
        }
        if session.is_none() {
            match start_capture(hwnd) {
                Ok(s) => session = Some(s),
                Err(e) => {
                    eprintln!("[net] window capture could not start: {e}");
                    std::thread::sleep(Duration::from_millis(300));
                    continue;
                }
            }
        }
        let period = Duration::from_secs_f64(1.0 / f64::from(fps.load(Ordering::SeqCst).max(1)));
        let Some(s) = session.as_mut() else { continue };
        match s.next_frame(period.min(Duration::from_millis(100))) {
            Ok(Some((w, h, bgra, _ms))) => {
                if let Ok(mut l) = last.lock() {
                    *l = Some((w as u32, h as u32, Arc::new(bgra)));
                }
                missing_since = None;
                dirty = true;
            }
            Ok(None) => {}
            Err(e) => {
                eprintln!("[net] window capture failed, restarting it: {e}");
                session = None;
                missing_since = Some(Instant::now());
                std::thread::sleep(Duration::from_millis(300));
            }
        }
        // At most one picture per frame period reaches the controller (the clock sends fps frames
        // a second anyway); the newest one always wins.
        if dirty && last_sent.elapsed() >= period.saturating_sub(Duration::from_millis(2)) {
            let frame = last.lock().ok().and_then(|l| l.clone());
            if let Some((width, height, data)) = frame {
                send(WinEvent::Paint {
                    width,
                    height,
                    data,
                });
                last_sent = Instant::now();
            }
            dirty = false;
        }
    }
}

impl NetWindow for TauriNetWindow {
    fn resize(&self, width: u32, height: u32) {
        let _ = self.cmd.send(Cmd::Resize(width, height));
    }

    fn set_frame_rate(&self, fps: u32) {
        self.fps.store(fps.max(1), Ordering::SeqCst);
    }

    fn invalidate(&self) {
        let _ = self.cmd.send(Cmd::Invalidate);
    }

    fn repaint(&self) {
        let _ = self.app.emit("output:repaint", ());
    }

    fn destroy(&self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(win) = self.app.get_webview_window(&self.label) {
            crate::window_setup::destroy_when_built(win);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn label_round_trips_and_other_windows_have_no_seq() {
        assert_eq!(label_for(7), "omt-7");
        assert_eq!(seq_of_label("omt-7"), Some(7));
        assert_eq!(seq_of_label("output-1"), None);
        assert_eq!(seq_of_label("main"), None);
    }
}
