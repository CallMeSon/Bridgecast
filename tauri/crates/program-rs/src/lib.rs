//! JS bindings for `src/shared/program.ts`: generated from the signatures in `port.rs` by rust-anything.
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

/// `kvOnAir`.
#[napi(js_name = "kvOnAir")]
pub fn kv_on_air(s: String) -> napi::Result<bool> {
    crate::run(move || {
        let s = crate::js::from_json(&s)?;
        let out = port::kv_on_air(s)?;
        Ok(out)
    })
}

/// `zoomApplies`.
#[napi(js_name = "zoomApplies")]
pub fn zoom_applies(s: String) -> napi::Result<bool> {
    crate::run(move || {
        let s = crate::js::from_json(&s)?;
        let out = port::zoom_applies(s)?;
        Ok(out)
    })
}

/// `segmentOfDeck`.
#[napi(js_name = "segmentOfDeck")]
pub fn segment_of_deck(decks: String, sections: String, deck_id: String) -> napi::Result<f64> {
    crate::run(move || {
        let decks = crate::js::from_json(&decks)?;
        let sections = crate::js::from_json(&sections)?;
        let deck_id = crate::js::from_json(&deck_id)?;
        let out = port::segment_of_deck(decks, sections, deck_id)?;
        Ok(out)
    })
}

/// `locateShown`.
#[napi(js_name = "locateShown")]
pub fn locate_shown(shown: String, deck: String) -> napi::Result<String> {
    crate::run(move || {
        let shown = crate::js::from_json(&shown)?;
        let deck = crate::js::from_json(&deck)?;
        let out = port::locate_shown(shown, deck)?;
        crate::js::to_json(&out)
    })
}

/// `followSlideOrder`.
#[napi(js_name = "followSlideOrder")]
pub fn follow_slide_order(state: String, deck_id: String, order: Vec<f64>) -> napi::Result<String> {
    crate::run(move || {
        let state = crate::js::from_json(&state)?;
        let out = port::follow_slide_order(state, deck_id, order)?;
        crate::js::to_json(&out)
    })
}

/// `pendingTake`.
#[napi(js_name = "pendingTake")]
pub fn pending_take(state: String, decks: String) -> napi::Result<bool> {
    crate::run(move || {
        let state = crate::js::from_json(&state)?;
        let decks = crate::js::from_json(&decks)?;
        let out = port::pending_take(state, decks)?;
        Ok(out)
    })
}

/// `webKey`.
#[napi(js_name = "webKey")]
pub fn web_key(state: String, decks: String, action: String) -> napi::Result<Option<String>> {
    crate::run(move || {
        let state = crate::js::from_json(&state)?;
        let decks = crate::js::from_json(&decks)?;
        let action = crate::js::from_json(&action)?;
        let out = port::web_key(state, decks, action)?;
        Ok(out)
    })
}

/// `reduce`.
#[napi(js_name = "reduce")]
pub fn reduce(
    state: String,
    action: String,
    decks: String,
    sections: String,
    now: String,
) -> napi::Result<String> {
    crate::run(move || {
        let state = crate::js::from_json(&state)?;
        let action = crate::js::from_json(&action)?;
        let decks = crate::js::from_json(&decks)?;
        let sections = crate::js::from_json(&sections)?;
        let now = crate::js::from_json(&now)?;
        let out = port::reduce(state, action, decks, sections, now)?;
        crate::js::to_json(&out)
    })
}

/// `reconcile`.
#[napi(js_name = "reconcile")]
pub fn reconcile(state: String, decks: String) -> napi::Result<String> {
    crate::run(move || {
        let state = crate::js::from_json(&state)?;
        let decks = crate::js::from_json(&decks)?;
        let out = port::reconcile(state, decks)?;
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

static S_KV_ON_AIR_0: wire::Schema = wire::Schema::Dyn;

/// `kvOnAir` over the binary wire.
#[napi(js_name = "kvOnAirWire")]
pub fn kv_on_air_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let s: serde_json::Value = wire::read_value(r, &S_KV_ON_AIR_0)?;
        let out = &port::kv_on_air(s)?;
        w.bool(*out);
        Ok(())
    })
}

static S_ZOOM_APPLIES_0: wire::Schema = wire::Schema::Dyn;

/// `zoomApplies` over the binary wire.
#[napi(js_name = "zoomAppliesWire")]
pub fn zoom_applies_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let s: serde_json::Value = wire::read_value(r, &S_ZOOM_APPLIES_0)?;
        let out = &port::zoom_applies(s)?;
        w.bool(*out);
        Ok(())
    })
}

static S_SEGMENT_OF_DECK_0: wire::Schema = wire::Schema::Dyn;
static S_SEGMENT_OF_DECK_1: wire::Schema = wire::Schema::Dyn;
static S_SEGMENT_OF_DECK_2: wire::Schema = wire::Schema::Dyn;

/// `segmentOfDeck` over the binary wire.
#[napi(js_name = "segmentOfDeckWire")]
pub fn segment_of_deck_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let decks: serde_json::Value = wire::read_value(r, &S_SEGMENT_OF_DECK_0)?;
        let sections: serde_json::Value = wire::read_value(r, &S_SEGMENT_OF_DECK_1)?;
        let deck_id: serde_json::Value = wire::read_value(r, &S_SEGMENT_OF_DECK_2)?;
        let out = &port::segment_of_deck(decks, sections, deck_id)?;
        w.f64(*out);
        Ok(())
    })
}

static S_LOCATE_SHOWN_OUT: wire::Schema = wire::Schema::OptJs(&wire::Schema::Obj(&[
    ("deckId", wire::Schema::Str16),
    ("index", wire::Schema::Num),
    ("file", wire::Schema::Str16),
    ("video", wire::Schema::OptJs(&wire::Schema::Str16)),
    ("fit", wire::Schema::OptJs(&wire::Schema::Str16)),
    (
        "audio",
        wire::Schema::OptJs(&wire::Schema::Obj(&[
            ("volume", wire::Schema::Num),
            ("muted", wire::Schema::Bool),
        ])),
    ),
    (
        "web",
        wire::Schema::OptJs(&wire::Schema::Obj(&[("deckId", wire::Schema::Str16)])),
    ),
    ("step", wire::Schema::OptJs(&wire::Schema::Num)),
    ("playback", wire::Schema::OptJs(&wire::Schema::Str16)),
]));

/// `locateShown` over the binary wire.
#[napi(js_name = "locateShownWire")]
pub fn locate_shown_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let shown: Option<serde_json::Value> = wire::read_dyn_opt(r)?;
        let deck: Option<serde_json::Value> = wire::read_dyn_opt(r)?;
        let out = &port::locate_shown(shown, deck)?;
        match out {
            Some(x0) => {
                w.tag(1);
                wire::write_value(w, x0, S_LOCATE_SHOWN_OUT.inner())?;
            }
            None => w.tag(2),
        }
        Ok(())
    })
}

static S_FOLLOW_SLIDE_ORDER_0: wire::Schema = wire::Schema::Dyn;
static S_FOLLOW_SLIDE_ORDER_OUT: wire::Schema = wire::Schema::Obj(&[
    ("deckId", wire::Schema::OptJs(&wire::Schema::Str16)),
    ("index", wire::Schema::Num),
    (
        "shown",
        wire::Schema::OptJs(&wire::Schema::Obj(&[
            ("deckId", wire::Schema::Str16),
            ("index", wire::Schema::Num),
            ("file", wire::Schema::Str16),
            ("video", wire::Schema::OptJs(&wire::Schema::Str16)),
            ("fit", wire::Schema::OptJs(&wire::Schema::Str16)),
            (
                "audio",
                wire::Schema::OptJs(&wire::Schema::Obj(&[
                    ("volume", wire::Schema::Dyn),
                    ("muted", wire::Schema::Dyn),
                ])),
            ),
            (
                "web",
                wire::Schema::OptJs(&wire::Schema::Obj(&[("deckId", wire::Schema::Str16)])),
            ),
            ("step", wire::Schema::OptJs(&wire::Schema::Num)),
            ("playback", wire::Schema::OptJs(&wire::Schema::Str16)),
        ])),
    ),
    ("frozen", wire::Schema::Bool),
    ("black", wire::Schema::Bool),
    ("kv", wire::Schema::Bool),
    ("kvUrl", wire::Schema::OptJs(&wire::Schema::Str16)),
    ("transition", wire::Schema::Str16),
    ("autoAdvance", wire::Schema::Bool),
    ("take", wire::Schema::Num),
    ("webHold", wire::Schema::Bool),
    (
        "canvas",
        wire::Schema::Obj(&[("origin", wire::Schema::Str16)]),
    ),
    ("airEvent", wire::Schema::OptJs(&wire::Schema::Str16)),
    (
        "zoom",
        wire::Schema::Obj(&[
            ("scale", wire::Schema::Num),
            ("cx", wire::Schema::Num),
            ("cy", wire::Schema::Num),
        ]),
    ),
    (
        "media",
        wire::Schema::OptJs(&wire::Schema::Obj(&[
            ("playing", wire::Schema::Bool),
            ("at", wire::Schema::Num),
            ("since", wire::Schema::Num),
            ("loop", wire::Schema::Bool),
            ("seek", wire::Schema::Num),
            ("duration", wire::Schema::Num),
        ])),
    ),
]);

/// `followSlideOrder` over the binary wire.
#[napi(js_name = "followSlideOrderWire")]
pub fn follow_slide_order_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let state: serde_json::Value = wire::read_value(r, &S_FOLLOW_SLIDE_ORDER_0)?;
        let deck_id: String = r.string16()?;
        let order: Vec<f64> = r.list(|r| r.f64())?;
        let out = &port::follow_slide_order(state, deck_id, order)?;
        wire::write_value(w, out, &S_FOLLOW_SLIDE_ORDER_OUT)?;
        Ok(())
    })
}

static S_PENDING_TAKE_0: wire::Schema = wire::Schema::Dyn;
static S_PENDING_TAKE_1: wire::Schema = wire::Schema::Dyn;

/// `pendingTake` over the binary wire.
#[napi(js_name = "pendingTakeWire")]
pub fn pending_take_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let state: serde_json::Value = wire::read_value(r, &S_PENDING_TAKE_0)?;
        let decks: serde_json::Value = wire::read_value(r, &S_PENDING_TAKE_1)?;
        let out = &port::pending_take(state, decks)?;
        w.bool(*out);
        Ok(())
    })
}

static S_WEB_KEY_0: wire::Schema = wire::Schema::Dyn;
static S_WEB_KEY_1: wire::Schema = wire::Schema::Dyn;
static S_WEB_KEY_2: wire::Schema = wire::Schema::Dyn;

/// `webKey` over the binary wire.
#[napi(js_name = "webKeyWire")]
pub fn web_key_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let state: serde_json::Value = wire::read_value(r, &S_WEB_KEY_0)?;
        let decks: serde_json::Value = wire::read_value(r, &S_WEB_KEY_1)?;
        let action: serde_json::Value = wire::read_value(r, &S_WEB_KEY_2)?;
        let out = &port::web_key(state, decks, action)?;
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

static S_REDUCE_0: wire::Schema = wire::Schema::Dyn;
static S_REDUCE_1: wire::Schema = wire::Schema::Dyn;
static S_REDUCE_2: wire::Schema = wire::Schema::Dyn;
static S_REDUCE_3: wire::Schema = wire::Schema::Dyn;
static S_REDUCE_4: wire::Schema = wire::Schema::Dyn;
static S_REDUCE_OUT: wire::Schema = wire::Schema::Obj(&[
    ("deckId", wire::Schema::OptJs(&wire::Schema::Str16)),
    ("index", wire::Schema::Num),
    (
        "shown",
        wire::Schema::OptJs(&wire::Schema::Obj(&[
            ("deckId", wire::Schema::Str16),
            ("index", wire::Schema::Num),
            ("file", wire::Schema::Str16),
            ("video", wire::Schema::OptJs(&wire::Schema::Str16)),
            ("fit", wire::Schema::OptJs(&wire::Schema::Str16)),
            (
                "audio",
                wire::Schema::OptJs(&wire::Schema::Obj(&[
                    ("volume", wire::Schema::Dyn),
                    ("muted", wire::Schema::Dyn),
                ])),
            ),
            (
                "web",
                wire::Schema::OptJs(&wire::Schema::Obj(&[("deckId", wire::Schema::Str16)])),
            ),
            ("step", wire::Schema::OptJs(&wire::Schema::Num)),
            ("playback", wire::Schema::OptJs(&wire::Schema::Str16)),
        ])),
    ),
    ("frozen", wire::Schema::Bool),
    ("black", wire::Schema::Bool),
    ("kv", wire::Schema::Bool),
    ("kvUrl", wire::Schema::OptJs(&wire::Schema::Str16)),
    ("transition", wire::Schema::Str16),
    ("autoAdvance", wire::Schema::Bool),
    ("take", wire::Schema::Num),
    ("webHold", wire::Schema::Bool),
    (
        "canvas",
        wire::Schema::Obj(&[("origin", wire::Schema::Str16)]),
    ),
    ("airEvent", wire::Schema::OptJs(&wire::Schema::Str16)),
    (
        "zoom",
        wire::Schema::Obj(&[
            ("scale", wire::Schema::Num),
            ("cx", wire::Schema::Num),
            ("cy", wire::Schema::Num),
        ]),
    ),
    (
        "media",
        wire::Schema::OptJs(&wire::Schema::Obj(&[
            ("playing", wire::Schema::Bool),
            ("at", wire::Schema::Num),
            ("since", wire::Schema::Num),
            ("loop", wire::Schema::Bool),
            ("seek", wire::Schema::Num),
            ("duration", wire::Schema::Num),
        ])),
    ),
]);

/// `reduce` over the binary wire.
#[napi(js_name = "reduceWire")]
pub fn reduce_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let state: serde_json::Value = wire::read_value(r, &S_REDUCE_0)?;
        let action: serde_json::Value = wire::read_value(r, &S_REDUCE_1)?;
        let decks: serde_json::Value = wire::read_value(r, &S_REDUCE_2)?;
        let sections: serde_json::Value = wire::read_value(r, &S_REDUCE_3)?;
        let now: serde_json::Value = wire::read_value(r, &S_REDUCE_4)?;
        let out = &port::reduce(state, action, decks, sections, now)?;
        wire::write_value(w, out, &S_REDUCE_OUT)?;
        Ok(())
    })
}

static S_RECONCILE_0: wire::Schema = wire::Schema::Dyn;
static S_RECONCILE_1: wire::Schema = wire::Schema::Dyn;
static S_RECONCILE_OUT: wire::Schema = wire::Schema::Obj(&[
    ("deckId", wire::Schema::OptJs(&wire::Schema::Str16)),
    ("index", wire::Schema::Num),
    (
        "shown",
        wire::Schema::OptJs(&wire::Schema::Obj(&[
            ("deckId", wire::Schema::Str16),
            ("index", wire::Schema::Num),
            ("file", wire::Schema::Str16),
            ("video", wire::Schema::OptJs(&wire::Schema::Str16)),
            ("fit", wire::Schema::OptJs(&wire::Schema::Str16)),
            (
                "audio",
                wire::Schema::OptJs(&wire::Schema::Obj(&[
                    ("volume", wire::Schema::Dyn),
                    ("muted", wire::Schema::Dyn),
                ])),
            ),
            (
                "web",
                wire::Schema::OptJs(&wire::Schema::Obj(&[("deckId", wire::Schema::Str16)])),
            ),
            ("step", wire::Schema::OptJs(&wire::Schema::Num)),
            ("playback", wire::Schema::OptJs(&wire::Schema::Str16)),
        ])),
    ),
    ("frozen", wire::Schema::Bool),
    ("black", wire::Schema::Bool),
    ("kv", wire::Schema::Bool),
    ("kvUrl", wire::Schema::OptJs(&wire::Schema::Str16)),
    ("transition", wire::Schema::Str16),
    ("autoAdvance", wire::Schema::Bool),
    ("take", wire::Schema::Num),
    ("webHold", wire::Schema::Bool),
    (
        "canvas",
        wire::Schema::Obj(&[("origin", wire::Schema::Str16)]),
    ),
    ("airEvent", wire::Schema::OptJs(&wire::Schema::Str16)),
    (
        "zoom",
        wire::Schema::Obj(&[
            ("scale", wire::Schema::Num),
            ("cx", wire::Schema::Num),
            ("cy", wire::Schema::Num),
        ]),
    ),
    (
        "media",
        wire::Schema::OptJs(&wire::Schema::Obj(&[
            ("playing", wire::Schema::Bool),
            ("at", wire::Schema::Num),
            ("since", wire::Schema::Num),
            ("loop", wire::Schema::Bool),
            ("seek", wire::Schema::Num),
            ("duration", wire::Schema::Num),
        ])),
    ),
]);

/// `reconcile` over the binary wire.
#[napi(js_name = "reconcileWire")]
pub fn reconcile_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let state: serde_json::Value = wire::read_value(r, &S_RECONCILE_0)?;
        let decks: serde_json::Value = wire::read_value(r, &S_RECONCILE_1)?;
        let out = &port::reconcile(state, decks)?;
        wire::write_value(w, out, &S_RECONCILE_OUT)?;
        Ok(())
    })
}
