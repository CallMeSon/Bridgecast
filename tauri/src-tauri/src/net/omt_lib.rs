//! `libomt.dll` + `libvmx.dll` through `libloading` (`src/main/omt/binding.ts`). Frames are sent
//! with timestamp -1, so `omt_send` paces itself and blocks for about 1/fps per call with
//! receivers connected; pacing is decided by the caller (the output worker).

use super::binding::{AudioBlock, LoadError, SenderBinding, VideoFrame};
use libloading::{Library, Symbol};
use std::collections::HashMap;
use std::ffi::{CString, c_char, c_float, c_int, c_void};
use std::path::{Path, PathBuf};

const OMT_FRAME_VIDEO: c_int = 2;
const OMT_FRAME_AUDIO: c_int = 4;
const OMT_CODEC_BGRA: c_int = 0x4152_4742;
const OMT_CODEC_FPA1: c_int = 0x3141_5046;
const OMT_QUALITY_DEFAULT: c_int = 0;
const ADDRESS_MAX: usize = 1024;

/// `OMTMediaFrame` of libomt.h (field order and C layout).
#[repr(C)]
struct OmtMediaFrame {
    frame_type: c_int,
    timestamp: i64,
    codec: c_int,
    width: c_int,
    height: c_int,
    stride: c_int,
    flags: c_int,
    frame_rate_n: c_int,
    frame_rate_d: c_int,
    aspect_ratio: c_float,
    color_space: c_int,
    sample_rate: c_int,
    channels: c_int,
    samples_per_channel: c_int,
    data: *const c_void,
    data_length: c_int,
    compressed_data: *const c_void,
    compressed_length: c_int,
    frame_metadata: *const c_void,
    frame_metadata_length: c_int,
}

type FnCreate = unsafe extern "C" fn(*const c_char, c_int) -> *mut c_void;
type FnSend = unsafe extern "C" fn(*mut c_void, *const OmtMediaFrame) -> c_int;
type FnConnections = unsafe extern "C" fn(*mut c_void) -> c_int;
type FnGetAddress = unsafe extern "C" fn(*mut c_void, *mut u8, c_int) -> c_int;
type FnDestroy = unsafe extern "C" fn(*mut c_void);

/// The directory holding `libomt.dll` and `libvmx.dll` side by side.
pub fn find_omt_dir() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(dir) = std::env::var("PPT_LIBOMT_DIR") {
        candidates.push(PathBuf::from(dir));
    }
    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        candidates.push(dir.join("omt"));
        candidates.push(dir.join("resources").join("omt"));
    }
    // Debug builds only: an installed app must not load a DLL from whatever folder it started in.
    if cfg!(debug_assertions)
        && let Ok(cwd) = std::env::current_dir()
    {
        for up in ["", "..", "../..", "../../.."] {
            candidates.push(cwd.join(up).join("resources").join("omt").join("win"));
        }
    }
    candidates
        .into_iter()
        .find(|d| d.join("libomt.dll").exists() && d.join("libvmx.dll").exists())
}

pub struct OmtBinding {
    // libvmx stays loaded for as long as libomt can resolve it by bare name.
    _vmx: Library,
    _omt: Library,
    create_fn: FnCreate,
    send_fn: FnSend,
    connections_fn: FnConnections,
    get_address_fn: FnGetAddress,
    destroy_fn: FnDestroy,
    instances: HashMap<u64, *mut c_void>,
    next: u64,
}

// SAFETY: the binding lives in the worker thread only; its raw instance pointers never leave it.
unsafe impl Send for OmtBinding {}

impl OmtBinding {
    /// Loads both libraries and resolves every symbol, or `LoadError::OmtMissing`.
    pub fn load(dir: &Path) -> Result<Self, LoadError> {
        let miss = |what: String| {
            LoadError::OmtMissing(format!("libomt unavailable in {}: {what}", dir.display()))
        };
        // SAFETY: loading libvmx first matches libomt's own dependency resolution.
        let vmx =
            unsafe { Library::new(dir.join("libvmx.dll")) }.map_err(|e| miss(e.to_string()))?;
        let omt =
            unsafe { Library::new(dir.join("libomt.dll")) }.map_err(|e| miss(e.to_string()))?;
        // SAFETY: signatures copied from libomt.h / binding.ts.
        let (create_fn, send_fn, connections_fn, get_address_fn, destroy_fn) = unsafe {
            let create: Symbol<FnCreate> = omt
                .get(b"omt_send_create\0")
                .map_err(|e| miss(e.to_string()))?;
            let send: Symbol<FnSend> = omt.get(b"omt_send\0").map_err(|e| miss(e.to_string()))?;
            let connections: Symbol<FnConnections> = omt
                .get(b"omt_send_connections\0")
                .map_err(|e| miss(e.to_string()))?;
            let get_addr: Symbol<FnGetAddress> = omt
                .get(b"omt_send_getaddress\0")
                .map_err(|e| miss(e.to_string()))?;
            let destroy: Symbol<FnDestroy> = omt
                .get(b"omt_send_destroy\0")
                .map_err(|e| miss(e.to_string()))?;
            (*create, *send, *connections, *get_addr, *destroy)
        };
        Ok(Self {
            _vmx: vmx,
            _omt: omt,
            create_fn,
            send_fn,
            connections_fn,
            get_address_fn,
            destroy_fn,
            instances: HashMap::new(),
            next: 1,
        })
    }

    fn inst(&self, h: u64) -> Result<*mut c_void, String> {
        self.instances
            .get(&h)
            .copied()
            .ok_or_else(|| format!("unknown OMT sender {h}"))
    }

    fn blank() -> OmtMediaFrame {
        OmtMediaFrame {
            frame_type: 0,
            timestamp: -1,
            codec: 0,
            width: 0,
            height: 0,
            stride: 0,
            flags: 0,
            frame_rate_n: 0,
            frame_rate_d: 0,
            aspect_ratio: 0.0,
            color_space: 0,
            sample_rate: 0,
            channels: 0,
            samples_per_channel: 0,
            data: std::ptr::null(),
            data_length: 0,
            compressed_data: std::ptr::null(),
            compressed_length: 0,
            frame_metadata: std::ptr::null(),
            frame_metadata_length: 0,
        }
    }
}

impl SenderBinding for OmtBinding {
    fn create(&mut self, name: &str) -> Result<u64, String> {
        let cname = CString::new(name).map_err(|_| "invalid OMT source name".to_string())?;
        // SAFETY: `cname` is a valid NUL-terminated string for the call.
        let inst = unsafe { (self.create_fn)(cname.as_ptr(), OMT_QUALITY_DEFAULT) };
        if inst.is_null() {
            return Err("omt_send_create failed".into());
        }
        let h = self.next;
        self.next += 1;
        self.instances.insert(h, inst);
        Ok(h)
    }

    fn send_video(&mut self, h: u64, f: &VideoFrame<'_>) -> Result<(), String> {
        let need = (f.width as usize) * 4 * (f.height as usize);
        if f.data.len() < need {
            return Err("video buffer too short for width*4*height".into());
        }
        let inst = self.inst(h)?;
        let frame = OmtMediaFrame {
            frame_type: OMT_FRAME_VIDEO,
            codec: OMT_CODEC_BGRA,
            width: f.width as c_int,
            height: f.height as c_int,
            stride: (f.width * 4) as c_int,
            frame_rate_n: f.fps as c_int,
            frame_rate_d: 1,
            aspect_ratio: f.width as c_float / f.height as c_float,
            data: f.data.as_ptr().cast(),
            data_length: f.data.len() as c_int,
            ..Self::blank()
        };
        // SAFETY: `frame.data` points into `f.data`, alive for this synchronous call.
        unsafe { (self.send_fn)(inst, &frame) };
        Ok(())
    }

    fn send_audio(&mut self, h: u64, a: &AudioBlock<'_>) -> Result<(), String> {
        let inst = self.inst(h)?;
        let frame = OmtMediaFrame {
            frame_type: OMT_FRAME_AUDIO,
            codec: OMT_CODEC_FPA1,
            sample_rate: a.sample_rate as c_int,
            channels: a.channels as c_int,
            samples_per_channel: a.samples as c_int,
            data: a.data.as_ptr().cast(),
            data_length: (a.data.len() * 4) as c_int,
            ..Self::blank()
        };
        // SAFETY: `frame.data` points into `a.data`, alive for this synchronous call.
        unsafe { (self.send_fn)(inst, &frame) };
        Ok(())
    }

    fn connections(&mut self, h: u64) -> Result<i32, String> {
        let inst = self.inst(h)?;
        // SAFETY: `inst` is a live instance from `omt_send_create`.
        Ok(unsafe { (self.connections_fn)(inst) })
    }

    fn address(&mut self, h: u64) -> String {
        let Ok(inst) = self.inst(h) else {
            return String::new();
        };
        let mut buf = vec![0u8; ADDRESS_MAX];
        // SAFETY: `buf` holds ADDRESS_MAX bytes and `inst` is live.
        let n = unsafe { (self.get_address_fn)(inst, buf.as_mut_ptr(), ADDRESS_MAX as c_int) };
        if n <= 0 {
            return String::new();
        }
        let n = (n as usize).min(buf.len());
        let end = buf[..n].iter().position(|&b| b == 0).unwrap_or(n);
        String::from_utf8_lossy(&buf[..end]).into_owned()
    }

    fn destroy(&mut self, h: u64) {
        if let Some(inst) = self.instances.remove(&h) {
            // SAFETY: `inst` came from `omt_send_create` and is destroyed once.
            unsafe { (self.destroy_fn)(inst) };
        }
    }
}

impl Drop for OmtBinding {
    fn drop(&mut self) {
        for (_, inst) in self.instances.drain() {
            // SAFETY: every remaining instance is destroyed once before the library unloads.
            unsafe { (self.destroy_fn)(inst) };
        }
    }
}
