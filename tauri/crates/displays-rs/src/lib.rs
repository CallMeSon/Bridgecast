//! JS bindings for `src/shared/displays.ts`: generated from the signatures in `port.rs` by rust-anything.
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

/// `isHdmiCandidate`.
#[napi(js_name = "isHdmiCandidate")]
pub fn is_hdmi_candidate(d: String, operator_id: String) -> napi::Result<bool> {
    crate::run(move || {
        let d = crate::js::from_json(&d)?;
        let operator_id = crate::js::from_json(&operator_id)?;
        let out = port::is_hdmi_candidate(d, operator_id)?;
        Ok(out)
    })
}

/// `pickDisplay`.
#[napi(js_name = "pickDisplay")]
pub fn pick_display(displays: String, saved_id: String) -> napi::Result<String> {
    crate::run(move || {
        let displays = crate::js::from_json(&displays)?;
        let saved_id = crate::js::from_json(&saved_id)?;
        let out = port::pick_display(displays, saved_id)?;
        crate::js::to_json(&out)
    })
}

/// `nativeLength`.
#[napi(js_name = "nativeLength")]
pub fn native_length(dip: f64, scale_factor: f64) -> napi::Result<f64> {
    crate::run(move || {
        let out = port::native_length(dip, scale_factor)?;
        Ok(out)
    })
}

/// `toDisplayInfo`.
#[napi(js_name = "toDisplayInfo")]
pub fn to_display_info(d: String, primary_id: f64, index: f64) -> napi::Result<String> {
    crate::run(move || {
        let d = crate::js::from_json(&d)?;
        let out = port::to_display_info(d, primary_id, index)?;
        crate::js::to_json(&out)
    })
}

/// `displayText`.
#[napi(js_name = "displayText")]
pub fn display_text(d: String) -> napi::Result<String> {
    crate::run(move || {
        let d = crate::js::from_json(&d)?;
        let out = port::display_text(d)?;
        Ok(out)
    })
}

/// `hdmiSettingsError`.
#[napi(js_name = "hdmiSettingsError")]
pub fn hdmi_settings_error(
    v: String,
    displays: String,
    operator_id: String,
) -> napi::Result<Option<String>> {
    crate::run(move || {
        let v = crate::js::from_json(&v)?;
        let displays = crate::js::from_json(&displays)?;
        let operator_id = crate::js::from_json(&operator_id)?;
        let out = port::hdmi_settings_error(v, displays, operator_id)?;
        Ok(out)
    })
}

/// `resolveHdmi`.
#[napi(js_name = "resolveHdmi")]
pub fn resolve_hdmi(h: String, displays: String, operator_id: String) -> napi::Result<String> {
    crate::run(move || {
        let h = crate::js::from_json(&h)?;
        let displays = crate::js::from_json(&displays)?;
        let operator_id = crate::js::from_json(&operator_id)?;
        let out = port::resolve_hdmi(h, displays, operator_id)?;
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

static S_IS_HDMI_CANDIDATE_0: wire::Schema = wire::Schema::Dyn;
static S_IS_HDMI_CANDIDATE_1: wire::Schema = wire::Schema::Dyn;

/// `isHdmiCandidate` over the binary wire.
#[napi(js_name = "isHdmiCandidateWire")]
pub fn is_hdmi_candidate_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let d: serde_json::Value = wire::read_value(r, &S_IS_HDMI_CANDIDATE_0)?;
        let operator_id: serde_json::Value = wire::read_value(r, &S_IS_HDMI_CANDIDATE_1)?;
        let out = &port::is_hdmi_candidate(d, operator_id)?;
        w.bool(*out);
        Ok(())
    })
}

static S_PICK_DISPLAY_0: wire::Schema = wire::Schema::Dyn;
static S_PICK_DISPLAY_1: wire::Schema = wire::Schema::Dyn;
static S_PICK_DISPLAY_OUT: wire::Schema = wire::Schema::OptJs(&wire::Schema::Obj(&[
    ("id", wire::Schema::Num),
    ("label", wire::Schema::Str16),
    ("width", wire::Schema::Num),
    ("height", wire::Schema::Num),
    ("primary", wire::Schema::Bool),
    ("operator", wire::Schema::OptJs(&wire::Schema::Bool)),
]));

/// `pickDisplay` over the binary wire.
#[napi(js_name = "pickDisplayWire")]
pub fn pick_display_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let displays: serde_json::Value = wire::read_value(r, &S_PICK_DISPLAY_0)?;
        let saved_id: serde_json::Value = wire::read_value(r, &S_PICK_DISPLAY_1)?;
        let out = &port::pick_display(displays, saved_id)?;
        match out {
            Some(x0) => {
                w.tag(1);
                wire::write_value(w, x0, S_PICK_DISPLAY_OUT.inner())?;
            }
            None => w.tag(2),
        }
        Ok(())
    })
}

/// `nativeLength` over the binary wire.
#[napi(js_name = "nativeLengthWire")]
pub fn native_length_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let dip: f64 = r.f64()?;
        let scale_factor: f64 = r.f64()?;
        let out = &port::native_length(dip, scale_factor)?;
        w.f64(*out);
        Ok(())
    })
}

static S_TO_DISPLAY_INFO_0: wire::Schema = wire::Schema::Dyn;
static S_TO_DISPLAY_INFO_OUT: wire::Schema = wire::Schema::Obj(&[
    ("id", wire::Schema::Num),
    ("label", wire::Schema::Str16),
    ("width", wire::Schema::Num),
    ("height", wire::Schema::Num),
    ("primary", wire::Schema::Bool),
    ("operator", wire::Schema::OptJs(&wire::Schema::Bool)),
]);

/// `toDisplayInfo` over the binary wire.
#[napi(js_name = "toDisplayInfoWire")]
pub fn to_display_info_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let d: serde_json::Value = wire::read_value(r, &S_TO_DISPLAY_INFO_0)?;
        let primary_id: f64 = r.f64()?;
        let index: f64 = r.f64()?;
        let out = &port::to_display_info(d, primary_id, index)?;
        wire::write_value(w, out, &S_TO_DISPLAY_INFO_OUT)?;
        Ok(())
    })
}

static S_DISPLAY_TEXT_0: wire::Schema = wire::Schema::Dyn;

/// `displayText` over the binary wire.
#[napi(js_name = "displayTextWire")]
pub fn display_text_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let d: serde_json::Value = wire::read_value(r, &S_DISPLAY_TEXT_0)?;
        let out = &port::display_text(d)?;
        w.string16(out);
        Ok(())
    })
}

static S_HDMI_SETTINGS_ERROR_0: wire::Schema = wire::Schema::Dyn;
static S_HDMI_SETTINGS_ERROR_1: wire::Schema = wire::Schema::Dyn;
static S_HDMI_SETTINGS_ERROR_2: wire::Schema = wire::Schema::Dyn;

/// `hdmiSettingsError` over the binary wire.
#[napi(js_name = "hdmiSettingsErrorWire")]
pub fn hdmi_settings_error_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let v: serde_json::Value = wire::read_value(r, &S_HDMI_SETTINGS_ERROR_0)?;
        let displays: serde_json::Value = wire::read_value(r, &S_HDMI_SETTINGS_ERROR_1)?;
        let operator_id: serde_json::Value = wire::read_value(r, &S_HDMI_SETTINGS_ERROR_2)?;
        let out = &port::hdmi_settings_error(v, displays, operator_id)?;
        match out {
            Some(x0) => {
                w.tag(1);
                w.string16(x0);
            }
            None => w.tag(2),
        }
        Ok(())
    })
}

static S_RESOLVE_HDMI_0: wire::Schema = wire::Schema::Dyn;
static S_RESOLVE_HDMI_1: wire::Schema = wire::Schema::Dyn;
static S_RESOLVE_HDMI_OUT: wire::Schema = wire::Schema::Obj(&[
    ("enabled", wire::Schema::Bool),
    ("displayId", wire::Schema::OptJs(&wire::Schema::Num)),
]);

/// `resolveHdmi` over the binary wire.
#[napi(js_name = "resolveHdmiWire")]
pub fn resolve_hdmi_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let h: serde_json::Value = wire::read_value(r, &S_RESOLVE_HDMI_0)?;
        let displays: serde_json::Value = wire::read_value(r, &S_RESOLVE_HDMI_1)?;
        let operator_id: Option<serde_json::Value> = wire::read_dyn_opt(r)?;
        let out = &port::resolve_hdmi(h, displays, operator_id)?;
        wire::write_value(w, out, &S_RESOLVE_HDMI_OUT)?;
        Ok(())
    })
}
