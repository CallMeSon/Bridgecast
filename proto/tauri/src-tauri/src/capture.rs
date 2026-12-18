//! OMT/NDI picture capture candidates and frame analysis (16-bit frame-number decoder from
//! issue #109, black-frame detector, and Next-to-picture transition latency measurement).
//!
//! Candidates implemented:
//! 1. `capture_preview`: WebView2 `ICoreWebView2::CapturePreview` (PNG) -> decode to BGRA -> OMT.
//! 2. `wgc`: Windows Graphics Capture of the output WebView2 window HWND (or `ppt-bridge` mirror) -> D3D11 staging readback -> BGRA -> OMT.
//! 3. `rust_render`: Direct slide image rendering/compositing in Rust (no WebView2 roundtrip) -> BGRA -> OMT.

use crate::omt::OmtSender;
use image::ImageFormat;
use serde_json::{Value, json};
use std::path::Path;
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

#[cfg(windows)]
use tauri::WebviewWindow;

/// Decodes the 16-bit top-left frame number (16 blocks of `block_px x block_px`).
/// For 1920x1080 sources `block_px = 32`; for 1280x720 sources fitted 1.5x onto 1920x1080,
/// `block_px = 48`. When `block_px == 0`, tries 32 first then 48.
pub fn decode_frame_number_with_block(
    bgra: &[u8],
    width: usize,
    height: usize,
    block_px: usize,
) -> Option<u16> {
    if block_px == 0 {
        return decode_frame_number_with_block(bgra, width, height, 32)
            .or_else(|| decode_frame_number_with_block(bgra, width, height, 48));
    }
    if width < block_px * 16 || height < block_px || bgra.len() < width * height * 4 {
        return None;
    }
    let mut num: u16 = 0;
    let half = block_px / 2;
    for bit in 0..16usize {
        let cx = bit * block_px + half;
        let cy = half;
        let mut sum: u32 = 0;
        let mut count: u32 = 0;
        for dy in -3isize..=3 {
            for dx in -3isize..=3 {
                let x = (cx as isize + dx) as usize;
                let y = (cy as isize + dy) as usize;
                let off = (y * width + x) * 4;
                let b = u32::from(bgra[off]);
                let g = u32::from(bgra[off + 1]);
                let r = u32::from(bgra[off + 2]);
                let luma = (299 * r + 587 * g + 114 * b) / 1000;
                sum += luma;
                count += 1;
            }
        }
        let avg = sum / count;
        if avg > 175 {
            num |= 1u16 << bit;
        } else if avg >= 80 {
            // Ambiguous gray value: not a valid frame-number block
            return None;
        }
    }
    Some(num)
}

pub fn decode_frame_number(bgra: &[u8], width: usize, height: usize) -> Option<u16> {
    decode_frame_number_with_block(bgra, width, height, 32)
}

/// Stamps the same 16-bit frame number into the top-left 512x32 area of a BGRA buffer
/// (used for the Rust-side compositor throughput test).
pub fn stamp_frame_number(bgra: &mut [u8], width: usize, height: usize, n: u16) {
    if width < 512 || height < 32 {
        return;
    }
    for bit in 0..16usize {
        let on = ((n >> bit) & 1) != 0;
        let v: u8 = if on { 235 } else { 16 };
        let x0 = bit * 32;
        for y in 0..32usize {
            let row = (y * width + x0) * 4;
            for x in 0..32usize {
                let off = row + x * 4;
                bgra[off] = v;
                bgra[off + 1] = v;
                bgra[off + 2] = v;
                bgra[off + 3] = 255;
            }
        }
    }
}

/// Samples an 8x6 grid across the central 80% of the frame (48 BGR triples).
pub fn frame_signature(bgra: &[u8], width: usize, height: usize) -> Vec<[u8; 3]> {
    let mut sig = Vec::with_capacity(48);
    if width < 16 || height < 16 || bgra.len() < width * height * 4 {
        return sig;
    }
    for gy in 0..6usize {
        let y = height / 10 + (gy * (height * 8 / 10)) / 5;
        for gx in 0..8usize {
            let x = width / 10 + (gx * (width * 8 / 10)) / 7;
            let off = (y * width + x) * 4;
            sig.push([bgra[off], bgra[off + 1], bgra[off + 2]]);
        }
    }
    sig
}

pub fn is_black_frame(bgra: &[u8], width: usize, height: usize) -> bool {
    let sig = frame_signature(bgra, width, height);
    if sig.is_empty() {
        return true;
    }
    sig.iter()
        .all(|&[b, g, r]| b < 10 && g < 10 && r < 10)
}

pub fn signature_diff(a: &[[u8; 3]], b: &[[u8; 3]]) -> f64 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let total: u64 = a
        .iter()
        .zip(b.iter())
        .map(|(p, q)| {
            u64::from(p[0].abs_diff(q[0]))
                + u64::from(p[1].abs_diff(q[1]))
                + u64::from(p[2].abs_diff(q[2]))
        })
        .sum();
    total as f64 / (a.len() * 3) as f64
}

pub struct SmoothnessStats {
    pub captured_frames: usize,
    pub unique_frame_numbers: usize,
    pub decoded_frames: usize,
    pub dropped_frames: usize,
    pub late_frames: usize,
    pub black_frames: usize,
    pub fps_captured: f64,
    pub fps_shown: f64,
    pub gap_p95_ms: f64,
    pub gap_max_ms: f64,
    pub capture_ms_median: f64,
    pub omt_sent: usize,
    pub duration_s: f64,
}

impl SmoothnessStats {
    pub fn to_json(&self) -> Value {
        json!({
            "captured_frames": self.captured_frames,
            "decoded_frames": self.decoded_frames,
            "unique_frame_numbers": self.unique_frame_numbers,
            "dropped_frames": self.dropped_frames,
            "late_frames": self.late_frames,
            "black_frames": self.black_frames,
            "fps_captured": (self.fps_captured * 100.0).round() / 100.0,
            "fps_shown": (self.fps_shown * 100.0).round() / 100.0,
            "gap_p95_ms": (self.gap_p95_ms * 100.0).round() / 100.0,
            "gap_max_ms": (self.gap_max_ms * 100.0).round() / 100.0,
            "capture_ms_median": (self.capture_ms_median * 100.0).round() / 100.0,
            "omt_sent": self.omt_sent,
            "duration_s": (self.duration_s * 100.0).round() / 100.0,
        })
    }
}

pub fn summarize_samples(
    samples: &[(Instant, Option<u16>, bool, f64)],
    target_fps: u32,
    omt_sent: usize,
    duration_s: f64,
) -> SmoothnessStats {
    let captured_frames = samples.len();
    let black_frames = samples.iter().filter(|s| s.2).count();
    let decoded_frames = samples.iter().filter(|s| s.1.is_some()).count();

    let mut unique_times: Vec<(Instant, u16)> = Vec::new();
    for &(ts, num_opt, _, _) in samples {
        if let Some(num) = num_opt
            && unique_times.last().is_none_or(|&(_, prev)| prev != num)
        {
            unique_times.push((ts, num));
        }
    }

    let mut dropped_frames = 0usize;
    let mut gaps_ms: Vec<f64> = Vec::new();
    let late_threshold_ms = 1.5 * (1000.0 / f64::from(target_fps.max(1)));
    let mut late_frames = 0usize;

    for pair in unique_times.windows(2) {
        let (t0, n0) = pair[0];
        let (t1, n1) = pair[1];
        let gap = t1.duration_since(t0).as_secs_f64() * 1000.0;
        gaps_ms.push(gap);
        if gap > late_threshold_ms {
            late_frames += 1;
        }
        let delta = n1.wrapping_sub(n0);
        // Ignore loop wraparound (large backward/forward jump > 100 frames)
        if delta > 1 && delta < 100 {
            dropped_frames += (delta - 1) as usize;
        }
    }

    gaps_ms.sort_by(f64::total_cmp);
    let gap_p95_ms = if gaps_ms.is_empty() {
        0.0
    } else {
        let idx = ((gaps_ms.len() as f64 * 0.95).ceil() as usize)
            .saturating_sub(1)
            .min(gaps_ms.len() - 1);
        gaps_ms[idx]
    };
    let gap_max_ms = gaps_ms.last().copied().unwrap_or(0.0);

    let mut cap_times: Vec<f64> = samples.iter().map(|s| s.3).collect();
    cap_times.sort_by(f64::total_cmp);
    let capture_ms_median = if cap_times.is_empty() {
        0.0
    } else {
        cap_times[cap_times.len() / 2]
    };

    let dur = duration_s.max(0.001);
    SmoothnessStats {
        captured_frames,
        unique_frame_numbers: unique_times.len(),
        decoded_frames,
        dropped_frames,
        late_frames,
        black_frames,
        fps_captured: captured_frames as f64 / dur,
        fps_shown: unique_times.len() as f64 / dur,
        gap_p95_ms,
        gap_max_ms,
        capture_ms_median,
        omt_sent,
        duration_s,
    }
}

/// Candidate C: Direct Rust-side slide rendering/compositing into 1920x1080 BGRA + OMT.
pub fn bench_rust_render(
    slide_path: &Path,
    seconds: u64,
    fps: u32,
    omt: Option<&Mutex<Option<OmtSender>>>,
) -> Result<SmoothnessStats, String> {
    let w = 1920usize;
    let h = 1080usize;
    let mut base_bgra = vec![0u8; w * h * 4];

    if slide_path.exists() {
        let img = image::open(slide_path)
            .map_err(|e| format!("failed to open {}: {e}", slide_path.display()))?;
        let resized = img.resize_exact(w as u32, h as u32, image::imageops::FilterType::Triangle);
        let rgba = resized.to_rgba8();
        for (dst, src) in base_bgra.chunks_exact_mut(4).zip(rgba.chunks_exact(4)) {
            dst[0] = src[2];
            dst[1] = src[1];
            dst[2] = src[0];
            dst[3] = src[3];
        }
    } else {
        for px in base_bgra.chunks_exact_mut(4) {
            px[0] = 180;
            px[1] = 120;
            px[2] = 60;
            px[3] = 255;
        }
    }

    let start = Instant::now();
    let deadline = start + Duration::from_secs(seconds);
    let interval = Duration::from_secs_f64(1.0 / f64::from(fps.max(1)));
    let mut samples = Vec::new();
    let mut omt_sent = 0usize;
    let mut frame_no: u16 = 0;

    while Instant::now() < deadline {
        let tick_start = Instant::now();
        let mut frame = base_bgra.clone();
        stamp_frame_number(&mut frame, w, h, frame_no);
        let decoded = decode_frame_number(&frame, w, h);
        let is_black = is_black_frame(&frame, w, h);
        if let Some(omt_lock) = omt
            && let Ok(guard) = omt_lock.lock()
            && let Some(sender) = guard.as_ref()
            && sender.send_bgra(w as u32, h as u32, fps, &frame).is_ok()
        {
            omt_sent += 1;
        }
        let work_ms = tick_start.elapsed().as_secs_f64() * 1000.0;
        samples.push((Instant::now(), decoded, is_black, work_ms));
        frame_no = frame_no.wrapping_add(1);

        let next_due = start + interval.mul_f64(samples.len() as f64);
        let now = Instant::now();
        if next_due > now {
            std::thread::sleep(next_due - now);
        }
    }

    Ok(summarize_samples(
        &samples,
        fps,
        omt_sent,
        start.elapsed().as_secs_f64(),
    ))
}

#[cfg(windows)]
pub mod win {
    use super::*;
    use std::ffi::c_void;
    use webview2_com::CapturePreviewCompletedHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG;
    use windows::Foundation::TypedEventHandler;
    use windows::Graphics::Capture::{
        Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession,
    };
    use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
    use windows::Graphics::DirectX::DirectXPixelFormat;
    use windows::Win32::Foundation::{HMODULE, HWND};
    use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
    use windows::Win32::Graphics::Direct3D11::{
        D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAP_READ,
        D3D11_MAPPED_SUBRESOURCE, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
        D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D,
    };
    use windows::Win32::Graphics::Dxgi::IDXGIDevice;
    use windows::Win32::System::Com::StructuredStorage::CreateStreamOnHGlobal;
    use windows::Win32::System::Com::{IStream, STREAM_SEEK_SET};
    use windows::Win32::System::WinRT::Direct3D11::{
        CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess,
    };
    use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
    use windows::Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize};
    use windows::Win32::UI::WindowsAndMessaging::{
        GWL_EXSTYLE, GetWindowLongPtrW, SetWindowLongPtrW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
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

    /// Captures one PNG frame from a Tauri WebView2 window via `ICoreWebView2::CapturePreview`.
    pub fn capture_preview_once(win: &WebviewWindow) -> Result<Vec<u8>, String> {
        let (tx, rx) = mpsc::channel::<Result<Vec<u8>, String>>();
        win.with_webview(move |wv| {
            let res: Result<(), String> = (|| {
                // SAFETY: Running on the WebView2 UI thread inside `with_webview`.
                unsafe {
                    let core = wv
                        .controller()
                        .CoreWebView2()
                        .map_err(|e| format!("CoreWebView2 failed: {e}"))?;
                    let stream: IStream = CreateStreamOnHGlobal(Default::default(), true)
                        .map_err(|e| format!("CreateStreamOnHGlobal failed: {e}"))?;
                    let stream_cb = stream.clone();
                    let tx_cb = tx.clone();
                    let handler = CapturePreviewCompletedHandler::create(Box::new(move |hr| {
                        let out = if let Err(e) = hr {
                            Err(format!("CapturePreview callback failed: {e}"))
                        } else {
                            read_istream(&stream_cb)
                        };
                        let _ = tx_cb.send(out);
                        Ok(())
                    }));
                    core.CapturePreview(
                        COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                        &stream,
                        &handler,
                    )
                    .map_err(|e| format!("CapturePreview call failed: {e}"))?;
                }
                Ok(())
            })();
            if let Err(e) = res {
                let _ = tx.send(Err(e));
            }
        })
        .map_err(|e| format!("with_webview failed: {e}"))?;

        rx.recv_timeout(Duration::from_secs(5))
            .map_err(|_| "CapturePreview timed out".to_string())?
    }

    unsafe fn read_istream(stream: &IStream) -> Result<Vec<u8>, String> {
        let mut new_pos = 0u64;
        // SAFETY: `stream` is a valid in-memory COM IStream.
        unsafe {
            stream
                .Seek(0, STREAM_SEEK_SET, Some(&mut new_pos))
                .map_err(|e| format!("IStream::Seek failed: {e}"))?;
        }
        let mut out = Vec::new();
        let mut chunk = [0u8; 65536];
        loop {
            let mut read = 0u32;
            // SAFETY: `chunk` has length 65536.
            let hr = unsafe {
                stream.Read(
                    chunk.as_mut_ptr().cast::<c_void>(),
                    chunk.len() as u32,
                    Some(&mut read),
                )
            };
            if hr.is_err() {
                return Err(format!("IStream::Read failed: {hr:?}"));
            }
            if read == 0 {
                break;
            }
            out.extend_from_slice(&chunk[..read as usize]);
        }
        Ok(out)
    }

    /// Candidate A: Repeated WebView2 `CapturePreview` (PNG) -> decode BGRA -> OMT.
    pub fn bench_capture_preview(
        win: &WebviewWindow,
        seconds: u64,
        target_fps: u32,
        omt: Option<&Mutex<Option<OmtSender>>>,
    ) -> Result<SmoothnessStats, String> {
        let start = Instant::now();
        let deadline = start + Duration::from_secs(seconds);
        let interval = Duration::from_secs_f64(1.0 / f64::from(target_fps.max(1)));
        let mut samples = Vec::new();
        let mut omt_sent = 0usize;

        while Instant::now() < deadline {
            let t0 = Instant::now();
            let png = capture_preview_once(win)?;
            let img = image::load_from_memory_with_format(&png, ImageFormat::Png)
                .map_err(|e| format!("PNG decode failed: {e}"))?;
            let rgba = img.to_rgba8();
            let (w, h) = (rgba.width() as usize, rgba.height() as usize);
            let mut bgra = vec![0u8; w * h * 4];
            for (dst, src) in bgra.chunks_exact_mut(4).zip(rgba.chunks_exact(4)) {
                dst[0] = src[2];
                dst[1] = src[1];
                dst[2] = src[0];
                dst[3] = src[3];
            }
            let decoded = decode_frame_number(&bgra, w, h);
            let is_black = is_black_frame(&bgra, w, h);
            if let Some(omt_lock) = omt
                && let Ok(guard) = omt_lock.lock()
                && let Some(sender) = guard.as_ref()
                && sender.send_bgra(w as u32, h as u32, target_fps, &bgra).is_ok()
            {
                omt_sent += 1;
            }
            let work_ms = t0.elapsed().as_secs_f64() * 1000.0;
            samples.push((Instant::now(), decoded, is_black, work_ms));

            let elapsed = t0.elapsed();
            if elapsed < interval {
                std::thread::sleep(interval - elapsed);
            }
        }

        Ok(summarize_samples(
            &samples,
            target_fps,
            omt_sent,
            start.elapsed().as_secs_f64(),
        ))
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
            // SAFETY: Valid window HWND.
            let item: GraphicsCaptureItem = unsafe {
                interop
                    .CreateForWindow(hwnd)
                    .map_err(|e| format!("CreateForWindow({hwnd_raw}) failed: {e}"))?
            };
            let size = item.Size().map_err(|e| format!("item.Size failed: {e}"))?;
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
                return Ok(None);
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

    /// Candidate B: Windows Graphics Capture of an HWND -> BGRA -> OMT + 16-bit frame-number analysis.
    pub fn bench_wgc(
        hwnd_raw: isize,
        seconds: u64,
        target_fps: u32,
        block_px: usize,
        omt: Option<&Mutex<Option<OmtSender>>>,
        jpeg_sink: Option<&Arc<Mutex<Option<Vec<u8>>>>>,
    ) -> Result<SmoothnessStats, String> {
        let mut cap = WgcSession::start(hwnd_raw)?;
        let start = Instant::now();
        let deadline = start + Duration::from_secs(seconds);
        let mut samples = Vec::new();
        let mut omt_sent = 0usize;

        while Instant::now() < deadline {
            if let Some((w, h, bgra, cap_ms)) = cap.next_frame(Duration::from_millis(200))? {
                let decoded = decode_frame_number_with_block(&bgra, w, h, block_px);
                let is_black = is_black_frame(&bgra, w, h);
                if let Some(omt_lock) = omt
                    && let Ok(guard) = omt_lock.lock()
                    && let Some(sender) = guard.as_ref()
                    && sender.send_bgra(w as u32, h as u32, target_fps, &bgra).is_ok()
                {
                    omt_sent += 1;
                }
                if let Some(sink) = jpeg_sink
                    && let Some(jpg) = encode_bgra_jpeg(&bgra, w as u32, h as u32)
                    && let Ok(mut g) = sink.lock()
                {
                    *g = Some(jpg);
                }
                samples.push((Instant::now(), decoded, is_black, cap_ms));
            }
        }

        Ok(summarize_samples(
            &samples,
            target_fps,
            omt_sent,
            start.elapsed().as_secs_f64(),
        ))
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
