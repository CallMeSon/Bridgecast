//! Window capture on Windows: Windows Graphics Capture (WGC) of a window HWND into BGRA frames,
//! plus the helpers the PowerPoint preview needs. The prototype's benchmark candidates
//! (WebView2 `CapturePreview`, direct Rust slide render, frame-number analysis) were removed;
//! see `docs/migration/prototype/REPORT.md` for their results.

#[cfg(windows)]
pub mod win {
    use std::ffi::c_void;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};
    use windows::Foundation::TypedEventHandler;
    use windows::Graphics::Capture::{
        Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession,
    };
    use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
    use windows::Graphics::DirectX::DirectXPixelFormat;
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
        context: ID3D11DeviceContext,
        pool: Direct3D11CaptureFramePool,
        _session: GraphicsCaptureSession,
        _item: GraphicsCaptureItem,
        rx: mpsc::Receiver<()>,
        staging: Option<(u32, u32, ID3D11Texture2D)>,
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
            let mut size = item.Size().map_err(|e| format!("item.Size failed: {e}"))?;
            if size.Width <= 0 || size.Height <= 0 {
                // Windows build 20348 gives no size for a window that is off every display.
                let mut r = RECT::default();
                // SAFETY: Valid window HWND and out pointer.
                unsafe { GetWindowRect(hwnd, &mut r) }
                    .map_err(|e| format!("GetWindowRect failed: {e}"))?;
                size.Width = r.right - r.left;
                size.Height = r.bottom - r.top;
            }
            if size.Width <= 0 || size.Height <= 0 {
                return Err(format!("invalid capture size {}x{}", size.Width, size.Height));
            }
            let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
                &d3d_device,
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
                .CreateCaptureSession(&item)
                .map_err(|e| format!("CreateCaptureSession failed: {e}"))?;
            let _ = session.SetIsCursorCaptureEnabled(false);
            let _ = session.SetIsBorderRequired(false);
            session
                .StartCapture()
                .map_err(|e| format!("StartCapture failed: {e}"))?;
            if refused {
                set_taskbar_button(hwnd, false);
            }

            Ok(Self {
                device,
                context,
                pool,
                _session: session,
                _item: item,
                rx,
                staging: None,
            })
        }

        /// Waits up to `timeout` for the next WGC frame and copies it into a tightly-packed BGRA Vec.
        pub fn next_frame(&mut self, timeout: Duration) -> Result<Option<(usize, usize, Vec<u8>, f64)>, String> {
            // Drain any queued notification or wait for one.
            if self.rx.try_recv().is_err() && self.rx.recv_timeout(timeout).is_err() {
                // A reset graphics driver ends the capture without another word.
                // SAFETY: Valid D3D11 device.
                return unsafe { self.device.GetDeviceRemovedReason() }
                    .map(|()| None)
                    .map_err(|e| format!("the graphics device is gone: {e}"));
            }
            while self.rx.try_recv().is_ok() {}
            let t0 = Instant::now();
            let frame = match self.pool.TryGetNextFrame() {
                Ok(f) => f,
                Err(_) => return Ok(None),
            };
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
            let row_bytes = (w as usize) * 4;
            let mut bgra = vec![0u8; row_bytes * (h as usize)];
            // SAFETY: Both textures are valid and share dimensions/format.
            unsafe {
                self.context.CopyResource(stg, &tex);
                let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
                self.context
                    .Map(stg, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                    .map_err(|e| format!("D3D11 Map failed: {e}"))?;
                let src_base = mapped.pData.cast::<u8>();
                let pitch = mapped.RowPitch as usize;
                for y in 0..(h as usize) {
                    let src_row = std::slice::from_raw_parts(src_base.add(y * pitch), row_bytes);
                    bgra[y * row_bytes..(y + 1) * row_bytes].copy_from_slice(src_row);
                }
                self.context.Unmap(stg, 0);
            }
            let _ = frame.Close();
            let ms = t0.elapsed().as_secs_f64() * 1000.0;
            Ok(Some((w as usize, h as usize, bgra, ms)))
        }
    }

    impl Drop for WgcSession {
        fn drop(&mut self) {
            let _ = self._session.Close();
            let _ = self.pool.Close();
        }
    }

    pub fn encode_bgra_jpeg(bgra: &[u8], w: u32, h: u32) -> Option<Vec<u8>> {
        let mut rgb = Vec::with_capacity((w as usize) * (h as usize) * 3);
        for px in bgra.chunks_exact(4) {
            rgb.push(px[2]);
            rgb.push(px[1]);
            rgb.push(px[0]);
        }
        let img = image::RgbImage::from_raw(w, h, rgb)?;
        let mut buf = std::io::Cursor::new(Vec::new());
        let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 75);
        enc.encode_image(&img).ok()?;
        Some(buf.into_inner())
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::win::WgcSession;
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::{HMODULE, HWND};
    use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
    use windows::Win32::Graphics::Direct3D11::{
        D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_SDK_VERSION, D3D11CreateDevice, ID3D11Texture2D,
    };
    use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
    use windows::Win32::Graphics::Dxgi::{
        DXGI_PRESENT, DXGI_SWAP_CHAIN_DESC1, DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL,
        DXGI_USAGE_RENDER_TARGET_OUTPUT, IDXGIDevice, IDXGIFactory2, IDXGISwapChain1,
    };
    use windows::Win32::System::Com::{
        CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
    };
    use windows::Win32::UI::Shell::{ITaskbarList, TaskbarList};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, SW_SHOWNOACTIVATE, ShowWindow, WINDOW_EX_STYLE,
        WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP,
    };
    use windows::core::{Interface, w};

    /// A white window off every display, drawn through a swap chain as WebView2 draws.
    fn white_window(style: WINDOW_EX_STYLE) -> (HWND, IDXGISwapChain1) {
        // SAFETY: Plain window, device and swap chain creation; every object outlives its use.
        unsafe {
            let hwnd = CreateWindowExW(
                style,
                w!("STATIC"),
                w!("Bridgecast capture test"),
                WS_POPUP,
                -32000,
                -32000,
                320,
                180,
                None,
                None,
                None,
                None,
            )
            .unwrap();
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
                Width: 320,
                Height: 180,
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
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            let picture: ID3D11Texture2D = chain.GetBuffer(0).unwrap();
            let mut view = None;
            device
                .CreateRenderTargetView(&picture, None, Some(&mut view))
                .unwrap();
            context.ClearRenderTargetView(view.as_ref().unwrap(), &[1.0; 4]);
            chain.Present(0, DXGI_PRESENT(0)).unwrap();
            (hwnd, chain)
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

    /// The windows we capture, off every display and without focus. Windows builds 20348 and
    /// 26100 refused all three, and the network output stayed black.
    #[test]
    fn a_hidden_output_window_gives_its_picture() {
        let hidden = WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
        for (name, style, taskbar_button_removed) in [
            ("network output", hidden | WS_EX_APPWINDOW, true),
            ("web page", WS_EX_NOACTIVATE, true),
            ("PowerPoint mirror", hidden, false),
        ] {
            let (hwnd, _chain) = white_window(style);
            if taskbar_button_removed {
                remove_taskbar_button(hwnd);
            }
            let mut session = WgcSession::start(hwnd.0 as isize)
                .unwrap_or_else(|e| panic!("{name}: the capture does not start: {e}"));
            let begin = Instant::now();
            let mut seen = None;
            while begin.elapsed() < Duration::from_secs(5) && seen != Some((320, 180, 255)) {
                if let Some((w, h, bgra, _)) =
                    session.next_frame(Duration::from_millis(100)).unwrap()
                {
                    seen = Some((w, h, bgra[(h / 2 * w + w / 2) * 4]));
                }
            }
            // SAFETY: The window belongs to this thread.
            unsafe { DestroyWindow(hwnd).unwrap() };
            assert_eq!(seen, Some((320, 180, 255)), "{name}");
        }
    }
}
