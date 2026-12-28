//! The output window and the monitor window: plain windows with a WebView2 each, one browser for
//! both and the app's own browser arguments, driven from the thread that made them.

use crate::measure::{processes, tree};
use serde_json::{Value, json};
use std::path::Path;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::time::Duration;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{
    CallDevToolsProtocolMethodCompletedHandler, CoTaskMemPWSTR, CoreWebView2EnvironmentOptions,
    CreateCoreWebView2ControllerCompletedHandler, CreateCoreWebView2EnvironmentCompletedHandler,
    NavigationCompletedEventHandler, WebMessageReceivedEventHandler,
};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{
    DWM_THUMBNAIL_PROPERTIES, DWM_TNP_OPACITY, DWM_TNP_RECTDESTINATION, DWM_TNP_VISIBLE,
    DwmRegisterThumbnail, DwmUpdateThumbnailProperties,
};
use windows::Win32::Graphics::Gdi::{GetDC, GetPixel, ReleaseDC};
use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext};
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{BOOL, HSTRING, Interface, PCWSTR, PWSTR, w};

/// `BROWSER_ARGS` of `src-tauri/src/window_setup.rs`.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion \
    --autoplay-policy=no-user-gesture-required --disable-background-timer-throttling \
    --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";
const SLOTS: usize = 3;
const MONITOR: (i32, i32) = (960, 540);

type Reply = Sender<Result<String, String>>;

pub enum Ui {
    Eval(usize, String, Reply),
    /// A new BGRA picture of the page.
    Frame(usize, usize, Vec<u8>),
    /// A window has drawn the picture in this place.
    Drawn(usize),
    /// The live mirror of a window over all of view n, at this opacity.
    Thumbnail(usize, isize, u8, Reply),
    MirrorBelow(isize, Reply),
    /// Pictures captured, replaced by a newer one before a place was free, and drawn (per window)
    /// since the last question.
    Counts(Reply),
    Quit,
}

pub struct Poster {
    tx: Sender<Ui>,
    thread: u32,
}

impl Poster {
    pub fn send(&self, m: Ui) {
        let _ = self.tx.send(m);
        // SAFETY: Wakes the message loop of our own thread.
        let _ = unsafe { PostThreadMessageW(self.thread, WM_APP, WPARAM(0), LPARAM(0)) };
    }
}

pub struct UiThread {
    post: Poster,
    /// The output window and the monitor window.
    pub windows: [isize; 2],
    thread: std::thread::JoinHandle<()>,
}

pub fn track_title() -> String {
    format!("bridgecast-page-{}", std::process::id())
}

impl UiThread {
    pub fn start(way: &str, size: (i32, i32), on_screen: bool, url: &str, data: &Path) -> Self {
        // SAFETY: Before any window.
        let _ = unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        let (tx, rx) = channel();
        let (ready, started) = channel();
        let (tx2, url, data) = (tx.clone(), url.to_string(), data.display().to_string());
        let track = way == "track";
        let thread = std::thread::spawn(move || {
            // SAFETY: This thread's own apartment.
            unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED).unwrap() };
            let views = Views::create(size, on_screen, &url, &data, track, tx2);
            // SAFETY: No arguments.
            let id = unsafe { GetCurrentThreadId() };
            ready.send((id, [views.view[0].hwnd.0 as isize, views.view[1].hwnd.0 as isize])).unwrap();
            views.run(&rx);
        });
        let (id, windows) = started.recv().expect("the output windows open");
        Self { post: Poster { tx, thread: id }, windows, thread }
    }

    pub fn poster(&self) -> Poster {
        Poster { tx: self.post.tx.clone(), thread: self.post.thread }
    }

    pub fn ask(&self, m: impl FnOnce(Reply) -> Ui) -> Result<String, String> {
        let (tx, rx) = channel();
        self.post.send(m(tx));
        rx.recv_timeout(Duration::from_secs(10)).map_err(|e| e.to_string())?
    }

    /// Runs script in a window as if the operator had just clicked there.
    pub fn eval_for(&self, view: usize, js: &str, limit: Duration) -> String {
        let (tx, rx) = channel();
        self.post.send(Ui::Eval(view, js.into(), tx));
        match rx.recv_timeout(limit) {
            Ok(r) => r.unwrap_or_else(|e| e),
            Err(_) => "no answer".into(),
        }
    }

    pub fn eval(&self, view: usize, js: &str) {
        let got = self.eval_for(view, js, Duration::from_secs(10));
        assert!(!got.contains("exceptionDetails") && got != "no answer", "{js}: {got}");
    }

    pub fn quit(self, limit: Duration) -> bool {
        self.post.send(Ui::Quit);
        let end = std::time::Instant::now() + limit;
        while !self.thread.is_finished() && std::time::Instant::now() < end {
            std::thread::sleep(Duration::from_millis(20));
        }
        self.thread.is_finished()
    }
}

struct View {
    hwnd: HWND,
    controller: ICoreWebView2Controller,
    web: ICoreWebView2,
    size: (i32, i32),
    thumbnail: Option<isize>,
}

struct Shared {
    size: (usize, usize),
    buffer: ICoreWebView2SharedBuffer,
    memory: *mut u8,
    /// How many windows still have to draw what is in each place.
    busy: [usize; SLOTS],
}

struct Views {
    env: ICoreWebView2Environment,
    view: Vec<View>,
    shared: Option<Shared>,
    waiting: Option<(usize, usize, Vec<u8>)>,
    counts: [usize; 3],
}

unsafe extern "system" fn window_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    if msg == WM_GETMINMAXINFO {
        // A 4K output is larger than the display of most PCs, and of GitHub's.
        // SAFETY: Windows passes a MINMAXINFO.
        unsafe { (*(lp.0 as *mut MINMAXINFO)).ptMaxTrackSize = windows::Win32::Foundation::POINT { x: 16000, y: 16000 } };
        return LRESULT(0);
    }
    // SAFETY: The arguments Windows gave us.
    unsafe { DefWindowProcW(hwnd, msg, wp, lp) }
}

fn window(at: (i32, i32), size: (i32, i32), clear: bool) -> HWND {
    let mut style = WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
    if clear {
        style |= WS_EX_NOREDIRECTIONBITMAP;
    }
    // SAFETY: Plain window creation on the calling thread.
    unsafe {
        let instance = GetModuleHandleW(None).unwrap().into();
        RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(window_proc),
            hInstance: instance,
            lpszClassName: w!("page-path"),
            ..Default::default()
        });
        let hwnd = CreateWindowExW(
            style, w!("page-path"), w!("Bridgecast trial output"), WS_POPUP,
            at.0, at.1, size.0, size.1, None, None, Some(instance), None,
        )
        .unwrap();
        crate::capture::win::make_square(hwnd.0 as isize);
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        hwnd
    }
}

impl Views {
    fn create(size: (i32, i32), on_screen: bool, url: &str, data: &str, track: bool, tx: Sender<Ui>) -> Self {
        let place = if on_screen { (0, 0) } else { (-32000, -32000) };
        let view = [size, MONITOR]
            .into_iter()
            .enumerate()
            .map(|(i, s)| {
                // The monitor window stays away from the display: only the output is looked at.
                let at = if i == 0 { place } else { (-32000, -32000) };
                View::create(&environment(data, track), at, s, on_screen && i == 0, url, tx.clone())
            })
            .collect();
        // The buffer comes from another environment than either window's.
        let env = environment(data, track);
        Self { env, view, shared: None, waiting: None, counts: [0; 3] }
    }

    fn run(mut self, rx: &Receiver<Ui>) {
        let mut msg = MSG::default();
        // SAFETY: The message loop of this thread.
        while unsafe { GetMessageW(&mut msg, None, 0, 0) }.as_bool() {
            unsafe {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            while let Ok(m) = rx.try_recv() {
                match m {
                    Ui::Eval(v, js, reply) => self.view[v].eval(&js, reply),
                    Ui::Frame(w, h, bgra) => {
                        self.counts[0] += 1;
                        self.counts[1] += usize::from(self.waiting.is_some());
                        self.waiting = Some((w, h, bgra));
                        self.push();
                    }
                    Ui::Drawn(slot) => {
                        self.counts[2] += 1;
                        if let Some(s) = &mut self.shared {
                            s.busy[slot] = s.busy[slot].saturating_sub(1);
                        }
                        self.push();
                    }
                    Ui::Thumbnail(v, source, opacity, reply) => {
                        let v = &mut self.view[v];
                        let _ = reply.send(mirror(v.hwnd, &mut v.thumbnail, source, v.size, opacity));
                    }
                    Ui::MirrorBelow(source, reply) => {
                        let _ = reply.send(self.mirror_below(source));
                    }
                    Ui::Counts(reply) => {
                        let [captured, replaced, drawn] = std::mem::take(&mut self.counts);
                        let _ = reply.send(Ok(json!([captured, replaced, drawn / 2]).to_string()));
                    }
                    Ui::Quit => {
                        for v in &self.view {
                            // SAFETY: Our own controller and window.
                            unsafe {
                                let _ = v.controller.Close();
                                let _ = DestroyWindow(v.hwnd);
                            }
                        }
                        return;
                    }
                }
            }
        }
    }

    /// Puts the newest waiting picture into a free place and tells both windows.
    fn push(&mut self) {
        let Some((w, h, _)) = &self.waiting else { return };
        if self.shared.as_ref().is_none_or(|s| s.size != (*w, *h)) {
            self.shared = Some(self.share(*w, *h));
        }
        let Some(s) = &mut self.shared else { return };
        let Some(slot) = s.busy.iter().position(|b| *b == 0) else { return };
        let (w, h, bgra) = self.waiting.take().unwrap();
        // SAFETY: The buffer has SLOTS places of this size, and no window reads this one now.
        unsafe { std::ptr::copy_nonoverlapping(bgra.as_ptr(), s.memory.add(slot * w * h * 4), w * h * 4) };
        s.busy[slot] = self.view.len();
        for v in &self.view {
            // SAFETY: Our own web view, on its thread.
            unsafe { v.web.PostWebMessageAsString(&HSTRING::from(slot.to_string())) }.unwrap();
        }
    }

    fn share(&self, w: usize, h: usize) -> Shared {
        // SAFETY: Our own web views, on their thread; the memory lives as long as the buffer.
        unsafe {
            let env: ICoreWebView2Environment12 = self.env.cast().unwrap();
            let buffer = env.CreateSharedBuffer((w * h * 4 * SLOTS) as u64).unwrap();
            let mut memory = std::ptr::null_mut();
            buffer.Buffer(&mut memory).unwrap();
            let about = HSTRING::from(json!({ "w": w, "h": h }).to_string());
            for v in &self.view {
                v.web
                    .cast::<ICoreWebView2_17>()
                    .unwrap()
                    .PostSharedBufferToScript(&buffer, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY, &about)
                    .unwrap();
            }
            if let Some(old) = &self.shared {
                let _ = old.buffer.Close();
            }
            Shared { size: (w, h), buffer, memory, busy: [0; SLOTS] }
        }
    }

    fn mirror_below(&mut self, source: isize) -> Result<String, String> {
        let v = &self.view[0];
        let below = window((0, 0), v.size, false);
        // SAFETY: Our own windows.
        unsafe {
            v.controller
                .cast::<ICoreWebView2Controller2>()
                .and_then(|c| c.SetDefaultBackgroundColor(COREWEBVIEW2_COLOR { A: 0, R: 0, G: 0, B: 0 }))
                .map_err(|e| e.to_string())?;
            for (own, after) in [(v.hwnd, HWND_TOPMOST), (below, v.hwnd)] {
                SetWindowPos(own, Some(after), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)
                    .map_err(|e| e.to_string())?;
            }
        }
        mirror(below, &mut None, source, v.size, 255)
    }
}

fn mirror(own: HWND, id: &mut Option<isize>, source: isize, size: (i32, i32), opacity: u8) -> Result<String, String> {
    // SAFETY: Our own window as the destination; the source may be any top-level window.
    unsafe {
        if id.is_none() {
            *id = Some(DwmRegisterThumbnail(own, HWND(source as *mut _)).map_err(|e| format!("DwmRegisterThumbnail: {e}"))?);
        }
        DwmUpdateThumbnailProperties(
            id.unwrap(),
            &DWM_THUMBNAIL_PROPERTIES {
                dwFlags: DWM_TNP_RECTDESTINATION | DWM_TNP_VISIBLE | DWM_TNP_OPACITY,
                rcDestination: RECT { left: 0, top: 0, right: size.0, bottom: size.1 },
                opacity,
                fVisible: true.into(),
                ..Default::default()
            },
        )
        .map_err(|e| format!("DwmUpdateThumbnailProperties: {e}"))?;
    }
    Ok(String::new())
}

/// Each window gets an environment of its own on the same folder, as Tauri's windows do.
fn environment(data: &str, track: bool) -> ICoreWebView2Environment {
        let options = CoreWebView2EnvironmentOptions::default();
        let mut browser_args = BROWSER_ARGS.to_string();
        if track {
            browser_args += &format!(" --auto-select-window-capture-source-by-title={}", track_title());
        }
        // SAFETY: Not shared yet.
        unsafe { options.set_additional_browser_arguments(browser_args) };
        let options: ICoreWebView2EnvironmentOptions = options.into();
        let (env_tx, env_rx) = channel();
        let data = HSTRING::from(data);
        CreateCoreWebView2EnvironmentCompletedHandler::wait_for_async_operation(
            // SAFETY: The strings outlive the call.
            Box::new(move |h| unsafe {
                CreateCoreWebView2EnvironmentWithOptions(PCWSTR::null(), &data, &options, &h)
                    .map_err(webview2_com::Error::WindowsError)
            }),
            Box::new(move |e, env| {
                e?;
                let _ = env_tx.send(env);
                Ok(())
            }),
        )
        .unwrap();
        env_rx.recv().unwrap().unwrap()
}

impl View {
    fn create(env: &ICoreWebView2Environment, at: (i32, i32), size: (i32, i32), clear: bool, url: &str, tx: Sender<Ui>) -> Self {
        let hwnd = window(at, size, clear);
        let (c_tx, c_rx) = channel();
        let env = env.clone();
        CreateCoreWebView2ControllerCompletedHandler::wait_for_async_operation(
            // SAFETY: Our own window.
            Box::new(move |h| unsafe {
                env.CreateCoreWebView2Controller(hwnd, &h).map_err(webview2_com::Error::WindowsError)
            }),
            Box::new(move |e, c| {
                e?;
                let _ = c_tx.send(c);
                Ok(())
            }),
        )
        .unwrap();
        let controller = c_rx.recv().unwrap().unwrap();
        // SAFETY: Our own controller, on its thread.
        let web = unsafe {
            controller.SetBounds(RECT { left: 0, top: 0, right: size.0, bottom: size.1 }).unwrap();
            controller.SetIsVisible(true).unwrap();
            let web = controller.CoreWebView2().unwrap();
            let mut token = 0;
            web.add_WebMessageReceived(
                &WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
                    let mut text = PWSTR::null();
                    if let Some(a) = args {
                        a.WebMessageAsJson(&mut text)?;
                    }
                    if let Ok(slot) = CoTaskMemPWSTR::from(text).to_string().parse() {
                        // The message loop takes it up right after this handler.
                        let _ = tx.send(Ui::Drawn(slot));
                    }
                    Ok(())
                })),
                &mut token,
            )
            .unwrap();
            let (done_tx, done) = channel();
            web.add_NavigationCompleted(
                &NavigationCompletedEventHandler::create(Box::new(move |_, _| {
                    let _ = done_tx.send(());
                    Ok(())
                })),
                &mut token,
            )
            .unwrap();
            web.Navigate(&HSTRING::from(url)).unwrap();
            webview2_com::wait_with_pump(done).unwrap();
            web
        };
        Self { hwnd, controller, web, size, thumbnail: None }
    }

    fn eval(&self, js: &str, reply: Reply) {
        let args = json!({ "expression": js, "userGesture": true, "awaitPromise": true, "returnByValue": true });
        let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |e, answer| {
            let _ = reply.send(e.map(|()| answer).map_err(|e| e.to_string()));
            Ok(())
        }));
        // SAFETY: Our own web view, on its thread.
        let _ = unsafe {
            self.web.CallDevToolsProtocolMethod(w!("Runtime.evaluate"), &HSTRING::from(args.to_string()), &handler)
        };
    }
}

/// Where the app parks a page window: the pointer can never be inside it.
pub fn left_of_all_displays(width: i32) -> (i32, i32) {
    // SAFETY: No arguments that could be wrong.
    unsafe { (GetSystemMetrics(SM_XVIRTUALSCREEN) - width - 100, GetSystemMetrics(SM_YVIRTUALSCREEN)) }
}

pub fn set_title(hwnd: isize, title: &str) {
    // SAFETY: A stale handle only fails.
    let _ = unsafe { SetWindowTextW(HWND(hwnd as *mut _), &HSTRING::from(title)) };
}

/// Colour of the display itself, as a person sees it.
pub fn screen_pixel(x: i32, y: i32) -> [u8; 3] {
    // SAFETY: The device context of the display, given back.
    let c = unsafe {
        let dc = GetDC(None);
        let c = GetPixel(dc, x, y).0;
        ReleaseDC(None, dc);
        c
    };
    [c as u8, (c >> 8) as u8, (c >> 16) as u8]
}

/// Every visible window of these processes: its process, handle, title, class and place.
fn windows_of(pids: &[u32]) -> Vec<(u32, isize, String, String, RECT)> {
    unsafe extern "system" fn each(hwnd: HWND, list: LPARAM) -> BOOL {
        // SAFETY: `list` is the vector below, alive for the whole enumeration.
        unsafe { (*(list.0 as *mut Vec<HWND>)).push(hwnd) };
        true.into()
    }
    let mut all: Vec<HWND> = Vec::new();
    // SAFETY: The callback only runs inside this call.
    let _ = unsafe { EnumWindows(Some(each), LPARAM(&raw mut all as isize)) };
    all.into_iter()
        .filter_map(|hwnd| {
            let (mut pid, mut r) = (0, RECT::default());
            let (mut title, mut class) = ([0u16; 200], [0u16; 200]);
            // SAFETY: Out pointers of this frame; a stale handle only fails. The title is read
            // without asking the window, which may be busy.
            let (n, c) = unsafe {
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
                let _ = GetWindowRect(hwnd, &mut r);
                if !IsWindowVisible(hwnd).as_bool() || !pids.contains(&pid) {
                    return None;
                }
                (InternalGetWindowText(hwnd, &mut title), GetClassNameW(hwnd, &mut class))
            };
            let text = |b: &[u16], n: i32| String::from_utf16_lossy(&b[..n as usize]);
            Some((pid, hwnd.0 as isize, text(&title, n), text(&class, c), r))
        })
        .collect()
}

/// Every visible window of this program and its browser: a picker or a "sharing" bar is one.
pub fn our_windows() -> Vec<Value> {
    windows_of(&tree(&processes(), std::process::id()))
        .into_iter()
        .map(|(_, _, title, class, r)| {
            json!({ "title": title, "class": class, "place": [r.left, r.top, r.right, r.bottom] })
        })
        .collect()
}

/// The largest visible window of a process whose title begins like this, and its size.
pub fn largest_window(pid: u32, title: &str) -> Option<(isize, (i32, i32))> {
    windows_of(&[pid])
        .into_iter()
        .filter(|w| w.2.starts_with(title))
        .map(|(_, hwnd, _, _, r)| (hwnd, (r.right - r.left, r.bottom - r.top)))
        .max_by_key(|(_, (w, h))| w * h)
}
