//! JS bindings for `src/shared/omt.ts`: generated from the signatures in `port.rs` by rust-anything.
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

/// `sanitizeOmt`.
#[napi(js_name = "sanitizeOmt")]
pub fn sanitize_omt(raw: String) -> napi::Result<String> {
    crate::run(move || {
        let raw = crate::js::from_json(&raw)?;
        let out = port::sanitize_omt(raw)?;
        crate::js::to_json(&out)
    })
}

/// `sanitizeNdi`.
#[napi(js_name = "sanitizeNdi")]
pub fn sanitize_ndi(raw: String) -> napi::Result<String> {
    crate::run(move || {
        let raw = crate::js::from_json(&raw)?;
        let out = port::sanitize_ndi(raw)?;
        crate::js::to_json(&out)
    })
}

/// `networkOn`.
#[napi(js_name = "networkOn")]
pub fn network_on(s: String) -> napi::Result<bool> {
    crate::run(move || {
        let s = crate::js::from_json(&s)?;
        let out = port::network_on(s)?;
        Ok(out)
    })
}

/// `restartAllowed`.
#[napi(js_name = "restartAllowed")]
pub fn restart_allowed(failures: Vec<f64>, now: f64) -> napi::Result<bool> {
    crate::run(move || {
        let out = port::restart_allowed(failures, now)?;
        Ok(out)
    })
}

/// `dropWarning`.
#[napi(js_name = "dropWarning")]
pub fn drop_warning(samples: String, fps: String, now: f64) -> napi::Result<bool> {
    crate::run(move || {
        let samples = crate::js::from_json(&samples)?;
        let fps = crate::js::from_json(&fps)?;
        let out = port::drop_warning(samples, fps, now)?;
        Ok(out)
    })
}

/// `audioPlan`.
#[napi(js_name = "audioPlan")]
pub fn audio_plan(
    role: String,
    hdmi_showing: bool,
    network_running: bool,
    route: String,
) -> napi::Result<String> {
    crate::run(move || {
        let out = port::audio_plan(role, hdmi_showing, network_running, route)?;
        crate::js::to_json(&out)
    })
}

/// `operatorPlays`.
#[napi(js_name = "operatorPlays")]
pub fn operator_plays(
    hdmi_showing: bool,
    network_running: bool,
    monitor: bool,
) -> napi::Result<String> {
    crate::run(move || {
        let out = port::operator_plays(hdmi_showing, network_running, monitor)?;
        crate::js::to_json(&out)
    })
}

/// `hasConnections`.
#[napi(js_name = "hasConnections")]
pub fn has_connections(omt: String, ndi: String) -> napi::Result<bool> {
    crate::run(move || {
        let omt = crate::js::from_json(&omt)?;
        let ndi = crate::js::from_json(&ndi)?;
        let out = port::has_connections(omt, ndi)?;
        Ok(out)
    })
}

/// `networkRunning`.
#[napi(js_name = "networkRunning")]
pub fn network_running(omt: String, ndi: String) -> napi::Result<bool> {
    crate::run(move || {
        let omt = crate::js::from_json(&omt)?;
        let ndi = crate::js::from_json(&ndi)?;
        let out = port::network_running(omt, ndi)?;
        Ok(out)
    })
}

/// `canvasChangeConfirm`.
#[napi(js_name = "canvasChangeConfirm")]
pub fn canvas_change_confirm(on_air: bool, receivers: bool) -> napi::Result<Option<String>> {
    crate::run(move || {
        let out = port::canvas_change_confirm(on_air, receivers)?;
        Ok(out)
    })
}

/// `omtBadge`.
#[napi(js_name = "omtBadge")]
pub fn omt_badge(s: String) -> napi::Result<String> {
    crate::run(move || {
        let s = crate::js::from_json(&s)?;
        let out = port::omt_badge(s)?;
        crate::js::to_json(&out)
    })
}

/// `ndiBadge`.
#[napi(js_name = "ndiBadge")]
pub fn ndi_badge(s: String) -> napi::Result<String> {
    crate::run(move || {
        let s = crate::js::from_json(&s)?;
        let out = port::ndi_badge(s)?;
        crate::js::to_json(&out)
    })
}

/// `netShortText`.
#[napi(js_name = "netShortText")]
pub fn net_short_text(name: String, s: String) -> napi::Result<String> {
    crate::run(move || {
        let s = crate::js::from_json(&s)?;
        let out = port::net_short_text(name, s)?;
        Ok(out)
    })
}

/// `noReceiversHint`.
#[napi(js_name = "noReceiversHint")]
pub fn no_receivers_hint(
    state: String,
    connections: f64,
    since: Option<f64>,
    now: f64,
) -> napi::Result<bool> {
    crate::run(move || {
        let state = crate::js::from_json(&state)?;
        let out = port::no_receivers_hint(state, connections, since, now)?;
        Ok(out)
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

static S_SANITIZE_OMT_0: wire::Schema = wire::Schema::Dyn;
static S_SANITIZE_OMT_OUT: wire::Schema = wire::Schema::Obj(&[
    ("enabled", wire::Schema::Bool),
    ("name", wire::Schema::Str16),
    ("fps", wire::Schema::Num),
]);

/// `sanitizeOmt` over the binary wire.
#[napi(js_name = "sanitizeOmtWire")]
pub fn sanitize_omt_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let raw: serde_json::Value = wire::read_value(r, &S_SANITIZE_OMT_0)?;
        let out = &port::sanitize_omt(raw)?;
        wire::write_value(w, out, &S_SANITIZE_OMT_OUT)?;
        Ok(())
    })
}

static S_SANITIZE_NDI_0: wire::Schema = wire::Schema::Dyn;
static S_SANITIZE_NDI_OUT: wire::Schema = wire::Schema::Obj(&[
    ("enabled", wire::Schema::Bool),
    ("name", wire::Schema::Str16),
]);

/// `sanitizeNdi` over the binary wire.
#[napi(js_name = "sanitizeNdiWire")]
pub fn sanitize_ndi_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let raw: serde_json::Value = wire::read_value(r, &S_SANITIZE_NDI_0)?;
        let out = &port::sanitize_ndi(raw)?;
        wire::write_value(w, out, &S_SANITIZE_NDI_OUT)?;
        Ok(())
    })
}

static S_NETWORK_ON_0: wire::Schema = wire::Schema::Dyn;

/// `networkOn` over the binary wire.
#[napi(js_name = "networkOnWire")]
pub fn network_on_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let s: serde_json::Value = wire::read_value(r, &S_NETWORK_ON_0)?;
        let out = &port::network_on(s)?;
        w.bool(*out);
        Ok(())
    })
}

/// `restartAllowed` over the binary wire.
#[napi(js_name = "restartAllowedWire")]
pub fn restart_allowed_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let failures: Vec<f64> = r.list(|r| r.f64())?;
        let now: f64 = r.f64()?;
        let out = &port::restart_allowed(failures, now)?;
        w.bool(*out);
        Ok(())
    })
}

static S_DROP_WARNING_0: wire::Schema = wire::Schema::Dyn;
static S_DROP_WARNING_1: wire::Schema = wire::Schema::Dyn;

/// `dropWarning` over the binary wire.
#[napi(js_name = "dropWarningWire")]
pub fn drop_warning_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let samples: serde_json::Value = wire::read_value(r, &S_DROP_WARNING_0)?;
        let fps: serde_json::Value = wire::read_value(r, &S_DROP_WARNING_1)?;
        let now: f64 = r.f64()?;
        let out = &port::drop_warning(samples, fps, now)?;
        w.bool(*out);
        Ok(())
    })
}

static S_AUDIO_PLAN_OUT: wire::Schema =
    wire::Schema::Obj(&[("local", wire::Schema::Bool), ("tap", wire::Schema::Bool)]);

/// `audioPlan` over the binary wire.
#[napi(js_name = "audioPlanWire")]
pub fn audio_plan_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let role: String = r.string16()?;
        let hdmi_showing: bool = r.bool()?;
        let network_running: bool = r.bool()?;
        let route: String = r.string16()?;
        let out = &port::audio_plan(role, hdmi_showing, network_running, route)?;
        wire::write_value(w, out, &S_AUDIO_PLAN_OUT)?;
        Ok(())
    })
}

static S_OPERATOR_PLAYS_OUT: wire::Schema =
    wire::Schema::Obj(&[("local", wire::Schema::Bool), ("auto", wire::Schema::Bool)]);

/// `operatorPlays` over the binary wire.
#[napi(js_name = "operatorPlaysWire")]
pub fn operator_plays_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let hdmi_showing: bool = r.bool()?;
        let network_running: bool = r.bool()?;
        let monitor: bool = r.bool()?;
        let out = &port::operator_plays(hdmi_showing, network_running, monitor)?;
        wire::write_value(w, out, &S_OPERATOR_PLAYS_OUT)?;
        Ok(())
    })
}

/// `hasConnections` over the binary wire.
#[napi(js_name = "hasConnectionsWire")]
pub fn has_connections_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let omt: Option<serde_json::Value> = wire::read_dyn_opt(r)?;
        let ndi: Option<serde_json::Value> = wire::read_dyn_opt(r)?;
        let out = &port::has_connections(omt, ndi)?;
        w.bool(*out);
        Ok(())
    })
}

/// `networkRunning` over the binary wire.
#[napi(js_name = "networkRunningWire")]
pub fn network_running_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let omt: Option<serde_json::Value> = wire::read_dyn_opt(r)?;
        let ndi: Option<serde_json::Value> = wire::read_dyn_opt(r)?;
        let out = &port::network_running(omt, ndi)?;
        w.bool(*out);
        Ok(())
    })
}

/// `canvasChangeConfirm` over the binary wire.
#[napi(js_name = "canvasChangeConfirmWire")]
pub fn canvas_change_confirm_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let on_air: bool = r.bool()?;
        let receivers: bool = r.bool()?;
        let out = &port::canvas_change_confirm(on_air, receivers)?;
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

static S_OMT_BADGE_OUT: wire::Schema =
    wire::Schema::Obj(&[("text", wire::Schema::Str16), ("tone", wire::Schema::Str16)]);

/// `omtBadge` over the binary wire.
#[napi(js_name = "omtBadgeWire")]
pub fn omt_badge_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let s: Option<serde_json::Value> = wire::read_dyn_opt(r)?;
        let out = &port::omt_badge(s)?;
        wire::write_value(w, out, &S_OMT_BADGE_OUT)?;
        Ok(())
    })
}

static S_NDI_BADGE_OUT: wire::Schema =
    wire::Schema::Obj(&[("text", wire::Schema::Str16), ("tone", wire::Schema::Str16)]);

/// `ndiBadge` over the binary wire.
#[napi(js_name = "ndiBadgeWire")]
pub fn ndi_badge_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let s: Option<serde_json::Value> = wire::read_dyn_opt(r)?;
        let out = &port::ndi_badge(s)?;
        wire::write_value(w, out, &S_NDI_BADGE_OUT)?;
        Ok(())
    })
}

/// `netShortText` over the binary wire.
#[napi(js_name = "netShortTextWire")]
pub fn net_short_text_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let name: String = r.string16()?;
        let s: Option<serde_json::Value> = wire::read_dyn_opt(r)?;
        let out = &port::net_short_text(name, s)?;
        w.string16(out);
        Ok(())
    })
}

static S_NO_RECEIVERS_HINT_0: wire::Schema = wire::Schema::Dyn;

/// `noReceiversHint` over the binary wire.
#[napi(js_name = "noReceiversHintWire")]
pub fn no_receivers_hint_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let state: serde_json::Value = wire::read_value(r, &S_NO_RECEIVERS_HINT_0)?;
        let connections: f64 = r.f64()?;
        let since: Option<f64> = r.opt_js(|r| r.f64())?;
        let now: f64 = r.f64()?;
        let out = &port::no_receivers_hint(state, connections, since, now)?;
        w.bool(*out);
        Ok(())
    })
}
