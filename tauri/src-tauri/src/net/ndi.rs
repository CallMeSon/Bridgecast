//! NDI sender through the NDI runtime, loaded at run time (never bundled): port of
//! `src/main/ndi/binding.ts` and `runtime.ts`.

use super::binding::{AudioBlock, LoadError, SenderBinding, VideoFrame};
use libloading::{Library, Symbol};
use std::collections::HashMap;
use std::ffi::{CString, c_char, c_int, c_void};
use std::path::{Path, PathBuf};

const FOURCC_BGRX: i32 =
    (b'B' as i32) | ((b'G' as i32) << 8) | ((b'R' as i32) << 16) | ((b'X' as i32) << 24);
const FRAME_FORMAT_PROGRESSIVE: c_int = 1;
const TIMECODE_SYNTHESIZE: i64 = i64::MAX;

/// Ordered folders to look for the NDI runtime in; all inputs are passed in.
pub fn ndi_search_dirs(env: &dyn Fn(&str) -> Option<String>, program_files: &str) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    for k in ["NDI_RUNTIME_DIR_V6", "NDI_RUNTIME_DIR_V5"] {
        if let Some(v) = env(k).filter(|v| !v.is_empty()) {
            dirs.push(PathBuf::from(v));
        }
    }
    let root = Path::new(program_files).join("NDI");
    dirs.push(root.join("NDI 6 Runtime").join("v6"));
    dirs.push(root.join("NDI 6 Tools").join("Runtime"));
    dirs.push(root.join("NDI 5 Runtime"));
    dirs.push(root.join("NDI 5 Tools").join("Runtime"));
    dirs
}

#[repr(C)]
struct NdiSendCreate {
    name: *const c_char,
    groups: *const c_char,
    clock_video: u8,
    clock_audio: u8,
}

#[repr(C)]
struct NdiVideoFrame {
    xres: c_int,
    yres: c_int,
    fourcc: c_int,
    frame_rate_n: c_int,
    frame_rate_d: c_int,
    picture_aspect_ratio: f32,
    frame_format_type: c_int,
    timecode: i64,
    data: *const u8,
    line_stride_in_bytes: c_int,
    metadata: *const c_char,
    timestamp: i64,
}

#[repr(C)]
struct NdiAudioFrame {
    sample_rate: c_int,
    no_channels: c_int,
    no_samples: c_int,
    timecode: i64,
    data: *const f32,
    channel_stride_in_bytes: c_int,
    metadata: *const c_char,
    timestamp: i64,
}

type FnInitialize = unsafe extern "C" fn() -> bool;
type FnCreate = unsafe extern "C" fn(*const NdiSendCreate) -> *mut c_void;
type FnDestroy = unsafe extern "C" fn(*mut c_void);
type FnSendVideo = unsafe extern "C" fn(*mut c_void, *const NdiVideoFrame);
type FnSendAudio = unsafe extern "C" fn(*mut c_void, *const NdiAudioFrame);
type FnConnections = unsafe extern "C" fn(*mut c_void, u32) -> c_int;

pub struct NdiBinding {
    _lib: Library,
    create_fn: FnCreate,
    destroy_fn: FnDestroy,
    send_video_fn: FnSendVideo,
    send_audio_fn: FnSendAudio,
    connections_fn: FnConnections,
    instances: HashMap<u64, (*mut c_void, String)>,
    next: u64,
}

// SAFETY: the binding lives in the worker thread only; its raw instance pointers never leave it.
unsafe impl Send for NdiBinding {}

impl NdiBinding {
    /// No library, or `NDIlib_initialize()` false, is `NdiMissing`; a missing symbol is `NdiOld`.
    pub fn load(dirs: &[PathBuf]) -> Result<Self, LoadError> {
        let file = dirs
            .iter()
            .map(|d| d.join("Processing.NDI.Lib.x64.dll"))
            .find(|p| p.exists())
            .ok_or_else(|| LoadError::NdiMissing("NDI runtime not found".into()))?;
        // SAFETY: the NDI runtime's own initialisation code runs on load.
        let lib = unsafe { Library::new(&file) }.map_err(|e| {
            LoadError::NdiMissing(format!(
                "NDI runtime unavailable at {}: {e}",
                file.display()
            ))
        })?;
        let old = |e: libloading::Error| {
            LoadError::NdiOld(format!(
                "NDI runtime at {} lacks a required symbol: {e}",
                file.display()
            ))
        };
        // SAFETY: signatures follow the NDI SDK headers (see docs/superpowers/notes/ndi-spike.md).
        let (init, create, destroy, send_video, send_audio, connections) = unsafe {
            let init: Symbol<FnInitialize> = lib.get(b"NDIlib_initialize\0").map_err(old)?;
            let create: Symbol<FnCreate> = lib.get(b"NDIlib_send_create\0").map_err(old)?;
            let destroy: Symbol<FnDestroy> = lib.get(b"NDIlib_send_destroy\0").map_err(old)?;
            let sv: Symbol<FnSendVideo> = lib.get(b"NDIlib_send_send_video_v2\0").map_err(old)?;
            let sa: Symbol<FnSendAudio> = lib.get(b"NDIlib_send_send_audio_v2\0").map_err(old)?;
            let nc: Symbol<FnConnections> =
                lib.get(b"NDIlib_send_get_no_connections\0").map_err(old)?;
            (*init, *create, *destroy, *sv, *sa, *nc)
        };
        // SAFETY: plain C call without arguments.
        if !unsafe { init() } {
            return Err(LoadError::NdiMissing(
                "NDIlib_initialize() failed (unsupported CPU?)".into(),
            ));
        }
        Ok(Self {
            _lib: lib,
            create_fn: create,
            destroy_fn: destroy,
            send_video_fn: send_video,
            send_audio_fn: send_audio,
            connections_fn: connections,
            instances: HashMap::new(),
            next: 1,
        })
    }

    fn inst(&self, h: u64) -> Result<*mut c_void, String> {
        self.instances
            .get(&h)
            .map(|(p, _)| *p)
            .ok_or_else(|| format!("unknown NDI sender {h}"))
    }
}

impl SenderBinding for NdiBinding {
    fn create(&mut self, name: &str) -> Result<u64, String> {
        let cname = CString::new(name).map_err(|_| "invalid NDI source name".to_string())?;
        let p = NdiSendCreate {
            name: cname.as_ptr(),
            groups: std::ptr::null(),
            clock_video: 0,
            clock_audio: 0,
        };
        // SAFETY: `p` and `cname` outlive the call; the runtime copies the name.
        let inst = unsafe { (self.create_fn)(&p) };
        if inst.is_null() {
            return Err("NDIlib_send_create failed".into());
        }
        let h = self.next;
        self.next += 1;
        self.instances.insert(h, (inst, name.to_string()));
        Ok(h)
    }

    fn send_video(&mut self, h: u64, f: &VideoFrame<'_>) -> Result<(), String> {
        if f.data.len() < (f.width as usize) * 4 * (f.height as usize) {
            return Err("video buffer too short for width*4*height".into());
        }
        let inst = self.inst(h)?;
        let frame = NdiVideoFrame {
            xres: f.width as c_int,
            yres: f.height as c_int,
            fourcc: FOURCC_BGRX,
            frame_rate_n: f.fps as c_int,
            frame_rate_d: 1,
            picture_aspect_ratio: f.width as f32 / f.height as f32,
            frame_format_type: FRAME_FORMAT_PROGRESSIVE,
            timecode: TIMECODE_SYNTHESIZE,
            data: f.data.as_ptr(),
            line_stride_in_bytes: (f.width * 4) as c_int,
            metadata: std::ptr::null(),
            timestamp: 0,
        };
        // SAFETY: send_video_v2 is synchronous, so `f.data` stays alive for the whole call.
        unsafe { (self.send_video_fn)(inst, &frame) };
        Ok(())
    }

    fn send_audio(&mut self, h: u64, a: &AudioBlock<'_>) -> Result<(), String> {
        if a.data.len() < (a.samples * a.channels) as usize {
            return Err("audio buffer too short for samples*channels*4".into());
        }
        let inst = self.inst(h)?;
        let frame = NdiAudioFrame {
            sample_rate: a.sample_rate as c_int,
            no_channels: a.channels as c_int,
            no_samples: a.samples as c_int,
            timecode: TIMECODE_SYNTHESIZE,
            data: a.data.as_ptr(),
            channel_stride_in_bytes: (a.samples * 4) as c_int,
            metadata: std::ptr::null(),
            timestamp: 0,
        };
        // SAFETY: send_audio_v2 is synchronous, so `a.data` stays alive for the whole call.
        unsafe { (self.send_audio_fn)(inst, &frame) };
        Ok(())
    }

    fn connections(&mut self, h: u64) -> Result<i32, String> {
        let inst = self.inst(h)?;
        // SAFETY: `inst` is a live sender from `NDIlib_send_create`.
        Ok(unsafe { (self.connections_fn)(inst, 0) })
    }

    fn address(&mut self, h: u64) -> String {
        let host = std::env::var("COMPUTERNAME").unwrap_or_default();
        let name = self
            .instances
            .get(&h)
            .map(|(_, n)| n.as_str())
            .unwrap_or("");
        format!("{host} ({name})")
    }

    fn destroy(&mut self, h: u64) {
        if let Some((inst, _)) = self.instances.remove(&h) {
            // SAFETY: `inst` came from `NDIlib_send_create` and is destroyed once.
            unsafe { (self.destroy_fn)(inst) };
        }
    }
}

impl Drop for NdiBinding {
    fn drop(&mut self) {
        for (_, (inst, _)) in self.instances.drain() {
            // SAFETY: every remaining instance is destroyed once before the library unloads.
            unsafe { (self.destroy_fn)(inst) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_dirs_put_env_first_then_program_files() {
        let env = |k: &str| (k == "NDI_RUNTIME_DIR_V6").then(|| "C:\\ndi6".to_string());
        let d = ndi_search_dirs(&env, "C:\\Program Files");
        assert_eq!(d[0], PathBuf::from("C:\\ndi6"));
        assert_eq!(d.len(), 5);
        assert!(d[1].ends_with("v6"));
    }
}
