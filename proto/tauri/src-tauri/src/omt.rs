//! Dynamic loader and sender for native `libomt.dll` + `libvmx.dll` via `libloading`.
//! Mirrors `src/main/omt/binding.ts` without Node or koffi.

use libloading::{Library, Symbol};
use std::ffi::{CStr, CString, c_char, c_float, c_int, c_void};
use std::path::{Path, PathBuf};

const OMT_FRAME_VIDEO: c_int = 2;
const OMT_CODEC_BGRA: c_int = 0x4152_4742;
const OMT_QUALITY_DEFAULT: c_int = 0;
const ADDRESS_MAX: usize = 1024;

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

pub struct OmtSender {
    _vmx: Library,
    _omt: Library,
    inst: *mut c_void,
    send_fn: FnSend,
    connections_fn: FnConnections,
    get_address_fn: FnGetAddress,
    destroy_fn: FnDestroy,
    pub lib_dir: PathBuf,
}

// SAFETY: OmtSender serializes all calls to the libomt instance behind a Mutex in AppState.
unsafe impl Send for OmtSender {}

pub fn find_omt_dir() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(env_dir) = std::env::var("PPT_LIBOMT_DIR") {
        candidates.push(PathBuf::from(env_dir));
    }
    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        candidates.push(dir.join("omt"));
        candidates.push(dir.join("resources").join("omt"));
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("resources").join("omt").join("win"));
        candidates.push(cwd.join("..").join("..").join("resources").join("omt").join("win"));
        candidates.push(
            cwd.join("..")
                .join("..")
                .join("..")
                .join("resources")
                .join("omt")
                .join("win"),
        );
    }
    candidates.push(PathBuf::from(
        r"C:\Users\PC\orca\workspaces\ppt-share\dev\resources\omt\win",
    ));
    candidates.push(PathBuf::from(r"C:\ppt-share\resources\omt\win"));

    candidates
        .into_iter()
        .find(|d| d.join("libomt.dll").exists() && d.join("libvmx.dll").exists())
}

impl OmtSender {
    pub fn open(name: &str, dir: &Path) -> Result<Self, String> {
        let vmx_path = dir.join("libvmx.dll");
        let omt_path = dir.join("libomt.dll");
        if !vmx_path.exists() || !omt_path.exists() {
            return Err(format!("libomt.dll/libvmx.dll missing in {}", dir.display()));
        }
        // SAFETY: Preloading libvmx.dll before libomt.dll matches the native libomt C API contract.
        let vmx = unsafe { Library::new(&vmx_path) }
            .map_err(|e| format!("failed to load {}: {e}", vmx_path.display()))?;
        let omt = unsafe { Library::new(&omt_path) }
            .map_err(|e| format!("failed to load {}: {e}", omt_path.display()))?;

        // SAFETY: Function signatures match libomt.h / src/main/omt/binding.ts.
        let (create_fn, send_fn, connections_fn, get_address_fn, destroy_fn) = unsafe {
            let create: Symbol<FnCreate> = omt
                .get(b"omt_send_create\0")
                .map_err(|e| format!("missing omt_send_create: {e}"))?;
            let send: Symbol<FnSend> = omt
                .get(b"omt_send\0")
                .map_err(|e| format!("missing omt_send: {e}"))?;
            let connections: Symbol<FnConnections> = omt
                .get(b"omt_send_connections\0")
                .map_err(|e| format!("missing omt_send_connections: {e}"))?;
            let get_addr: Symbol<FnGetAddress> = omt
                .get(b"omt_send_getaddress\0")
                .map_err(|e| format!("missing omt_send_getaddress: {e}"))?;
            let destroy: Symbol<FnDestroy> = omt
                .get(b"omt_send_destroy\0")
                .map_err(|e| format!("missing omt_send_destroy: {e}"))?;
            (*create, *send, *connections, *get_addr, *destroy)
        };

        let cname = CString::new(name).map_err(|_| "invalid OMT source name".to_string())?;
        // SAFETY: cname is valid NUL-terminated UTF-8.
        let inst = unsafe { create_fn(cname.as_ptr(), OMT_QUALITY_DEFAULT) };
        if inst.is_null() {
            return Err("omt_send_create returned null".to_string());
        }

        Ok(Self {
            _vmx: vmx,
            _omt: omt,
            inst,
            send_fn,
            connections_fn,
            get_address_fn,
            destroy_fn,
            lib_dir: dir.to_path_buf(),
        })
    }

    pub fn connections(&self) -> i32 {
        // SAFETY: `self.inst` is valid until Drop.
        unsafe { (self.connections_fn)(self.inst) }
    }

    pub fn address(&self) -> String {
        let mut buf = vec![0u8; ADDRESS_MAX];
        // SAFETY: `buf` has capacity `ADDRESS_MAX` and `self.inst` is valid.
        let n = unsafe { (self.get_address_fn)(self.inst, buf.as_mut_ptr(), ADDRESS_MAX as c_int) };
        if n <= 0 {
            return String::new();
        }
        let slice = &buf[..(n as usize).min(buf.len())];
        if let Some(nul) = slice.iter().position(|&b| b == 0) {
            String::from_utf8_lossy(&slice[..nul]).into_owned()
        } else {
            CStr::from_bytes_until_nul(&buf)
                .map(|c| c.to_string_lossy().into_owned())
                .unwrap_or_else(|_| String::from_utf8_lossy(slice).into_owned())
        }
    }

    /// Sends one BGRA frame to `libomt`. Note: with `timestamp = -1`, `omt_send` paces to ~1/fps
    /// when receivers are connected; with 0 receivers it returns immediately.
    pub fn send_bgra(&self, width: u32, height: u32, fps: u32, bgra: &[u8]) -> Result<i32, String> {
        let expected = (width as usize) * (height as usize) * 4;
        if bgra.len() < expected {
            return Err(format!(
                "BGRA buffer too small: got {}, need {}",
                bgra.len(),
                expected
            ));
        }
        let frame = OmtMediaFrame {
            frame_type: OMT_FRAME_VIDEO,
            timestamp: -1,
            codec: OMT_CODEC_BGRA,
            width: width as c_int,
            height: height as c_int,
            stride: (width * 4) as c_int,
            flags: 0,
            frame_rate_n: fps as c_int,
            frame_rate_d: 1,
            aspect_ratio: width as c_float / height as c_float,
            color_space: 0,
            sample_rate: 0,
            channels: 0,
            samples_per_channel: 0,
            data: bgra.as_ptr().cast::<c_void>(),
            data_length: expected as c_int,
            compressed_data: std::ptr::null(),
            compressed_length: 0,
            frame_metadata: std::ptr::null(),
            frame_metadata_length: 0,
        };
        // SAFETY: `frame.data` points to `bgra` for the duration of the synchronous call.
        Ok(unsafe { (self.send_fn)(self.inst, &frame) })
    }
}

impl Drop for OmtSender {
    fn drop(&mut self) {
        if !self.inst.is_null() {
            // SAFETY: `self.inst` was created by `omt_send_create` and is destroyed once.
            unsafe { (self.destroy_fn)(self.inst) };
            self.inst = std::ptr::null_mut();
        }
    }
}
