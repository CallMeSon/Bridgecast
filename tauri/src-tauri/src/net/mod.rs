//! Network output (OMT and NDI): port of `src/main/net-output.ts`, `omt/*.ts`, `ndi/*.ts`,
//! `net/*.ts`. One offscreen window feeds one worker thread that sends to every enabled target.

pub mod binding;
pub mod clock;
pub mod controller;
pub mod ndi;
pub mod omt_lib;
pub mod output;
pub mod sender;
pub mod types;
#[cfg(windows)]
pub mod window;

pub use types::{NetId, NetSettings, NetStatus};

use controller::OmtDebug;
use serde_json::{Value, json};

fn px_json(p: Option<[[u8; 3]; 3]>) -> Value {
    p.map_or(Value::Null, |p| json!(p.map(|c| c.to_vec())))
}

fn targets_json(d: &OmtDebug) -> Vec<Value> {
    d.frames
        .as_ref()
        .and_then(|f| f.extra.as_ref())
        .map(|e| {
            e.targets
                .iter()
                .map(|t| {
                    json!({
                        "id": t.id.map(NetId::as_str),
                        "count": t.count,
                        "formats": t.formats,
                        "last": t.last.map(|(w, h, f)| json!({ "width": w, "height": h, "fps": f })),
                        "lastPx": px_json(t.last_px),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// `globalThis.__pptOmt` of the Electron app (`OmtDebug`).
pub fn debug_json(d: &OmtDebug) -> Value {
    let frames = d.frames.as_ref().map(|f| {
        let mut v = json!({ "count": f.count, "sizes": f.sizes });
        if let Some(e) = &f.extra {
            v["firstPx"] = px_json(e.first_px);
            v["lastPx"] = px_json(e.last_px);
            v["blackAfterContent"] = json!(e.black_after_content);
            v["audioBlocks"] = json!(e.audio_blocks);
            v["audioPeak"] = json!(e.audio_peak);
            v["audioPeaks"] = json!(e.audio_peaks);
            v["lastAudioLen"] = json!(e.last_audio_len);
            v["targets"] = json!(targets_json(d));
        }
        v
    });
    json!({
        "status": d.status.to_json(),
        "ndiStatus": d.ndi_status.to_json(),
        "windowExists": d.window_exists,
        "ready": d.ready,
        "sending": d.sending,
        "workerStarts": d.worker_starts,
        "windowCreates": d.window_creates,
        "frames": frames,
        "workerAlive": d.worker_alive,
    })
}

/// `globalThis.__pptNet` of the Electron app.
pub fn net_json(d: &OmtDebug) -> Value {
    json!({ "windows": i32::from(d.window_exists), "targets": targets_json(d) })
}
