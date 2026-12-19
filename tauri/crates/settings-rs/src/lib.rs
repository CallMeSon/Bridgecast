//! JS bindings for `src/shared/settings.ts`: generated from the signatures in `port.rs` by rust-anything.
//! Regenerate with `rust-anything refresh` after changing them.

use napi_derive::napi;

pub mod js;
pub mod port;
pub mod wire;

#[allow(unused_imports)]
use serde_json::Value;

/// mimalloc: faster than the system allocator per call, and batches on all cores do not
/// serialize on it.
#[cfg(feature = "global-allocator")]
#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

pub mod utf16;

fn panic_message(payload: &(dyn std::any::Any + Send)) -> String {
    payload
        .downcast_ref::<&str>()
        .map(|s| (*s).to_string())
        .or_else(|| payload.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "unknown panic".into())
}

#[allow(dead_code)]
fn run<T>(f: impl FnOnce() -> Result<T, String>) -> napi::Result<T> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(result) => result.map_err(napi::Error::from_reason),
        Err(payload) => Err(napi::Error::from_reason(format!(
            "Rust panic: {}",
            panic_message(&*payload)
        ))),
    }
}

/// `sanitizePptImportFormat`.
#[napi(js_name = "sanitizePptImportFormat")]
pub fn sanitize_ppt_import_format(raw: String) -> napi::Result<String> {
    crate::run(move || {
        let raw = crate::js::from_json(&raw)?;
        let out = port::sanitize_ppt_import_format(raw)?;
        Ok(out)
    })
}

/// `sanitizeSendContentOnly`.
#[napi(js_name = "sanitizeSendContentOnly")]
pub fn sanitize_send_content_only(raw: String) -> napi::Result<bool> {
    crate::run(move || {
        let raw = crate::js::from_json(&raw)?;
        let out = port::sanitize_send_content_only(raw)?;
        Ok(out)
    })
}

/// `sanitizeWebChrome`.
#[napi(js_name = "sanitizeWebChrome")]
pub fn sanitize_web_chrome(raw: String) -> napi::Result<bool> {
    crate::run(move || {
        let raw = crate::js::from_json(&raw)?;
        let out = port::sanitize_web_chrome(raw)?;
        Ok(out)
    })
}

/// `sanitizeHdmi`.
#[napi(js_name = "sanitizeHdmi")]
pub fn sanitize_hdmi(raw: String) -> napi::Result<String> {
    crate::run(move || {
        let raw = crate::js::from_json(&raw)?;
        let out = port::sanitize_hdmi(raw)?;
        crate::js::to_json(&out)
    })
}

/// `sanitizeAudio`.
#[napi(js_name = "sanitizeAudio")]
pub fn sanitize_audio(raw: String) -> napi::Result<String> {
    crate::run(move || {
        let raw = crate::js::from_json(&raw)?;
        let out = port::sanitize_audio(raw)?;
        crate::js::to_json(&out)
    })
}

/// `mergeAudio`.
#[napi(js_name = "mergeAudio")]
pub fn merge_audio(saved: String, patch: String) -> napi::Result<String> {
    crate::run(move || {
        let saved = crate::js::from_json(&saved)?;
        let patch = crate::js::from_json(&patch)?;
        let out = port::merge_audio(saved, patch)?;
        crate::js::to_json(&out)
    })
}

// ---- the binary wire ------------------------------------------------------------------------

type WireBuffers = (
    napi::bindgen_prelude::Uint8Array,
    napi::bindgen_prelude::Uint8Array,
    napi::bindgen_prelude::Uint32Array,
);

thread_local! {
    static WIRE: std::cell::RefCell<Option<WireBuffers>> = const { std::cell::RefCell::new(None) };
    static PENDING: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
    static SCRATCH: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// Registers the argument, result and argument-length buffers `index.cjs` uses.
#[napi(js_name = "rustAnythingWireInit")]
pub fn rust_anything_wire_init(
    input: napi::bindgen_prelude::Uint8Array,
    output: napi::bindgen_prelude::Uint8Array,
    mut len: napi::bindgen_prelude::Uint32Array,
) {
    WIRE.with(|w| {
        let mut w = w.borrow_mut();
        if let Some((_, _, old)) = w.as_mut() {
            // SAFETY: the call is synchronous; JS does not touch `wLen` until it returns.
            let old = unsafe { old.as_mut() };
            if let Some(owner) = old.get_mut(1) {
                *owner = 0;
            }
        }
        // SAFETY: the call is synchronous; JS does not touch `wLen` until it returns.
        if let Some(owner) = unsafe { len.as_mut() }.get_mut(1) {
            *owner = 1;
        }
        *w = Some((input, output, len));
    });
}

/// Copies a result that did not fit into the (now larger) result buffer.
#[napi(js_name = "rustAnythingWireFlush")]
pub fn rust_anything_wire_flush() -> f64 {
    let bytes = PENDING.with(|p| std::mem::take(&mut *p.borrow_mut()));
    WIRE.with(|w| {
        let mut w = w.borrow_mut();
        let Some((_, output, _)) = w.as_mut() else {
            return -1.0;
        };
        // SAFETY: the call is synchronous; JS does not touch `output` until it returns.
        let out = unsafe { output.as_mut() };
        let n = bytes.len().min(out.len());
        out[..n].copy_from_slice(&bytes[..n]);
        n as f64
    })
}

/// Reads the argument bytes (`wLen[0]` of them), runs `f`, and writes its result; a negative
/// return is the size of a result that did not fit, kept for `rustAnythingWireFlush`.
fn wire_io(
    f: impl FnOnce(&mut wire::Reader, &mut wire::Writer) -> Result<(), String>,
) -> napi::Result<f64> {
    WIRE.with(|cell| {
        let mut guard = cell.borrow_mut();
        let Some((input, output, len)) = guard.as_mut() else {
            return Err(napi::Error::from_reason(
                "rust-anything: the wire buffers are not registered",
            ));
        };
        let len = (len.first().copied().unwrap_or(0) as usize).min(input.len());
        let mut w = wire::Writer(SCRATCH.with(|s| std::mem::take(&mut *s.borrow_mut())));
        w.0.clear();
        let result = run(|| f(&mut wire::Reader::new(&input[..len]), &mut w));
        let keep = |w: wire::Writer| SCRATCH.with(|s| *s.borrow_mut() = w.0);
        match result {
            // A result of another shape than the TS type: JS runs the call through JSON.
            Err(e) if e.reason.starts_with(wire::MISMATCH) => {
                keep(w);
                return Ok(f64::NAN);
            }
            Err(e) => {
                keep(w);
                let mut m = wire::Writer::default();
                m.string16(&e.reason);
                // SAFETY: the call is synchronous; JS does not touch `output` until it returns.
                let out = unsafe { output.as_mut() };
                if m.0.len() > out.len() {
                    return Err(e);
                }
                out[..m.0.len()].copy_from_slice(&m.0);
                return Ok(f64::INFINITY);
            }
            Ok(()) => {}
        }
        // SAFETY: the call is synchronous; JS does not touch `output` until it returns.
        let out = unsafe { output.as_mut() };
        let n = w.0.len();
        if n > out.len() {
            PENDING.with(|p| *p.borrow_mut() = w.0);
            return Ok(-(n as f64));
        }
        out[..n].copy_from_slice(&w.0);
        keep(w);
        Ok(n as f64)
    })
}

static S_SANITIZE_PPT_IMPORT_FORMAT_0: wire::Schema = wire::Schema::Dyn;

/// `sanitizePptImportFormat` over the binary wire.
#[napi(js_name = "sanitizePptImportFormatWire")]
pub fn sanitize_ppt_import_format_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let raw: serde_json::Value = wire::read_value(r, &S_SANITIZE_PPT_IMPORT_FORMAT_0)?;
        let out = &port::sanitize_ppt_import_format(raw)?;
        w.string16(out);
        Ok(())
    })
}

static S_SANITIZE_SEND_CONTENT_ONLY_0: wire::Schema = wire::Schema::Dyn;

/// `sanitizeSendContentOnly` over the binary wire.
#[napi(js_name = "sanitizeSendContentOnlyWire")]
pub fn sanitize_send_content_only_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let raw: serde_json::Value = wire::read_value(r, &S_SANITIZE_SEND_CONTENT_ONLY_0)?;
        let out = &port::sanitize_send_content_only(raw)?;
        w.bool(*out);
        Ok(())
    })
}

static S_SANITIZE_WEB_CHROME_0: wire::Schema = wire::Schema::Dyn;

/// `sanitizeWebChrome` over the binary wire.
#[napi(js_name = "sanitizeWebChromeWire")]
pub fn sanitize_web_chrome_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let raw: serde_json::Value = wire::read_value(r, &S_SANITIZE_WEB_CHROME_0)?;
        let out = &port::sanitize_web_chrome(raw)?;
        w.bool(*out);
        Ok(())
    })
}

static S_SANITIZE_HDMI_0: wire::Schema = wire::Schema::Dyn;
static S_SANITIZE_HDMI_OUT: wire::Schema = wire::Schema::Obj(&[
    ("enabled", wire::Schema::Bool),
    ("displayId", wire::Schema::OptJs(&wire::Schema::Num)),
]);

/// `sanitizeHdmi` over the binary wire.
#[napi(js_name = "sanitizeHdmiWire")]
pub fn sanitize_hdmi_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let raw: serde_json::Value = wire::read_value(r, &S_SANITIZE_HDMI_0)?;
        let out = &port::sanitize_hdmi(raw)?;
        wire::write_value(w, out, &S_SANITIZE_HDMI_OUT)?;
        Ok(())
    })
}

static S_SANITIZE_AUDIO_0: wire::Schema = wire::Schema::Dyn;
static S_SANITIZE_AUDIO_OUT: wire::Schema = wire::Schema::Obj(&[
    ("deviceId", wire::Schema::OptJs(&wire::Schema::Str16)),
    ("monitorDeviceId", wire::Schema::OptJs(&wire::Schema::Str16)),
    ("muted", wire::Schema::Bool),
    ("masterVolume", wire::Schema::Num),
    ("route", wire::Schema::Str16),
    ("monitor", wire::Schema::Bool),
]);

/// `sanitizeAudio` over the binary wire.
#[napi(js_name = "sanitizeAudioWire")]
pub fn sanitize_audio_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let raw: serde_json::Value = wire::read_value(r, &S_SANITIZE_AUDIO_0)?;
        let out = &port::sanitize_audio(raw)?;
        wire::write_value(w, out, &S_SANITIZE_AUDIO_OUT)?;
        Ok(())
    })
}

static S_MERGE_AUDIO_0: wire::Schema = wire::Schema::Dyn;
static S_MERGE_AUDIO_1: wire::Schema = wire::Schema::Dyn;
static S_MERGE_AUDIO_OUT: wire::Schema = wire::Schema::Obj(&[
    ("deviceId", wire::Schema::OptJs(&wire::Schema::Str16)),
    ("monitorDeviceId", wire::Schema::OptJs(&wire::Schema::Str16)),
    ("muted", wire::Schema::Bool),
    ("masterVolume", wire::Schema::Num),
    ("route", wire::Schema::Str16),
    ("monitor", wire::Schema::Bool),
]);

/// `mergeAudio` over the binary wire.
#[napi(js_name = "mergeAudioWire")]
pub fn merge_audio_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let saved: serde_json::Value = wire::read_value(r, &S_MERGE_AUDIO_0)?;
        let patch: serde_json::Value = wire::read_value(r, &S_MERGE_AUDIO_1)?;
        let out = &port::merge_audio(saved, patch)?;
        wire::write_value(w, out, &S_MERGE_AUDIO_OUT)?;
        Ok(())
    })
}
