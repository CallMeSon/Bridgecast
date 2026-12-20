//! JS bindings for `src/main/web/host-rules.ts`: generated from the signatures in `port.rs` by rust-anything.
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

/// `webDeckName`.
#[napi(js_name = "webDeckName")]
pub fn web_deck_name(title: String, url: String) -> napi::Result<String> {
    crate::run(move || {
        let out = port::web_deck_name(title, url)?;
        Ok(out)
    })
}

/// `mergeDisableFeatures`.
#[napi(js_name = "mergeDisableFeatures")]
pub fn merge_disable_features(existing: String, feature: String) -> napi::Result<String> {
    crate::run(move || {
        let out = port::merge_disable_features(existing, feature)?;
        Ok(out)
    })
}

/// `isAppPageUrl`.
#[napi(js_name = "isAppPageUrl")]
pub fn is_app_page_url(url: String, app: String) -> napi::Result<bool> {
    crate::run(move || {
        let app = crate::js::from_json(&app)?;
        let out = port::is_app_page_url(url, app)?;
        Ok(out)
    })
}

/// `failLoadIsError`.
#[napi(js_name = "failLoadIsError")]
pub fn fail_load_is_error(error_code: f64, is_main_frame: bool) -> napi::Result<bool> {
    crate::run(move || {
        let out = port::fail_load_is_error(error_code, is_main_frame)?;
        Ok(out)
    })
}

/// `frameSenderAllowed`.
#[napi(js_name = "frameSenderAllowed")]
pub fn frame_sender_allowed(role: String, outputs_active: String) -> napi::Result<String> {
    crate::run(move || {
        let outputs_active = crate::js::from_json(&outputs_active)?;
        let out = port::frame_sender_allowed(role, outputs_active)?;
        crate::js::to_json(&out)
    })
}

/// `updateCaptureWarnings`.
#[napi(js_name = "updateCaptureWarnings")]
pub fn update_capture_warnings(
    list: String,
    output: Option<String>,
    deck_id: String,
    failed: bool,
    outputs_active: String,
    kind: Option<String>,
) -> napi::Result<String> {
    crate::run(move || {
        let list = crate::js::from_json(&list)?;
        let outputs_active = crate::js::from_json(&outputs_active)?;
        let out =
            port::update_capture_warnings(list, output, deck_id, failed, outputs_active, kind)?;
        crate::js::to_json(&out)
    })
}

/// `verificationWall`.
#[napi(js_name = "verificationWall")]
pub fn verification_wall(url: String) -> napi::Result<Option<String>> {
    crate::run(move || {
        let out = port::verification_wall(url)?;
        Ok(out)
    })
}

/// `holdBeforeNavigate`.
#[napi(js_name = "holdBeforeNavigate")]
pub fn hold_before_navigate(s: String) -> napi::Result<String> {
    crate::run(move || {
        let s = crate::js::from_json(&s)?;
        let out = port::hold_before_navigate(s)?;
        crate::js::to_json(&out)
    })
}

/// `prepareInputAllowed`.
#[napi(js_name = "prepareInputAllowed")]
pub fn prepare_input_allowed(
    role: String,
    deck_id: String,
    prepare_deck: Option<String>,
) -> napi::Result<bool> {
    crate::run(move || {
        let out = port::prepare_input_allowed(role, deck_id, prepare_deck)?;
        Ok(out)
    })
}

/// `heldAckRoles`.
#[napi(js_name = "heldAckRoles")]
pub fn held_ack_roles(outputs_active: String) -> napi::Result<Vec<String>> {
    crate::run(move || {
        let outputs_active = crate::js::from_json(&outputs_active)?;
        let out = port::held_ack_roles(outputs_active)?;
        Ok(out)
    })
}

/// `pageSizeWarning`.
#[napi(js_name = "pageSizeWarning")]
pub fn page_size_warning(
    actual: Vec<f64>,
    canvas: String,
) -> napi::Result<napi::bindgen_prelude::Either<String, ()>> {
    crate::run(move || {
        let canvas = crate::js::from_json(&canvas)?;
        let out = port::page_size_warning(actual, canvas)?;
        Ok(out.map_or(
            napi::bindgen_prelude::Either::B(()),
            napi::bindgen_prelude::Either::A,
        ))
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

/// `webDeckName` over the binary wire.
#[napi(js_name = "webDeckNameWire")]
pub fn web_deck_name_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let title: String = r.string16()?;
        let url: String = r.string16()?;
        let out = &port::web_deck_name(title, url)?;
        w.string16(out);
        Ok(())
    })
}

/// `mergeDisableFeatures` over the binary wire.
#[napi(js_name = "mergeDisableFeaturesWire")]
pub fn merge_disable_features_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let existing: String = r.string16()?;
        let feature: String = r.string16()?;
        let out = &port::merge_disable_features(existing, feature)?;
        w.string16(out);
        Ok(())
    })
}

static S_IS_APP_PAGE_URL_1: wire::Schema = wire::Schema::Dyn;

/// `isAppPageUrl` over the binary wire.
#[napi(js_name = "isAppPageUrlWire")]
pub fn is_app_page_url_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let url: String = r.string16()?;
        let app: serde_json::Value = wire::read_value(r, &S_IS_APP_PAGE_URL_1)?;
        let out = &port::is_app_page_url(url, app)?;
        w.bool(*out);
        Ok(())
    })
}

/// `failLoadIsError` over the binary wire.
#[napi(js_name = "failLoadIsErrorWire")]
pub fn fail_load_is_error_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let error_code: f64 = r.f64()?;
        let is_main_frame: bool = r.bool()?;
        let out = &port::fail_load_is_error(error_code, is_main_frame)?;
        w.bool(*out);
        Ok(())
    })
}

static S_FRAME_SENDER_ALLOWED_1: wire::Schema = wire::Schema::Dyn;
static S_FRAME_SENDER_ALLOWED_OUT: wire::Schema = wire::Schema::Bool;

/// `frameSenderAllowed` over the binary wire.
#[napi(js_name = "frameSenderAllowedWire")]
pub fn frame_sender_allowed_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let role: String = r.string16()?;
        let outputs_active: serde_json::Value = wire::read_value(r, &S_FRAME_SENDER_ALLOWED_1)?;
        let out = &port::frame_sender_allowed(role, outputs_active)?;
        wire::write_value(w, out, &S_FRAME_SENDER_ALLOWED_OUT)?;
        Ok(())
    })
}

static S_UPDATE_CAPTURE_WARNINGS_0: wire::Schema = wire::Schema::Dyn;
static S_UPDATE_CAPTURE_WARNINGS_4: wire::Schema = wire::Schema::Dyn;
static S_UPDATE_CAPTURE_WARNINGS_OUT: wire::Schema = wire::Schema::List(&wire::Schema::Obj(&[
    ("output", wire::Schema::Str16),
    ("deckId", wire::Schema::Str16),
    ("kind", wire::Schema::OptJs(&wire::Schema::Str16)),
]));

/// `updateCaptureWarnings` over the binary wire.
#[napi(js_name = "updateCaptureWarningsWire")]
pub fn update_capture_warnings_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let list: serde_json::Value = wire::read_value(r, &S_UPDATE_CAPTURE_WARNINGS_0)?;
        let output: Option<String> = r.opt_js(|r| r.string16())?;
        let deck_id: String = r.string16()?;
        let failed: bool = r.bool()?;
        let outputs_active: serde_json::Value = wire::read_value(r, &S_UPDATE_CAPTURE_WARNINGS_4)?;
        let kind: Option<String> = r.opt_js(|r| r.string16())?;
        let out =
            &port::update_capture_warnings(list, output, deck_id, failed, outputs_active, kind)?;
        w.tag(1);
        w.count(out.len());
        for x0 in out.iter() {
            wire::write_value(w, x0, S_UPDATE_CAPTURE_WARNINGS_OUT.inner())?;
        }
        Ok(())
    })
}

/// `verificationWall` over the binary wire.
#[napi(js_name = "verificationWallWire")]
pub fn verification_wall_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let url: String = r.string16()?;
        let out = &port::verification_wall(url)?;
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

static S_HOLD_BEFORE_NAVIGATE_0: wire::Schema = wire::Schema::Dyn;
static S_HOLD_BEFORE_NAVIGATE_OUT: wire::Schema = wire::Schema::Bool;

/// `holdBeforeNavigate` over the binary wire.
#[napi(js_name = "holdBeforeNavigateWire")]
pub fn hold_before_navigate_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let s: serde_json::Value = wire::read_value(r, &S_HOLD_BEFORE_NAVIGATE_0)?;
        let out = &port::hold_before_navigate(s)?;
        wire::write_value(w, out, &S_HOLD_BEFORE_NAVIGATE_OUT)?;
        Ok(())
    })
}

/// `prepareInputAllowed` over the binary wire.
#[napi(js_name = "prepareInputAllowedWire")]
pub fn prepare_input_allowed_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let role: String = r.string16()?;
        let deck_id: String = r.string16()?;
        let prepare_deck: Option<String> = r.opt_js(|r| r.string16())?;
        let out = &port::prepare_input_allowed(role, deck_id, prepare_deck)?;
        w.bool(*out);
        Ok(())
    })
}

static S_HELD_ACK_ROLES_0: wire::Schema = wire::Schema::Dyn;

/// `heldAckRoles` over the binary wire.
#[napi(js_name = "heldAckRolesWire")]
pub fn held_ack_roles_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let outputs_active: serde_json::Value = wire::read_value(r, &S_HELD_ACK_ROLES_0)?;
        let out = &port::held_ack_roles(outputs_active)?;
        w.tag(1);
        w.count(out.len());
        for x0 in out.iter() {
            w.string16(x0);
        }
        Ok(())
    })
}

static S_PAGE_SIZE_WARNING_1: wire::Schema = wire::Schema::Dyn;

/// `pageSizeWarning` over the binary wire.
#[napi(js_name = "pageSizeWarningWire")]
pub fn page_size_warning_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let actual: Vec<f64> = r.list(|r| r.f64())?;
        let canvas: serde_json::Value = wire::read_value(r, &S_PAGE_SIZE_WARNING_1)?;
        let out = &port::page_size_warning(actual, canvas)?;
        match out {
            Some(x0) => {
                w.tag(1);
                w.string16(x0);
            }
            None => w.tag(0),
        }
        Ok(())
    })
}
