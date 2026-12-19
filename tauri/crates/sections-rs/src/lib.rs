//! JS bindings for `src/shared/sections.ts`: generated from the signatures in `port.rs` by rust-anything.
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

/// `isOrderItem`.
#[napi(js_name = "isOrderItem")]
pub fn is_order_item(v: String) -> napi::Result<bool> {
    crate::run(move || {
        let v = crate::js::from_json(&v)?;
        let out = port::is_order_item(v)?;
        Ok(out)
    })
}

/// `orderItems`.
#[napi(js_name = "orderItems")]
pub fn order_items(deck_ids: Vec<String>, sections: String) -> napi::Result<String> {
    crate::run(move || {
        let sections = crate::js::from_json(&sections)?;
        let out = port::order_items(deck_ids, sections)?;
        crate::js::to_json(&out)
    })
}

/// `splitOrder`.
#[napi(js_name = "splitOrder")]
pub fn split_order(items: String, sections: String) -> napi::Result<String> {
    crate::run(move || {
        let items = crate::js::from_json(&items)?;
        let sections = crate::js::from_json(&sections)?;
        let out = port::split_order(items, sections)?;
        crate::js::to_json(&out)
    })
}

/// `sanitizeSections`.
#[napi(js_name = "sanitizeSections")]
pub fn sanitize_sections(raw: String, deck_count: f64) -> napi::Result<String> {
    crate::run(move || {
        let raw = crate::js::from_json(&raw)?;
        let out = port::sanitize_sections(raw, deck_count)?;
        crate::js::to_json(&out)
    })
}

/// `segmentsOf`.
#[napi(js_name = "segmentsOf")]
pub fn segments_of(decks: String, sections: String) -> napi::Result<String> {
    crate::run(move || {
        let decks = crate::js::from_json(&decks)?;
        let sections = crate::js::from_json(&sections)?;
        let out = port::segments_of(decks, sections)?;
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

static S_IS_ORDER_ITEM_0: wire::Schema = wire::Schema::Dyn;

/// `isOrderItem` over the binary wire.
#[napi(js_name = "isOrderItemWire")]
pub fn is_order_item_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let v: serde_json::Value = wire::read_value(r, &S_IS_ORDER_ITEM_0)?;
        let out = &port::is_order_item(v)?;
        wire::write_dyn(w, &serde_json::to_value(out).map_err(|e| e.to_string())?);
        Ok(())
    })
}

static S_ORDER_ITEMS_1: wire::Schema = wire::Schema::Dyn;
static S_ORDER_ITEMS_OUT: wire::Schema = wire::Schema::List(&wire::Schema::Dyn);

/// `orderItems` over the binary wire.
#[napi(js_name = "orderItemsWire")]
pub fn order_items_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let deck_ids: Vec<String> = r.list(|r| r.string16())?;
        let sections: serde_json::Value = wire::read_value(r, &S_ORDER_ITEMS_1)?;
        let out = &port::order_items(deck_ids, sections)?;
        w.tag(1);
        w.count(out.len());
        for x0 in out.iter() {
            wire::write_value(w, x0, S_ORDER_ITEMS_OUT.inner())?;
        }
        Ok(())
    })
}

static S_SPLIT_ORDER_0: wire::Schema = wire::Schema::List(&wire::Schema::Dyn);
static S_SPLIT_ORDER_1: wire::Schema = wire::Schema::List(&wire::Schema::Obj(&[
    ("id", wire::Schema::Str16),
    ("name", wire::Schema::Str16),
    ("at", wire::Schema::Num),
]));
static S_SPLIT_ORDER_OUT: wire::Schema = wire::Schema::Obj(&[
    ("deckIds", wire::Schema::List(&wire::Schema::Str16)),
    (
        "sections",
        wire::Schema::List(&wire::Schema::Obj(&[
            ("id", wire::Schema::Str16),
            ("name", wire::Schema::Str16),
            ("at", wire::Schema::Num),
        ])),
    ),
]);

/// `splitOrder` over the binary wire.
#[napi(js_name = "splitOrderWire")]
pub fn split_order_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let items: Vec<serde_json::Value> =
            r.list(|r| wire::read_value(r, S_SPLIT_ORDER_0.inner()))?;
        let sections: Vec<serde_json::Value> =
            r.list(|r| wire::read_value(r, S_SPLIT_ORDER_1.inner()))?;
        let out = &port::split_order(items, sections)?;
        wire::write_value(w, out, &S_SPLIT_ORDER_OUT)?;
        Ok(())
    })
}

static S_SANITIZE_SECTIONS_0: wire::Schema = wire::Schema::Dyn;
static S_SANITIZE_SECTIONS_OUT: wire::Schema = wire::Schema::List(&wire::Schema::Obj(&[
    ("id", wire::Schema::Str16),
    ("name", wire::Schema::Str16),
    ("at", wire::Schema::Num),
]));

/// `sanitizeSections` over the binary wire.
#[napi(js_name = "sanitizeSectionsWire")]
pub fn sanitize_sections_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let raw: serde_json::Value = wire::read_value(r, &S_SANITIZE_SECTIONS_0)?;
        let deck_count: f64 = r.f64()?;
        let out = &port::sanitize_sections(raw, deck_count)?;
        w.tag(1);
        w.count(out.len());
        for x0 in out.iter() {
            wire::write_value(w, x0, S_SANITIZE_SECTIONS_OUT.inner())?;
        }
        Ok(())
    })
}

static S_SEGMENTS_OF_0: wire::Schema = wire::Schema::Dyn;
static S_SEGMENTS_OF_1: wire::Schema = wire::Schema::Dyn;
static S_SEGMENTS_OF_OUT: wire::Schema = wire::Schema::List(&wire::Schema::Obj(&[
    (
        "section",
        wire::Schema::OptJs(&wire::Schema::Obj(&[
            ("id", wire::Schema::Str16),
            ("name", wire::Schema::Str16),
            ("at", wire::Schema::Num),
        ])),
    ),
    ("decks", wire::Schema::List(&wire::Schema::Dyn)),
]));

/// `segmentsOf` over the binary wire.
#[napi(js_name = "segmentsOfWire")]
pub fn segments_of_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let decks: serde_json::Value = wire::read_value(r, &S_SEGMENTS_OF_0)?;
        let sections: serde_json::Value = wire::read_value(r, &S_SEGMENTS_OF_1)?;
        let out = &port::segments_of(decks, sections)?;
        w.tag(1);
        w.count(out.len());
        for x0 in out.iter() {
            wire::write_value(w, x0, S_SEGMENTS_OF_OUT.inner())?;
        }
        Ok(())
    })
}
