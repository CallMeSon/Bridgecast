//! Window capture on Windows: Windows Graphics Capture (WGC) of a window HWND into BGRA frames,
//! plus the helpers the PowerPoint preview needs. The prototype's benchmark candidates
//! (WebView2 `CapturePreview`, direct Rust slide render, frame-number analysis) were removed;
//! see `docs/migration/prototype/REPORT.md` for their results.

#[cfg(windows)]
pub mod win {
    use std::ffi::c_void;
    use std::sync::mpsc;
    use std::time::Duration;
    use windows::Foundation::TypedEventHandler;
    use windows::Graphics::Capture::{
        Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession,
    };
    use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
    use windows::Graphics::DirectX::DirectXPixelFormat;
    use windows::Graphics::SizeInt32;
    use windows::Win32::Foundation::{HMODULE, HWND, RECT};
    use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
    use windows::Win32::Graphics::Direct3D11::{
        D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAP_READ,
        D3D11_MAPPED_SUBRESOURCE, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
        D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D,
    };
    use windows::Win32::Graphics::Dwm::{
        DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DwmSetWindowAttribute,
    };
    use windows::Win32::Graphics::Dxgi::IDXGIDevice;
    use windows::Win32::System::Com::{CLSCTX_ALL, CoCreateInstance};
    use windows::Win32::System::WinRT::Direct3D11::{
        CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess,
    };
    use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
    use windows::Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize};
    use windows::Win32::UI::Shell::{ITaskbarList, TaskbarList};
    use windows::Win32::UI::WindowsAndMessaging::{
        GWL_EXSTYLE, GetWindowLongPtrW, GetWindowRect, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOSIZE, SetWindowLongPtrW, SetWindowPos, WS_EX_APPWINDOW, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
    };
    use windows::core::Interface;
    /// Marks an off-screen output window non-activating and taskbar-free so it never steals focus.
    pub fn make_non_activating(hwnd_raw: isize) {
        let hwnd = HWND(hwnd_raw as *mut c_void);
        // SAFETY: Valid HWND from Tauri window.
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let want = ex | (WS_EX_NOACTIVATE.0 as isize) | (WS_EX_TOOLWINDOW.0 as isize);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, want);
        }
    }

    /// Puts `own_raw` directly below `other_raw` (`placeBelow` in `src/main/slideshow/win-zorder.ts`).
    /// Refused unless `other_raw` is still topmost, so our output window never stops being topmost.
    pub fn place_below(own_raw: isize, other_raw: isize) -> bool {
        if own_raw == 0 || other_raw == 0 {
            return false;
        }
        let own = HWND(own_raw as *mut c_void);
        let other = HWND(other_raw as *mut c_void);
        // SAFETY: Valid HWNDs checked for non-zero; SetWindowPos handles stale HWNDs safely.
        unsafe {
            let ex = GetWindowLongPtrW(other, GWL_EXSTYLE);
            if (ex & (WS_EX_TOPMOST.0 as isize)) == 0 {
                return false;
            }
            SetWindowPos(
                own,
                Some(other),
                0,
                0,
                0,
                0,
                SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE,
            )
            .is_ok()
        }
    }

    /// Puts `own_raw` back at the top of the topmost Z order without taking focus.
    pub fn bring_topmost(own_raw: isize) {
        if own_raw == 0 {
            return;
        }
        let own = HWND(own_raw as *mut c_void);
        // SAFETY: Valid HWND checked for non-zero; SetWindowPos handles stale HWNDs safely.
        unsafe {
            let _ = SetWindowPos(
                own,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE,
            );
        }
    }

    /// Square corners like Electron's frameless outputs: Windows 11 rounds an undecorated window
    /// unless told not to, and a rounded corner shows the desktop in the picture's corner.
    pub fn make_square(hwnd_raw: isize) {
        let hwnd = HWND(hwnd_raw as *mut c_void);
        let pref = DWMWCP_DONOTROUND;
        // SAFETY: Valid HWND from a Tauri window; the attribute value outlives the call.
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                (&raw const pref).cast(),
                std::mem::size_of_val(&pref) as u32,
            );
        }
    }

    /// Older Windows (seen on builds 20348 and 26100, not on 26200) refuses to capture a window
    /// that `ITaskbarList::DeleteTab` took off the taskbar, and one with `WS_EX_NOACTIVATE` or
    /// `WS_EX_TOOLWINDOW` but without `WS_EX_APPWINDOW`. Every window we capture is one of these.
    /// The caller takes the taskbar button away again once the capture runs, which it survives.
    fn allow_capture(hwnd: HWND) {
        // SAFETY: Valid window HWND; it may belong to one of our helper processes.
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex | (WS_EX_APPWINDOW.0 as isize));
        }
        set_taskbar_button(hwnd, true);
    }

    fn set_taskbar_button(hwnd: HWND, on: bool) {
        // SAFETY: COM is initialized on this thread by `WgcSession::start`; valid window HWND.
        let done = unsafe {
            CoCreateInstance::<_, ITaskbarList>(&TaskbarList, None, CLSCTX_ALL).and_then(|list| {
                list.HrInit()?;
                if on {
                    list.AddTab(hwnd)
                } else {
                    list.DeleteTab(hwnd)
                }
            })
        };
        if let Err(e) = done {
            eprintln!("[capture] taskbar button {on}: {e}");
        }
    }

    pub struct WgcSession {
        device: ID3D11Device,
        d3d_device: IDirect3DDevice,
        context: ID3D11DeviceContext,
        hwnd: HWND,
        item: GraphicsCaptureItem,
        /// The size of the window that `running` captures.
        size: SizeInt32,
        running: Running,
        staging: Option<(u32, u32, ID3D11Texture2D)>,
    }

    /// `None` for a window that is gone or has no size.
    fn window_size(hwnd: HWND) -> Option<SizeInt32> {
        let mut r = RECT::default();
        // SAFETY: Valid out pointer; a window that is gone is an error.
        unsafe { GetWindowRect(hwnd, &mut r) }.ok()?;
        let (width, height) = (r.right - r.left, r.bottom - r.top);
        (width > 0 && height > 0).then_some(SizeInt32 {
            Width: width,
            Height: height,
        })
    }

    /// The capture at one window size.
    struct Running {
        pool: Direct3D11CaptureFramePool,
        session: GraphicsCaptureSession,
        rx: mpsc::Receiver<()>,
    }

    impl Running {
        /// Begins with a picture, also of a still window.
        fn start(
            d3d_device: &IDirect3DDevice,
            item: &GraphicsCaptureItem,
            size: SizeInt32,
        ) -> Result<Self, String> {
            let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
                d3d_device,
                DirectXPixelFormat::B8G8R8A8UIntNormalized,
                2,
                size,
            )
            .map_err(|e| format!("CreateFreeThreaded failed: {e}"))?;

            let (tx, rx) = mpsc::channel::<()>();
            let handler = TypedEventHandler::new(move |_, _| {
                let _ = tx.send(());
                Ok(())
            });
            pool.FrameArrived(&handler)
                .map_err(|e| format!("FrameArrived subscribe failed: {e}"))?;

            let session = pool
                .CreateCaptureSession(item)
                .map_err(|e| format!("CreateCaptureSession failed: {e}"))?;
            let _ = session.SetIsCursorCaptureEnabled(false);
            let _ = session.SetIsBorderRequired(false);
            session
                .StartCapture()
                .map_err(|e| format!("StartCapture failed: {e}"))?;
            Ok(Self { pool, session, rx })
        }
    }

    impl Drop for Running {
        fn drop(&mut self) {
            let _ = self.session.Close();
            let _ = self.pool.Close();
        }
    }

    impl WgcSession {
        pub fn start(hwnd_raw: isize) -> Result<Self, String> {
            // SAFETY: WinRT MTA init is idempotent per thread (ignore S_FALSE / RPC_E_CHANGED_MODE).
            unsafe {
                let _ = RoInitialize(RO_INIT_MULTITHREADED);
            }
            let mut device: Option<ID3D11Device> = None;
            let mut context: Option<ID3D11DeviceContext> = None;
            // SAFETY: Standard D3D11 hardware device creation with BGRA support.
            unsafe {
                D3D11CreateDevice(
                    None,
                    D3D_DRIVER_TYPE_HARDWARE,
                    HMODULE::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                    None,
                    D3D11_SDK_VERSION,
                    Some(&mut device),
                    None,
                    Some(&mut context),
                )
                .map_err(|e| format!("D3D11CreateDevice failed: {e}"))?;
            }
            let device = device.ok_or_else(|| "D3D11 device is null".to_string())?;
            let context = context.ok_or_else(|| "D3D11 context is null".to_string())?;
            let dxgi: IDXGIDevice = device
                .cast()
                .map_err(|e| format!("IDXGIDevice cast failed: {e}"))?;
            // SAFETY: Valid IDXGIDevice.
            let inspectable = unsafe {
                CreateDirect3D11DeviceFromDXGIDevice(&dxgi)
                    .map_err(|e| format!("CreateDirect3D11DeviceFromDXGIDevice failed: {e}"))?
            };
            let d3d_device: IDirect3DDevice = inspectable
                .cast()
                .map_err(|e| format!("IDirect3DDevice cast failed: {e}"))?;

            let interop = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()
                .map_err(|e| format!("IGraphicsCaptureItemInterop factory failed: {e}"))?;
            let hwnd = HWND(hwnd_raw as *mut c_void);
            let mut refused = false;
            // SAFETY: Valid window HWND.
            let item: GraphicsCaptureItem = unsafe {
                interop
                    .CreateForWindow(hwnd)
                    .or_else(|_| {
                        refused = true;
                        allow_capture(hwnd);
                        interop.CreateForWindow(hwnd)
                    })
                    .map_err(|e| format!("CreateForWindow({hwnd_raw}) failed: {e}"))?
            };
            // Not the size WGC tells: build 20348 gives none for a window off every display.
            let size = window_size(hwnd).ok_or("the window has no size")?;
            let running = Running::start(&d3d_device, &item, size)?;
            if refused {
                set_taskbar_button(hwnd, false);
            }

            Ok(Self {
                device,
                d3d_device,
                context,
                hwnd,
                item,
                size,
                running,
                staging: None,
            })
        }

        /// `next_picture` as a BGRA copy: width, height, bytes.
        pub fn next_frame(&mut self, timeout: Duration) -> Result<Option<(usize, usize, Vec<u8>)>, String> {
            self.next_picture(timeout, |p| {
                let mut bgra = vec![0u8; p.bytes()];
                // SAFETY: The Vec has the picture's size.
                unsafe { p.copy_to(bgra.as_mut_ptr()) };
                (p.width, p.height, bgra)
            })
        }

        /// Waits up to `timeout` for the next WGC frame and shows it to `take`.
        /// `None` also when the window changed size: the next frame is whole.
        pub fn next_picture<T>(
            &mut self,
            timeout: Duration,
            take: impl FnOnce(&Picture) -> T,
        ) -> Result<Option<T>, String> {
            // Drain any queued notification or wait for one.
            let Running { pool, rx, .. } = &self.running;
            if rx.try_recv().is_err() && rx.recv_timeout(timeout).is_err() {
                // A reset graphics driver ends the capture without another word.
                // SAFETY: Valid D3D11 device.
                return unsafe { self.device.GetDeviceRemovedReason() }
                    .map(|()| None)
                    .map_err(|e| format!("the graphics device is gone: {e}"));
            }
            while rx.try_recv().is_ok() {}
            let mut frame = match pool.TryGetNextFrame() {
                Ok(f) => f,
                Err(_) => return Ok(None),
            };
            // The pool gives its oldest picture first. A newer one left in it would stay there: no
            // notification comes once the window stops changing.
            while let Ok(newer) = pool.TryGetNextFrame() {
                let _ = frame.Close();
                frame = newer;
            }
            // The pool's textures keep their size: a smaller window leaves old pixels beside its
            // picture and a larger one is cut (#225). The window is asked, as `ContentSize` still
            // has the old size in the first frame after a change. The capture starts again, as
            // the pool's `Recreate` brings no picture of a window that is still by now.
            if let Some(size) = window_size(self.hwnd)
                && size != self.size
            {
                let _ = frame.Close();
                self.running = Running::start(&self.d3d_device, &self.item, size)?;
                self.size = size;
                return Ok(None);
            }
            let surface = frame
                .Surface()
                .map_err(|e| format!("frame.Surface failed: {e}"))?;
            let access: IDirect3DDxgiInterfaceAccess = surface
                .cast()
                .map_err(|e| format!("IDirect3DDxgiInterfaceAccess cast failed: {e}"))?;
            // SAFETY: `access` wraps a D3D11 texture from our WGC frame pool.
            let tex: ID3D11Texture2D = unsafe {
                access
                    .GetInterface()
                    .map_err(|e| format!("GetInterface(ID3D11Texture2D) failed: {e}"))?
            };
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            // SAFETY: Valid texture pointer.
            unsafe { tex.GetDesc(&mut desc) };
            let w = desc.Width;
            let h = desc.Height;

            let need_new = self
                .staging
                .as_ref()
                .is_none_or(|(sw, sh, _)| *sw != w || *sh != h);
            if need_new {
                let mut sdesc = desc;
                sdesc.Usage = D3D11_USAGE_STAGING;
                sdesc.BindFlags = 0;
                sdesc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                sdesc.MiscFlags = 0;
                let mut stg: Option<ID3D11Texture2D> = None;
                // SAFETY: Valid D3D11 device and staging desc.
                unsafe {
                    self.device
                        .CreateTexture2D(&sdesc, None, Some(&mut stg))
                        .map_err(|e| format!("CreateTexture2D staging failed: {e}"))?;
                }
                let stg = stg.ok_or_else(|| "staging texture null".to_string())?;
                self.staging = Some((w, h, stg));
            }

            let (_, _, stg) = self.staging.as_ref().ok_or("no staging texture")?;
            // SAFETY: Both textures are valid and share dimensions/format; the picture stays mapped
            // while `take` looks at it.
            let taken = unsafe {
                self.context.CopyResource(stg, &tex);
                let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
                self.context
                    .Map(stg, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                    .map_err(|e| format!("D3D11 Map failed: {e}"))?;
                let taken = take(&Picture {
                    width: w as usize,
                    height: h as usize,
                    pitch: mapped.RowPitch as usize,
                    at: mapped.pData.cast(),
                });
                self.context.Unmap(stg, 0);
                taken
            };
            let _ = frame.Close();
            Ok(Some(taken))
        }
    }

    /// A captured picture (BGRA) where the graphics driver has it; its rows may be padded.
    pub struct Picture {
        pub width: usize,
        pub height: usize,
        pitch: usize,
        at: *const u8,
    }

    impl Picture {
        pub fn bytes(&self) -> usize {
            self.width * self.height * 4
        }

        /// Copies the rows without their padding.
        ///
        /// # Safety
        /// `to` has room for `bytes()`.
        pub unsafe fn copy_to(&self, to: *mut u8) {
            let row = self.width * 4;
            for y in 0..self.height {
                // SAFETY: `at` has `height` rows of `pitch` bytes, `pitch` >= `row`.
                unsafe { std::ptr::copy_nonoverlapping(self.at.add(y * self.pitch), to.add(y * row), row) };
            }
        }
    }
}

/// The windows the capture tests look at: off every display, without focus, drawn through a swap
/// chain as WebView2 draws.
#[cfg(all(test, windows))]
pub(crate) mod test_window {
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::{HMODULE, HWND, RECT};
    use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
    use windows::Win32::Graphics::Direct3D11::{
        D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_SDK_VERSION, D3D11CreateDevice, ID3D11Device,
        ID3D11DeviceContext, ID3D11RenderTargetView, ID3D11Texture2D,
    };
    use windows::Win32::Graphics::Dwm::{
        DWM_THUMBNAIL_PROPERTIES, DWM_TNP_RECTDESTINATION, DWM_TNP_VISIBLE, DwmRegisterThumbnail,
        DwmUpdateThumbnailProperties,
    };
    use windows::Win32::Graphics::Dxgi::Common::{
        DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_FORMAT_UNKNOWN, DXGI_SAMPLE_DESC,
    };
    use windows::Win32::Graphics::Dxgi::{
        DXGI_PRESENT, DXGI_SWAP_CHAIN_DESC1, DXGI_SWAP_CHAIN_FLAG,
        DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL, DXGI_USAGE_RENDER_TARGET_OUTPUT, IDXGIDevice,
        IDXGIFactory2, IDXGISwapChain1,
    };
    use windows::Win32::System::Com::{
        CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
    };
    use windows::Win32::UI::Shell::{ITaskbarList, TaskbarList};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, DispatchMessageW, MSG, PM_REMOVE, PeekMessageW,
        SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOZORDER, SetWindowPos, ShowWindow,
        WINDOW_EX_STYLE, WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP,
    };
    use windows::core::{Interface, w};

    pub const WIDTH: i32 = 320;
    pub const HEIGHT: i32 = 180;

    pub struct TestWindow {
        pub hwnd: isize,
        windows: Vec<HWND>,
        chain: IDXGISwapChain1,
        device: ID3D11Device,
        context: ID3D11DeviceContext,
        /// `None` only while the swap chain changes size.
        view: Option<ID3D11RenderTargetView>,
    }

    fn popup(style: WINDOW_EX_STYLE) -> HWND {
        // SAFETY: Plain window creation; the window belongs to this thread.
        unsafe {
            let hwnd = CreateWindowExW(
                style,
                w!("STATIC"),
                w!("Bridgecast capture test"),
                WS_POPUP,
                -32000,
                -32000,
                WIDTH,
                HEIGHT,
                None,
                None,
                None,
                None,
            )
            .unwrap();
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            hwnd
        }
    }

    /// Sleeps like a window's thread: a capture that starts on another thread waits for it.
    pub fn rest(time: Duration) {
        let begin = Instant::now();
        loop {
            let mut msg = MSG::default();
            // SAFETY: Plain message loop of this thread.
            unsafe {
                while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                    DispatchMessageW(&msg);
                }
            }
            if begin.elapsed() >= time {
                return;
            }
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    impl TestWindow {
        pub fn network_output() -> Self {
            let window = Self::new(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_APPWINDOW);
            remove_taskbar_button(window.windows[0]);
            window
        }

        pub fn web_page() -> Self {
            let window = Self::new(WS_EX_NOACTIVATE);
            remove_taskbar_button(window.windows[0]);
            window
        }

        /// The show's window seen through a DWM thumbnail in a second window, as `ppt-bridge` does.
        pub fn powerpoint_mirror() -> Self {
            let mut window = Self::new(WINDOW_EX_STYLE(0));
            let mirror = popup(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE);
            // SAFETY: Both windows are ours; the properties outlive the call.
            unsafe {
                let thumbnail = DwmRegisterThumbnail(mirror, window.windows[0]).unwrap();
                DwmUpdateThumbnailProperties(
                    thumbnail,
                    &DWM_THUMBNAIL_PROPERTIES {
                        dwFlags: DWM_TNP_RECTDESTINATION | DWM_TNP_VISIBLE,
                        rcDestination: RECT {
                            left: 0,
                            top: 0,
                            right: WIDTH,
                            bottom: HEIGHT,
                        },
                        fVisible: true.into(),
                        ..Default::default()
                    },
                )
                .unwrap();
            }
            window.hwnd = mirror.0 as isize;
            window.windows.push(mirror);
            window
        }

        fn new(style: WINDOW_EX_STYLE) -> Self {
            let hwnd = popup(style);
            // SAFETY: Plain device and swap chain creation; every object outlives its use.
            unsafe {
                let (mut device, mut context) = (None, None);
                D3D11CreateDevice(
                    None,
                    D3D_DRIVER_TYPE_HARDWARE,
                    HMODULE::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                    None,
                    D3D11_SDK_VERSION,
                    Some(&mut device),
                    None,
                    Some(&mut context),
                )
                .unwrap();
                let (device, context) = (device.unwrap(), context.unwrap());
                let dxgi: IDXGIDevice = device.cast().unwrap();
                let factory: IDXGIFactory2 = dxgi.GetAdapter().unwrap().GetParent().unwrap();
                let desc = DXGI_SWAP_CHAIN_DESC1 {
                    Width: WIDTH as u32,
                    Height: HEIGHT as u32,
                    Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    SampleDesc: DXGI_SAMPLE_DESC {
                        Count: 1,
                        Quality: 0,
                    },
                    BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
                    BufferCount: 2,
                    SwapEffect: DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL,
                    ..Default::default()
                };
                let chain = factory
                    .CreateSwapChainForHwnd(&device, hwnd, &desc, None, None)
                    .unwrap();
                let mut window = Self {
                    hwnd: hwnd.0 as isize,
                    windows: vec![hwnd],
                    chain,
                    device,
                    context,
                    view: None,
                };
                window.draw_on_chain();
                window.paint(255);
                window
            }
        }

        fn draw_on_chain(&mut self) {
            // SAFETY: The device and the swap chain belong to this window.
            unsafe {
                let picture: ID3D11Texture2D = self.chain.GetBuffer(0).unwrap();
                self.device
                    .CreateRenderTargetView(&picture, None, Some(&mut self.view))
                    .unwrap();
            }
        }

        /// The window first, then its content, as the web helper does.
        pub fn resize(&mut self, width: i32, height: i32) {
            // A swap chain changes size only when nothing holds its pictures.
            self.view = None;
            // SAFETY: The window and the swap chain belong to this thread.
            unsafe {
                SetWindowPos(
                    self.windows[0],
                    None,
                    0,
                    0,
                    width,
                    height,
                    SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE,
                )
                .unwrap();
                self.chain
                    .ResizeBuffers(
                        0,
                        width as u32,
                        height as u32,
                        DXGI_FORMAT_UNKNOWN,
                        DXGI_SWAP_CHAIN_FLAG(0),
                    )
                    .unwrap();
            }
            self.draw_on_chain();
        }

        /// Fills the window with one grey.
        pub fn paint(&self, level: u8) {
            let grey = f32::from(level) / 255.0;
            // SAFETY: The view and the swap chain belong to this window.
            unsafe {
                self.context
                    .ClearRenderTargetView(self.view.as_ref().unwrap(), &[grey, grey, grey, 1.0]);
                self.chain.Present(0, DXGI_PRESENT(0)).unwrap();
            }
        }

        /// Changes the window quickly a few times and stops, again and again: `seen` (the grey the
        /// user of the capture has now) must end on the last picture every time, and stay there.
        pub fn assert_newest_picture_wins(&self, name: &str, seen: impl Fn() -> Option<u8>) {
            const BURSTS: usize = 40;
            const LIMIT: Duration = Duration::from_millis(200);
            const GAPS_MS: [u64; 5] = [16, 1, 33, 8, 20];
            let shows = |level: u8| seen().is_some_and(|s| s.abs_diff(level) <= 8);
            let wait = |level: u8, limit: Duration| {
                let begin = Instant::now();
                while begin.elapsed() < limit {
                    if shows(level) {
                        return Some(begin.elapsed());
                    }
                    rest(Duration::from_millis(1));
                }
                None
            };
            assert!(
                wait(255, Duration::from_secs(5)).is_some(),
                "{name}: no first picture"
            );
            let mut step = 0;
            let (mut old, mut late, mut slowest) = (0, 0, Duration::ZERO);
            for burst in 0..BURSTS {
                let mut level = 0;
                // At most seven changes over eight greys: the last one is new in every burst.
                for change in 0..2 + burst % 6 {
                    if change > 0 {
                        let gap = GAPS_MS[(burst + change) % GAPS_MS.len()];
                        rest(Duration::from_millis(gap));
                    }
                    step += 1;
                    level = 20 + 30 * (step % 8) as u8;
                    self.paint(level);
                }
                match wait(level, Duration::from_secs(1)) {
                    Some(took) => {
                        slowest = slowest.max(took);
                        late += usize::from(took > LIMIT);
                        rest(Duration::from_millis(50));
                        old += usize::from(!shows(level));
                    }
                    None => old += 1,
                }
            }
            let result = format!(
                "{name}: {old} of {BURSTS} bursts ended on an old picture, {late} came after \
                 {LIMIT:?}, slowest {slowest:?}"
            );
            println!("{result}");
            assert!(old == 0 && late == 0, "{result}");
        }
    }

    impl Drop for TestWindow {
        fn drop(&mut self) {
            for hwnd in &self.windows {
                // SAFETY: The windows belong to this thread.
                let _ = unsafe { DestroyWindow(*hwnd) };
            }
        }
    }

    fn remove_taskbar_button(hwnd: HWND) {
        // SAFETY: COM is initialized on this thread first; valid window HWND.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let list: ITaskbarList = CoCreateInstance(&TaskbarList, None, CLSCTX_ALL).unwrap();
            list.HrInit().unwrap();
            list.DeleteTab(hwnd).unwrap();
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::test_window::{HEIGHT, TestWindow, WIDTH, rest};
    use super::win::WgcSession;
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    fn centre(w: usize, h: usize, bgra: &[u8]) -> u8 {
        bgra[(h / 2 * w + w / 2) * 4]
    }

    /// A refused window is tried again, as every caller in the app does: the taskbar can take a
    /// moment to know the window that `allow_capture` gives it.
    fn start(name: &str, hwnd: isize) -> WgcSession {
        let begin = Instant::now();
        loop {
            match WgcSession::start(hwnd) {
                Ok(session) => return session,
                Err(e) => assert!(
                    begin.elapsed() < Duration::from_secs(5),
                    "{name}: the capture does not start: {e}"
                ),
            }
            rest(Duration::from_millis(100));
        }
    }

    /// The windows we capture, off every display and without focus. Windows builds 20348 and
    /// 26100 refused all three, and the network output stayed black.
    #[test]
    fn a_hidden_output_window_gives_its_picture() {
        let white = Some((WIDTH as usize, HEIGHT as usize, 255));
        for (name, window) in [
            ("network output", TestWindow::network_output()),
            ("web page", TestWindow::web_page()),
            ("PowerPoint mirror", TestWindow::powerpoint_mirror()),
        ] {
            let mut session = start(name, window.hwnd);
            let begin = Instant::now();
            let mut seen = None;
            while begin.elapsed() < Duration::from_secs(5) && seen != white {
                if let Some((w, h, bgra)) =
                    session.next_frame(Duration::from_millis(100)).unwrap()
                {
                    seen = Some((w, h, centre(w, h, &bgra)));
                }
            }
            assert_eq!(seen, white, "{name}");
        }
    }

    /// A page follows the Canvas (#225): the picture has the window's new size, without a strip of
    /// the old one, also when the window is still by the time the capture looks at it.
    #[test]
    fn the_picture_follows_a_window_that_changes_size() {
        let mut faults = Vec::new();
        for (name, mut window) in [
            ("network output", TestWindow::network_output()),
            ("web page", TestWindow::web_page()),
        ] {
            let mut session = start(name, window.hwnd);
            for (width, height, level) in
                [(240, 180, 60), (400, 220, 120), (WIDTH, HEIGHT, 200), (240, 100, 30)]
            {
                window.resize(width, height);
                window.paint(level);
                rest(Duration::from_millis(100));
                // The size, the darkest and the brightest pixel.
                let want = (width as usize, height as usize, level, level);
                let mut seen = Vec::new();
                let begin = Instant::now();
                while begin.elapsed() < Duration::from_secs(2) && seen.last() != Some(&want) {
                    if let Some((w, h, bgra)) =
                        session.next_frame(Duration::from_millis(100)).unwrap()
                    {
                        let grey = || bgra.chunks_exact(4).map(|p| p[0]);
                        seen.push((w, h, grey().min().unwrap(), grey().max().unwrap()));
                    }
                }
                println!("{name}: {want:?} after {:?}: {seen:?}", begin.elapsed());
                // Only whole pictures on the way, and the right one at the end.
                if seen.last() != Some(&want) || seen.iter().any(|(_, _, low, high)| low != high) {
                    faults.push(format!("{name}: wanted {want:?}, got {seen:?}"));
                }
            }
        }
        assert!(faults.is_empty(), "{}", faults.join("\n"));
    }

    /// The network output takes a picture as often as its frame rate asks for.
    #[test]
    fn the_network_capture_ends_on_the_newest_picture() {
        let window = TestWindow::network_output();
        let hwnd = window.hwnd;
        let seen = Arc::new(Mutex::new(None));
        let sink = Arc::clone(&seen);
        std::thread::spawn(move || {
            let mut session = start("network output", hwnd);
            // Ends with the test, which holds the other one.
            while Arc::strong_count(&sink) > 1 {
                if let Some((w, h, bgra)) =
                    session.next_frame(Duration::from_millis(33)).unwrap()
                {
                    *sink.lock().unwrap() = Some(centre(w, h, &bgra));
                }
            }
        });
        window.assert_newest_picture_wins("network output", || *seen.lock().unwrap());
    }
}
