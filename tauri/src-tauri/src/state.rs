//! Application state backed directly by the `program-rs` crate (ported from `src/shared/program.ts`
//! via `rust-anything`).

use crate::omt::OmtSender;
use crate::ppt::PptBridge;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

pub const EVENT_ID: &str = "proto-event-0001";

pub struct AppState {
    pub media_root: PathBuf,
    pub event: Value,
    pub decks: Vec<Value>,
    pub program: Value,
    pub settings: Value,
    pub hdmi_showing: bool,
    pub output_ready: bool,
    pub quiet: bool,
    #[cfg(feature = "e2e")]
    pub dispatch_error: Option<String>,
    pub web_url: String,
    pub control_port: u16,
    pub omt: Option<OmtSender>,
    pub omt_status: Value,
    pub ppt: Option<PptBridge>,
    pub ppt_status: Value,
    pub ppt_latest_jpeg: Arc<Mutex<Option<Vec<u8>>>>,
}

fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |d| (d.as_secs_f64() * 1000.0).floor())
}

pub fn initial_program_state(kv_url: Option<String>) -> Value {
    json!({
        "deckId": null,
        "index": 0,
        "shown": null,
        "frozen": false,
        "black": false,
        "kv": false,
        "kvUrl": kv_url,
        "transition": "cut",
        "autoAdvance": false,
        "take": 0,
        "webHold": false,
        "canvas": { "width": 1920, "height": 1080, "origin": "default" },
        "airEvent": EVENT_ID,
        "zoom": { "scale": 1, "cx": 0.5, "cy": 0.5 }
    })
}

fn load_decks_from_disk(media_root: &Path) -> Vec<Value> {
    let manifest = media_root.join("decks.json");
    if let Ok(text) = std::fs::read_to_string(&manifest)
        && let Ok(Value::Array(arr)) = serde_json::from_str::<Value>(&text)
    {
        return arr;
    }
    Vec::new()
}

impl AppState {
    pub fn new(media_root: PathBuf, web_url: String, control_port: u16) -> Self {
        let mut decks = load_decks_from_disk(&media_root);
        for d in &mut decks {
            if d.get("source").and_then(Value::as_str) == Some("web")
                && let Some(web) = d.get_mut("web").and_then(Value::as_object_mut)
            {
                web.insert("url".into(), json!(web_url));
            }
        }
        let kv_exists = media_root.join("kv").join(EVENT_ID).join("kv.jpg").exists();
        let kv_url = if kv_exists {
            Some(format!("http://slide.localhost/kv/{EVENT_ID}/kv.jpg"))
        } else {
            None
        };
        let deck_ids: Vec<Value> = decks
            .iter()
            .filter_map(|d| d.get("id").cloned())
            .collect();
        let event = json!({
            "id": EVENT_ID,
            "name": "Bridgecast Tauri Prototype",
            "createdAt": "2026-12-18T00:00:00Z",
            "deckIds": deck_ids,
            "sections": [],
            "kv": if kv_exists { Value::String("kv.jpg".into()) } else { Value::Null },
            "archived": false
        });
        let mut program = initial_program_state(kv_url);
        if let Ok(reconciled) = program_rs::port::reconcile(program.clone(), Value::Array(decks.clone())) {
            program = reconciled;
        }
        let settings = json!({
            "hdmi": { "enabled": true, "displayId": "proto-offscreen" },
            "audio": { "deviceId": null, "monitorDeviceId": null, "muted": false, "masterVolume": 100, "route": "local" },
            "omt": { "enabled": false, "name": "Bridgecast-Proto", "fps": 30, "contentOnly": false },
            "ndi": { "enabled": false, "name": "Bridgecast-Proto" },
            "canvas": { "width": 1920, "height": 1080 },
            "importFormat": "pptx",
            "headerHidden": [],
            "webChrome": false,
            "clicker": { "enabled": false, "keys": ["next", "prev"] }
        });

        Self {
            media_root,
            event,
            decks,
            program,
            settings,
            hdmi_showing: true,
            output_ready: false,
            quiet: false,
            #[cfg(feature = "e2e")]
            dispatch_error: None,
            web_url,
            control_port,
            omt: None,
            omt_status: json!({ "state": "off", "connections": 0, "address": null }),
            ppt: None,
            ppt_status: json!({
                "decks": {},
                "resumable": [],
                "helperError": null,
                "mirrorWarning": null,
                "engine": "powerpoint"
            }),
            ppt_latest_jpeg: Arc::new(Mutex::new(None)),
        }
    }

    pub fn dispatch(&mut self, action: Value) -> Result<Value, String> {
        #[cfg(feature = "e2e")]
        if let Some(msg) = &self.dispatch_error {
            return Err(msg.clone());
        }
        let next = program_rs::port::reduce(
            self.program.clone(),
            action,
            Value::Array(self.decks.clone()),
            Value::Array(Vec::new()),
            json!(now_ms()),
        )?;
        if !program_rs::js::is_undefined(&next) {
            self.program = next;
        }
        Ok(self.program.clone())
    }

    pub fn deck_by_id(&self, id: &str) -> Option<&Value> {
        self.decks
            .iter()
            .find(|d| d.get("id").and_then(Value::as_str) == Some(id))
    }

    pub fn session_payload(&self) -> Value {
        json!({
            "eventId": EVENT_ID,
            "state": self.program
        })
    }

    pub fn event_summary(&self) -> Value {
        json!([{
            "id": EVENT_ID,
            "name": "Bridgecast Tauri Prototype",
            "createdAt": "2026-12-18T00:00:00Z",
            "archived": false,
            "deckCount": self.decks.len(),
            "slideCount": self.decks.iter().filter_map(|d| d.get("slides").and_then(Value::as_array).map(Vec::len)).sum::<usize>(),
            "kv": self.event.get("kv").cloned().unwrap_or(Value::Null),
            "onAir": self.program.get("shown").is_some_and(|v| !v.is_null())
        }])
    }
}
