//! JS bindings for `src/shared/update.ts`: generated from the signatures in `port.rs` by rust-anything.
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

/// `updateNotes`.
#[napi(js_name = "updateNotes")]
pub fn update_notes(status: String) -> napi::Result<String> {
    crate::run(move || {
        let status = crate::js::from_json(&status)?;
        let out = port::update_notes(status)?;
        Ok(out)
    })
}

/// `isUpdateSupported`.
#[napi(js_name = "isUpdateSupported")]
pub fn is_update_supported(status: String) -> napi::Result<bool> {
    crate::run(move || {
        let status = crate::js::from_json(&status)?;
        let out = port::is_update_supported(status)?;
        Ok(out)
    })
}

/// `isNewerVersion`.
#[napi(js_name = "isNewerVersion")]
pub fn is_newer_version(candidate: String, current: String) -> napi::Result<bool> {
    crate::run(move || {
        let out = port::is_newer_version(candidate, current)?;
        Ok(out)
    })
}

/// `isPrerelease`.
#[napi(js_name = "isPrerelease")]
pub fn is_prerelease(version: String) -> napi::Result<bool> {
    crate::run(move || {
        let out = port::is_prerelease(version)?;
        Ok(out)
    })
}

/// `releaseNotesText`.
#[napi(js_name = "releaseNotesText")]
pub fn release_notes_text(notes: String) -> napi::Result<String> {
    crate::run(move || {
        let out = port::release_notes_text(notes)?;
        Ok(out)
    })
}

/// `releaseNotesLines`.
#[napi(js_name = "releaseNotesLines")]
pub fn release_notes_lines(markdown: String) -> napi::Result<String> {
    crate::run(move || {
        let out = port::release_notes_lines(markdown)?;
        crate::js::to_json(&out)
    })
}

/// `canInstallNow`.
#[napi(js_name = "canInstallNow")]
pub fn can_install_now(state: String) -> napi::Result<bool> {
    crate::run(move || {
        let state = crate::js::from_json(&state)?;
        let out = port::can_install_now(state)?;
        Ok(out)
    })
}

/// `sanitizeUpdates`.
#[napi(js_name = "sanitizeUpdates")]
pub fn sanitize_updates(raw: String) -> napi::Result<String> {
    crate::run(move || {
        let raw = crate::js::from_json(&raw)?;
        let out = port::sanitize_updates(raw)?;
        crate::js::to_json(&out)
    })
}

/// `newestReleaseFor`.
#[napi(js_name = "newestReleaseFor")]
pub fn newest_release_for(releases: String, platform: String) -> napi::Result<String> {
    crate::run(move || {
        let releases = crate::js::from_json(&releases)?;
        let out = port::newest_release_for(releases, platform)?;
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

static S_UPDATE_NOTES_0: wire::Schema = wire::Schema::Dyn;

/// `updateNotes` over the binary wire.
#[napi(js_name = "updateNotesWire")]
pub fn update_notes_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let status: serde_json::Value = wire::read_value(r, &S_UPDATE_NOTES_0)?;
        let out = &port::update_notes(status)?;
        w.string16(out);
        Ok(())
    })
}

static S_IS_UPDATE_SUPPORTED_0: wire::Schema = wire::Schema::Dyn;

/// `isUpdateSupported` over the binary wire.
#[napi(js_name = "isUpdateSupportedWire")]
pub fn is_update_supported_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let status: serde_json::Value = wire::read_value(r, &S_IS_UPDATE_SUPPORTED_0)?;
        let out = &port::is_update_supported(status)?;
        w.bool(*out);
        Ok(())
    })
}

/// `isNewerVersion` over the binary wire.
#[napi(js_name = "isNewerVersionWire")]
pub fn is_newer_version_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let candidate: String = r.string16()?;
        let current: String = r.string16()?;
        let out = &port::is_newer_version(candidate, current)?;
        w.bool(*out);
        Ok(())
    })
}

/// `isPrerelease` over the binary wire.
#[napi(js_name = "isPrereleaseWire")]
pub fn is_prerelease_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let version: String = r.string16()?;
        let out = &port::is_prerelease(version)?;
        w.bool(*out);
        Ok(())
    })
}

/// `releaseNotesText` over the binary wire.
#[napi(js_name = "releaseNotesTextWire")]
pub fn release_notes_text_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let notes: String = r.string16()?;
        let out = &port::release_notes_text(notes)?;
        w.string16(out);
        Ok(())
    })
}

static S_RELEASE_NOTES_LINES_OUT: wire::Schema = wire::Schema::List(&wire::Schema::Obj(&[
    ("kind", wire::Schema::Str16),
    ("text", wire::Schema::Str16),
]));

/// `releaseNotesLines` over the binary wire.
#[napi(js_name = "releaseNotesLinesWire")]
pub fn release_notes_lines_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let markdown: String = r.string16()?;
        let out = &port::release_notes_lines(markdown)?;
        w.tag(1);
        w.count(out.len());
        for x0 in out.iter() {
            wire::write_value(w, x0, S_RELEASE_NOTES_LINES_OUT.inner())?;
        }
        Ok(())
    })
}

static S_CAN_INSTALL_NOW_0: wire::Schema = wire::Schema::Dyn;

/// `canInstallNow` over the binary wire.
#[napi(js_name = "canInstallNowWire")]
pub fn can_install_now_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let state: serde_json::Value = wire::read_value(r, &S_CAN_INSTALL_NOW_0)?;
        let out = &port::can_install_now(state)?;
        w.bool(*out);
        Ok(())
    })
}

static S_SANITIZE_UPDATES_0: wire::Schema = wire::Schema::Dyn;
static S_SANITIZE_UPDATES_OUT: wire::Schema =
    wire::Schema::Obj(&[("skippedVersion", wire::Schema::OptJs(&wire::Schema::Str16))]);

/// `sanitizeUpdates` over the binary wire.
#[napi(js_name = "sanitizeUpdatesWire")]
pub fn sanitize_updates_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let raw: serde_json::Value = wire::read_value(r, &S_SANITIZE_UPDATES_0)?;
        let out = &port::sanitize_updates(raw)?;
        wire::write_value(w, out, &S_SANITIZE_UPDATES_OUT)?;
        Ok(())
    })
}

static S_NEWEST_RELEASE_FOR_0: wire::Schema = wire::Schema::List(&wire::Schema::Obj(&[
    ("tag", wire::Schema::Str16),
    ("draft", wire::Schema::Bool),
    ("prerelease", wire::Schema::Bool),
    ("body", wire::Schema::Str16),
    ("assets", wire::Schema::List(&wire::Schema::Str16)),
]));
static S_NEWEST_RELEASE_FOR_OUT: wire::Schema = wire::Schema::OptJs(&wire::Schema::Obj(&[
    ("tag", wire::Schema::Str16),
    ("draft", wire::Schema::Bool),
    ("prerelease", wire::Schema::Bool),
    ("body", wire::Schema::Str16),
    ("assets", wire::Schema::List(&wire::Schema::Str16)),
]));

/// `newestReleaseFor` over the binary wire.
#[napi(js_name = "newestReleaseForWire")]
pub fn newest_release_for_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let releases: Vec<serde_json::Value> =
            r.list(|r| wire::read_value(r, S_NEWEST_RELEASE_FOR_0.inner()))?;
        let platform: String = r.string16()?;
        let out = &port::newest_release_for(releases, platform)?;
        match out {
            Some(x0) => {
                w.tag(1);
                wire::write_value(w, x0, S_NEWEST_RELEASE_FOR_OUT.inner())?;
            }
            None => w.tag(2),
        }
        Ok(())
    })
}
