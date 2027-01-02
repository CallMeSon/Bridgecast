//! Application state combining the disk-backed `Library`, `SettingsStore`, and the `program-rs`
//! reducer (ported from `src/main/state.ts` and `src/shared/program.ts`).

use crate::hdmi::HdmiManager;
#[cfg(feature = "e2e")]
use crate::import::FakePptxImport;
use crate::import::ImportJob;
use crate::library::{Library, PageStaging, now_ms};
use crate::clicker::ClickerHandle;
use crate::crash::Handoff;
use crate::net::controller::NetHandle;
use crate::slideshow::{SlideShowHandle, fake::FakeEngine};
use crate::settings::SettingsStore;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::mpsc::Sender;
use std::sync::Arc;

#[derive(Clone, Debug)]
struct Position {
    deck_id: Option<String>,
    index: i64,
}

pub fn kv_image_url(event_id: &str, file: &str) -> String {
    #[cfg(windows)]
    {
        format!("http://slide.localhost/kv/{event_id}/{file}")
    }
    #[cfg(not(windows))]
    {
        format!("slide://localhost/kv/{event_id}/{file}")
    }
}

pub fn initial_program_state(auto_advance: bool) -> Value {
    json!({
        "deckId": null,
        "index": 0,
        "shown": null,
        "frozen": false,
        "black": false,
        "kv": false,
        "kvUrl": null,
        "transition": "cut",
        "autoAdvance": auto_advance,
        "take": 0,
        "webHold": false,
        "webPageSounds": false,
        "canvas": { "width": 1920, "height": 1080, "origin": "default" },
        "airEvent": null,
        "zoom": { "scale": 1, "cx": 0.5, "cy": 0.5 }
    })
}

pub struct AppState {
    pub data_root: PathBuf,
    pub lib: Library,
    pub settings: SettingsStore,
    pub active_event: Option<String>,
    positions: HashMap<String, Position>,
    pub program: Value,
    pub program_version: u64,
    last_emitted_program: Option<(u64, Value)>,
    pub output_owner: Option<String>,
    pub staging: PageStaging,
    pub hdmi: HdmiManager,
    pub import_tx: Option<Sender<ImportJob>>,
    pub quiet: bool,
    #[cfg(feature = "e2e")]
    pub dispatch_error: Option<String>,
    #[cfg(feature = "e2e")]
    pub fake_pptx_import: Option<FakePptxImport>,
    /// The decks whose captured pictures a test makes itself.
    #[cfg(feature = "e2e")]
    pub fake_streams: std::collections::HashSet<String>,
    /// Test override for the URL opened by `web_account_open_login` (never set in production).
    #[cfg(feature = "e2e")]
    pub e2e_login_url: Option<String>,
    pub web_url: String,
    pub net: Option<NetHandle>,
    pub clicker: Option<ClickerHandle>,
    /// The native slideshow manager; without one no slide show opens and native decks play as images.
    pub slideshow: Option<SlideShowHandle>,
    /// The in-memory engine behind `slideshow` (tests only).
    pub engine_fake: Option<FakeEngine>,
    /// `SlideshowStatus.engine`: which program plays PowerPoint decks since this start.
    pub engine_name: &'static str,
    /// The real PowerPoint behind `slideshow`: its sound and the pictures of its shows.
    pub powerpoint: Option<Arc<crate::slideshow::output::PowerPoint>>,
    /// The web page host (ready gate and HOLD); `None` = no page backend, so a web deck never
    /// becomes ready and never goes on air.
    pub web: Option<Arc<crate::web::WebHost>>,
    /// Waits for output windows to pause a live web page before navigation (`web:held`).
    pub web_held_acks: Arc<crate::web::HeldAcks>,
    /// The website login the console waits for.
    pub web_login: crate::web::accounts::WebLogin,
    /// Active capture warnings reported by HDMI/OMT output windows (`web:captureWarnings`).
    pub web_capture_warnings: Vec<Value>,
    /// Last broadcast `{ hdmi, omt }` active outputs pair (`web:outputs`).
    pub last_web_outputs: Option<(bool, bool)>,
    /// Keeps the displays on while an output is on.
    #[cfg(windows)]
    pub keep_awake: crate::keep_awake::KeepAwake<std::os::windows::io::OwnedHandle>,
    /// Edit in PowerPoint and Revert; `None` = not started yet.
    pub editor: Option<Arc<crate::slideshow::editor::DeckEditor>>,
    /// Update state machine; `None` = this build cannot self-update (reports `unsupported`).
    pub updater: Option<std::sync::Arc<crate::updater::UpdateManager>>,
    /// Said once on the console after a crash restart.
    pub recovery_notice: Option<String>,
}

impl AppState {
    pub fn new(data_root: PathBuf, web_url: String) -> Result<Self, String> {
        let lib = Library::new(data_root.clone())?;
        let settings = SettingsStore::new(&data_root);
        let active_event = lib
            .list_events()
            .first()
            .and_then(|e| e.get("id").and_then(Value::as_str))
            .map(ToString::to_string);
        let init_prog = initial_program_state(settings.auto_advance());

        let hdmi_settings = settings.get()["hdmi"].clone();
        let mut st = Self {
            data_root,
            lib,
            settings,
            active_event,
            positions: HashMap::new(),
            program: init_prog,
            program_version: 0,
            last_emitted_program: None,
            output_owner: None,
            staging: PageStaging::new(),
            hdmi: HdmiManager::new(hdmi_settings, false),
            import_tx: None,
            quiet: false,
            #[cfg(feature = "e2e")]
            dispatch_error: None,
            #[cfg(feature = "e2e")]
            fake_pptx_import: None,
            #[cfg(feature = "e2e")]
            fake_streams: Default::default(),
            #[cfg(feature = "e2e")]
            e2e_login_url: std::env::var("BRIDGECAST_E2E_LOGIN_URL")
                .ok()
                .filter(|s| !s.is_empty()),
            web_url,
            net: None,
            clicker: None,
            slideshow: None,
            engine_fake: None,
            engine_name: "powerpoint",
            powerpoint: None,
            web: None,
            web_held_acks: Arc::new(crate::web::HeldAcks::new()),
            web_login: Default::default(),
            web_capture_warnings: Vec::new(),
            last_web_outputs: None,
            #[cfg(windows)]
            keep_awake: crate::keep_awake::KeepAwake::new(),
            editor: None,
            updater: None,
            recovery_notice: None,
        };
        st.program = st.normalize(st.program.clone());
        st.output_owner = st
            .program
            .get("airEvent")
            .and_then(Value::as_str)
            .map(ToString::to_string);
        Ok(st)
    }

    pub fn active_decks(&mut self) -> Vec<Value> {
        match &self.active_event {
            Some(id) => self.lib.get_decks(id).unwrap_or_default(),
            None => Vec::new(),
        }
    }

    pub fn active_sections(&self) -> Vec<Value> {
        self.active_event
            .as_deref()
            .and_then(|id| self.lib.find_event(id))
            .and_then(|e| e.get("sections"))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
    }

    fn kv_url_of(&self, event_id: &str) -> Option<String> {
        let ev = self.lib.find_event(event_id)?;
        let file = ev.get("kv")?.as_str()?;
        Some(kv_image_url(event_id, file))
    }

    fn active_kv_url(&self) -> Option<String> {
        self.active_event
            .as_deref()
            .and_then(|id| self.kv_url_of(id))
    }

    fn kv_owner(&self, url: Option<&str>) -> Option<String> {
        let target = url?;
        for ev in self.lib.list_events() {
            if let (Some(id), Some(file)) = (
                ev.get("id").and_then(Value::as_str),
                ev.get("kv").and_then(Value::as_str),
            ) && kv_image_url(id, file) == target
            {
                return Some(id.to_string());
            }
        }
        None
    }

    fn locate(&mut self, s: &Value) -> Value {
        let Some(shown) = s.get("shown").filter(|v| !v.is_null()) else {
            return Value::Null;
        };
        let Some(deck_id) = shown.get("deckId").and_then(Value::as_str) else {
            return Value::Null;
        };
        // The files of a removed deck may still be there.
        if self.lib.event_of_deck(deck_id).is_none() {
            return Value::Null;
        }
        let Ok(deck) = self.lib.get_deck(deck_id) else {
            return Value::Null;
        };
        program_rs::port::locate_shown(Some(shown.clone()), Some(deck))
            .ok()
            .flatten()
            .unwrap_or(Value::Null)
    }

    fn resolve_air(&self, s: &Value) -> (Value, Value, bool, Value) {
        let events = self.lib.list_events();
        let has = |id: Option<&str>| -> Option<String> {
            let id = id?;
            events
                .iter()
                .any(|e| e.get("id").and_then(Value::as_str) == Some(id))
                .then(|| id.to_string())
        };
        let prev = has(s.get("airEvent").and_then(Value::as_str));
        let kv_flag = s.get("kv").and_then(Value::as_bool).unwrap_or(false);
        let black = s.get("black").and_then(Value::as_bool).unwrap_or(false);
        let s_kv_url = s
            .get("kvUrl")
            .and_then(Value::as_str)
            .map(ToString::to_string);
        let pressed = kv_flag && !black && s_kv_url.is_some();
        let shown = s.get("shown").filter(|v| !v.is_null());

        let air = if pressed {
            self.kv_owner(s_kv_url.as_deref())
                .or_else(|| self.active_event.clone())
        } else if let Some(sh) = shown {
            sh.get("deckId")
                .and_then(Value::as_str)
                .and_then(|did| self.lib.event_of_deck(did))
                .or(prev)
                .or_else(|| self.active_event.clone())
        } else {
            prev.or_else(|| self.active_event.clone())
        };

        let kv_url = if pressed {
            s_kv_url
        } else {
            self.active_kv_url()
        };
        let canvas_event = if pressed || shown.is_some() {
            air.as_deref().or(self.active_event.as_deref())
        } else {
            self.active_event.as_deref()
        };
        let ev_canvas = canvas_event
            .and_then(|id| self.lib.find_event(id))
            .and_then(|e| e.get("canvas"))
            .cloned();
        let resolved_canvas = canvas_rs::port::resolve_canvas(ev_canvas, self.settings.canvas())
            .unwrap_or_else(|_| json!({ "width": 1920, "height": 1080, "origin": "default" }));

        let air_val = air.map(Value::String).unwrap_or(Value::Null);
        let kv_url_val = kv_url.clone().map(Value::String).unwrap_or(Value::Null);
        let kv_out = kv_flag && kv_url.is_some();
        (air_val, kv_url_val, kv_out, resolved_canvas)
    }

    fn apply_air(&self, mut s: Value) -> Value {
        let (air, kv_url, kv, canvas) = self.resolve_air(&s);
        if let Some(obj) = s.as_object_mut() {
            obj.insert("airEvent".into(), air);
            obj.insert("kvUrl".into(), kv_url);
            obj.insert("kv".into(), Value::Bool(kv));
            obj.insert("canvas".into(), canvas);
        }
        s
    }

    pub fn normalize(&mut self, s: Value) -> Value {
        let mut without_shown = s.clone();
        if let Some(obj) = without_shown.as_object_mut() {
            obj.insert("shown".into(), Value::Null);
        }
        let decks = self.active_decks();
        let mut pos = program_rs::port::reconcile(without_shown, Value::Array(decks))
            .unwrap_or_else(|_| s.clone());
        let shown = self.locate(&s);
        let web_hold = s.get("webHold").and_then(Value::as_bool).unwrap_or(false)
            && shown.get("web").is_some_and(|w| !w.is_null());
        if let Some(obj) = pos.as_object_mut() {
            obj.insert("shown".into(), shown);
            obj.insert("webHold".into(), Value::Bool(web_hold));
        }
        self.apply_air(pos)
    }

    /// Commits `next`, returning `(state, changed, newly_changed_air_event)`.
    fn commit(&mut self, next: Value) -> (Value, bool, Option<String>) {
        if next == self.program {
            return (self.program.clone(), false, None);
        }
        self.program = next;
        self.program_version = self.program_version.saturating_add(1);
        let new_owner = self
            .program
            .get("airEvent")
            .and_then(Value::as_str)
            .map(ToString::to_string);
        let owner_changed = if new_owner != self.output_owner {
            self.output_owner = new_owner.clone();
            new_owner
        } else {
            None
        };
        (self.program.clone(), true, owner_changed)
    }

    pub fn dispatch(&mut self, action: Value) -> Result<(Value, bool, Option<String>), String> {
        #[cfg(feature = "e2e")]
        if let Some(msg) = &self.dispatch_error {
            return Err(msg.clone());
        }
        let action_type = action.get("type").and_then(Value::as_str).unwrap_or("").to_string();
        let decks = self.active_decks();
        let sections = self.active_sections();
        // A live web page owns Next/Prev: one press is one arrow key, the position never moves.
        // With Interact on, no arrow key is sent (the reducer keeps the state as it is).
        if let Some(key) = program_rs::port::web_key(
            self.program.clone(),
            Value::Array(decks.clone()),
            action.clone(),
        )? && let Some(deck_id) = self.program["shown"]["deckId"].as_str()
            // `web_key` already proved the deck is the web deck on air.
            && !self.web.as_ref().is_some_and(|w| w.interact_on(deck_id))
        {
            if let Some(web) = &self.web {
                web.key(deck_id, &key);
            }
            return Ok((self.program.clone(), false, None));
        }
        let next = program_rs::port::reduce(
            self.program.clone(),
            action,
            Value::Array(decks),
            Value::Array(sections),
            json!(now_ms() as f64),
        )?;
        if program_rs::js::is_undefined(&next) {
            return Ok((self.program.clone(), false, None));
        }
        let mut next = next;
        // Engine gate: a native slide taken while its slide show is not ready plays as images
        // (never black, never desktop).
        let action_type = action_type.as_str();
        if let Some(nat) = next.get("shown").filter(|v| v.is_object()).cloned()
            && nat["playback"].as_str() == Some("native")
            && Some(&nat) != self.program.get("shown")
            && action_type != "enginePosition"
            && !nat["deckId"]
                .as_str()
                .is_some_and(|id| self.slideshow.as_ref().is_some_and(|s| s.ready(id)))
        {
            if action_type == "resumeNative" {
                return Ok((self.program.clone(), false, None));
            }
            program_rs::port::play_as_images(&self.program, &mut next);
        }
        // Ready gate: a web page goes on air only once it is loaded and a frame was captured.
        let web_ready = |id: &str| self.web.as_ref().is_some_and(|w| w.ready(id));
        let web_id = next["shown"]["web"]["deckId"].as_str().map(ToString::to_string);
        if let Some(id) = &web_id {
            let hidden = |s: &Value| {
                s["black"].as_bool() == Some(true)
                    || program_rs::port::kv_on_air(s.clone()).unwrap_or(false)
            };
            let cur = &self.program;
            // A take of a page that is not ready is refused. K or B going off would show the
            // page again: only when it is ready. Unfreeze keeps the same `shown`: refused until
            // the page is ready, the output stays frozen.
            let refused = (next["shown"] != cur["shown"] && !web_ready(id))
                || (hidden(cur) && !hidden(&next) && !web_ready(id))
                || (cur["frozen"].as_bool() == Some(true)
                    && next["frozen"].as_bool() != Some(true)
                    && !hidden(&next)
                    && !web_ready(id));
            if refused {
                return Ok((self.program.clone(), false, None));
            }
        }
        // Resume web only once the page has recovered.
        if action_type == "resumeWeb"
            && let Some(held) = self.program["shown"]["web"]["deckId"].as_str()
            && !web_ready(held)
        {
            return Ok((self.program.clone(), false, None));
        }
        if let Some(aa) = next.get("autoAdvance").and_then(Value::as_bool)
            && aa != self.settings.auto_advance()
        {
            let _ = self.settings.save_auto_advance(aa);
        }
        let normalized = self.apply_air(next);
        Ok(self.commit(normalized))
    }

    /// Web pages play on this PC by themselves (`webPageSounds`): set once, when the pages' host
    /// starts.
    pub fn set_web_page_sounds(&mut self, on: bool) {
        self.program["webPageSounds"] = Value::Bool(on);
    }

    /// HOLD: the live web page failed; the output keeps its last good frame. Only the web host
    /// sets it, and only while a web deck is on air; it never ends by itself.
    pub fn set_web_hold(&mut self, on: bool) -> (Value, bool, Option<String>) {
        if on && self.program["shown"]["web"].is_null() {
            return (self.program.clone(), false, None);
        }
        let mut next = self.program.clone();
        next["webHold"] = Value::Bool(on);
        self.commit(next)
    }

    pub fn set_event(&mut self, event_id: &str) -> Result<(Value, bool, Option<String>), String> {
        let _ = self.lib.get_decks(event_id)?;
        if let Some(cur_id) = &self.active_event {
            self.positions.insert(
                cur_id.clone(),
                Position {
                    deck_id: self
                        .program
                        .get("deckId")
                        .and_then(Value::as_str)
                        .map(ToString::to_string),
                    index: self
                        .program
                        .get("index")
                        .and_then(Value::as_i64)
                        .unwrap_or(0),
                },
            );
        }
        self.active_event = Some(event_id.to_string());
        let pos = self.positions.get(event_id).cloned().unwrap_or(Position {
            deck_id: None,
            index: 0,
        });
        let mut next = self.program.clone();
        if let Some(obj) = next.as_object_mut() {
            obj.insert(
                "deckId".into(),
                pos.deck_id.map(Value::String).unwrap_or(Value::Null),
            );
            obj.insert("index".into(), json!(pos.index));
        }
        let normalized = self.normalize(next);
        Ok(self.commit(normalized))
    }

    pub fn refresh(&mut self) -> (Value, bool, Option<String>) {
        let normalized = self.normalize(self.program.clone());
        self.commit(normalized)
    }

    pub fn reorder_slides(
        &mut self,
        deck_id: &str,
        order: &[usize],
    ) -> Result<(Value, bool, Option<String>), String> {
        self.lib.reorder_slides(deck_id, order)?;
        for pos in self.positions.values_mut() {
            if pos.deck_id.as_deref() == Some(deck_id)
                && let Some(new_idx) = order.iter().position(|&o| o == pos.index as usize)
            {
                pos.index = new_idx as i64;
            }
        }
        let order_f64: Vec<f64> = order.iter().map(|&i| i as f64).collect();
        let followed = program_rs::port::follow_slide_order(
            self.program.clone(),
            deck_id.to_string(),
            order_f64,
        )
        .unwrap_or_else(|_| self.program.clone());
        let normalized = self.normalize(followed);
        Ok(self.commit(normalized))
    }

    pub fn set_kv(
        &mut self,
        event_id: &str,
        src_path: &str,
    ) -> Result<(Value, Value, bool, Option<String>), String> {
        let before = self.kv_url_of(event_id);
        let ev = self.lib.set_kv(event_id, src_path)?;
        let kv_on_air = program_rs::port::kv_on_air(self.program.clone()).unwrap_or(false);
        let on_air = before.is_some()
            && before.as_deref() == self.program.get("kvUrl").and_then(Value::as_str)
            && kv_on_air;
        let mut next = self.program.clone();
        if on_air
            && let Some(file) = ev.get("kv").and_then(Value::as_str)
            && let Some(obj) = next.as_object_mut()
        {
            obj.insert("kvUrl".into(), Value::String(kv_image_url(event_id, file)));
        }
        let normalized = self.normalize(next);
        let (prog, changed, owner) = self.commit(normalized);
        Ok((ev, prog, changed, owner))
    }

    pub fn clear_kv(
        &mut self,
        event_id: &str,
    ) -> Result<(Value, Value, bool, Option<String>), String> {
        let before = self.kv_url_of(event_id);
        let ev = self.lib.clear_kv(event_id)?;
        let kv_on_air = program_rs::port::kv_on_air(self.program.clone()).unwrap_or(false);
        let mut next = self.program.clone();
        if before.is_some()
            && before.as_deref() == next.get("kvUrl").and_then(Value::as_str)
            && kv_on_air
            && let Some(obj) = next.as_object_mut()
        {
            obj.insert("kv".into(), Value::Bool(false));
            if obj.get("shown").is_none_or(Value::is_null) {
                obj.insert("black".into(), Value::Bool(true));
            }
            obj.insert("kvUrl".into(), Value::Null);
        }
        let normalized = self.normalize(next);
        let (prog, changed, owner) = self.commit(normalized);
        Ok((ev, prog, changed, owner))
    }

    pub fn remove_event(
        &mut self,
        event_id: &str,
    ) -> Result<(Value, bool, Option<String>), String> {
        let air = self.program.get("airEvent").and_then(Value::as_str);
        let shown = self.program.get("shown").is_some_and(|v| !v.is_null());
        let kv_on_air = program_rs::port::kv_on_air(self.program.clone()).unwrap_or(false);
        let kv_url = self.program.get("kvUrl").and_then(Value::as_str);
        if (air == Some(event_id) && shown)
            || (kv_on_air && self.kv_owner(kv_url).as_deref() == Some(event_id))
        {
            return Err(
                "This event is on air. Take a slide of another event, then delete it.".into(),
            );
        }
        let decks: Vec<String> = self
            .lib
            .find_event(event_id)
            .and_then(|e| e["deckIds"].as_array())
            .map(|ids| ids.iter().filter_map(|id| Some(id.as_str()?.to_string())).collect())
            .unwrap_or_default();
        self.lib.delete_event(event_id)?;
        if let Some(editor) = &self.editor {
            for id in decks.iter().filter(|id| self.lib.event_of_deck(id).is_none()) {
                editor.forget(id);
            }
        }
        self.positions.remove(event_id);
        let mut next = self.program.clone();
        if self.active_event.as_deref() == Some(event_id) {
            self.active_event = self
                .lib
                .list_events()
                .first()
                .and_then(|e| e.get("id").and_then(Value::as_str))
                .map(ToString::to_string);
            let pos = self
                .active_event
                .as_deref()
                .and_then(|id| self.positions.get(id))
                .cloned()
                .unwrap_or(Position {
                    deck_id: None,
                    index: 0,
                });
            if let Some(obj) = next.as_object_mut() {
                obj.insert(
                    "deckId".into(),
                    pos.deck_id.map(Value::String).unwrap_or(Value::Null),
                );
                obj.insert("index".into(), json!(pos.index));
            }
        }
        if air == Some(event_id)
            && let Some(obj) = next.as_object_mut()
        {
            obj.insert("airEvent".into(), Value::Null);
        }
        let normalized = self.normalize(next);
        Ok(self.commit(normalized))
    }

    pub fn remember_output(&mut self, patch: Value) {
        if let Some(owner) = self
            .program
            .get("airEvent")
            .and_then(Value::as_str)
            .map(ToString::to_string)
        {
            self.lib.patch_event_outputs(&owner, &patch);
        }
    }

    /// Applies an event's saved `outputs` (`hdmi`, `omt`, `ndi`) to machine settings when that
    /// event becomes the output owner. Returns `Some(updated_settings)` if any output changed.
    pub fn apply_event_outputs(&mut self, event_id: &str) -> Option<Value> {
        let wanted = self
            .lib
            .find_event(event_id)
            .and_then(|e| e.get("outputs"))
            .cloned()?;
        let cur = self.settings.get();
        let mut changed = false;

        if let Some(want_omt) = wanted.get("omt").and_then(Value::as_bool)
            && cur
                .get("omt")
                .and_then(|o| o.get("enabled"))
                .and_then(Value::as_bool)
                != Some(want_omt)
        {
            let mut omt = cur.get("omt").cloned().unwrap_or_else(|| json!({}));
            if let Some(o) = omt.as_object_mut() {
                o.insert("enabled".into(), Value::Bool(want_omt));
            }
            if self.settings.save_omt(omt).is_ok() {
                changed = true;
            }
        }
        if let Some(want_ndi) = wanted.get("ndi").and_then(Value::as_bool)
            && cur
                .get("ndi")
                .and_then(|o| o.get("enabled"))
                .and_then(Value::as_bool)
                != Some(want_ndi)
        {
            let mut ndi = cur.get("ndi").cloned().unwrap_or_else(|| json!({}));
            if let Some(o) = ndi.as_object_mut() {
                o.insert("enabled".into(), Value::Bool(want_ndi));
            }
            if self.settings.save_ndi(ndi).is_ok() {
                changed = true;
            }
        }
        if let Some(want_hdmi) = wanted.get("hdmi").and_then(Value::as_bool)
            && !want_hdmi
            && cur
                .get("hdmi")
                .and_then(|o| o.get("enabled"))
                .and_then(Value::as_bool)
                == Some(true)
        {
            let mut hdmi = cur.get("hdmi").cloned().unwrap_or_else(|| json!({}));
            if let Some(o) = hdmi.as_object_mut() {
                o.insert("enabled".into(), Value::Bool(false));
            }
            if let Ok(saved) = self.settings.save_hdmi(hdmi) {
                self.hdmi.settings = saved["hdmi"].clone();
                changed = true;
            }
        }
        changed.then(|| self.settings.get())
    }

    /// What a restart needs to put the same thing on air (`crash.rs` fills in the rest). Outputs,
    /// sound and canvas are settings, which are on disk already.
    pub fn handoff(&self) -> Handoff {
        Handoff {
            event: self.active_event.clone(),
            positions: self
                .positions
                .iter()
                .map(|(event, p)| (event.clone(), p.deck_id.clone(), p.index))
                .collect(),
            program: self.program.clone(),
            pages: self.web.as_ref().map(|w| w.addresses()).unwrap_or_default(),
            ..Handoff::default()
        }
    }

    /// Takes over what a crashed process had on air. Whatever no longer exists (an event, a deck,
    /// a key visual) is left out and the rest comes back.
    pub fn resume(&mut self, handoff: &Handoff) {
        if let Some(event) = &handoff.event
            && self.lib.find_event(event).is_some()
        {
            self.active_event = Some(event.clone());
        }
        self.positions = handoff
            .positions
            .iter()
            .map(|(event, deck_id, index)| {
                let position = Position {
                    deck_id: deck_id.clone(),
                    index: *index,
                };
                (event.clone(), position)
            })
            .collect();
        if handoff.program.is_object() {
            let mut program = handoff.program.clone();
            // The clock runs on from where the crash left it.
            if program["media"]["playing"] == true {
                program["media"]["since"] = json!(now_ms());
            }
            let frozen = program["frozen"] == true;
            let mut program = self.normalize(program);
            // `normalize` checks the operator position without `shown`, and so lets go of a
            // freeze. Here the held slide is what has to come back.
            if frozen && !program["shown"].is_null() && !program["deckId"].is_null() {
                program["frozen"] = json!(true);
            }
            // A page that is loading again is not for the audience: it waits on HOLD, with the
            // picture taken at the crash, until the operator presses Resume web.
            if !program["shown"]["web"].is_null() {
                program["webHold"] = json!(true);
            }
            self.program = program;
            self.program_version = self.program_version.saturating_add(1);
            self.last_emitted_program = None;
            self.output_owner = self
                .program
                .get("airEvent")
                .and_then(Value::as_str)
                .map(ToString::to_string);
        }
        self.recovery_notice =
            Some("Bridgecast recovered from a crash. Check the output and the sound.".into());
    }

    /// The notice of a crash restart, once: a reloaded console does not say it again.
    pub fn take_recovery_notice(&mut self) -> Option<String> {
        self.recovery_notice.take()
    }

    pub fn session_payload(&self) -> Value {
        json!({
            "eventId": self.active_event,
            "state": self.program,
            "version": self.program_version
        })
    }

    /// Builds the `program:state` wire payload: full snapshot on first broadcast, then a
    /// versioned delta patch against the last broadcast state.
    pub fn build_program_broadcast(&mut self) -> Value {
        let v = self.program_version;
        let wire = match &self.last_emitted_program {
            Some((base, prev)) => diff_program_state(prev, &self.program, *base, v),
            None => json!({ "kind": "full", "v": v, "state": self.program }),
        };
        self.last_emitted_program = Some((v, self.program.clone()));
        wire
    }
}

/// Computes a compact versioned patch from `prev` to `next` (top-level keys plus nested `shown`
/// keys when both states have an object `shown`).
pub fn diff_program_state(prev: &Value, next: &Value, base: u64, version: u64) -> Value {
    let (Some(po), Some(no)) = (prev.as_object(), next.as_object()) else {
        return json!({ "kind": "full", "v": version, "state": next });
    };
    let mut set = serde_json::Map::new();
    let mut unset: Vec<Value> = Vec::new();
    let mut shown_set = serde_json::Map::new();
    let mut shown_unset: Vec<Value> = Vec::new();

    for (k, nv) in no {
        match po.get(k) {
            Some(pv) if pv == nv => {}
            Some(Value::Object(ps)) if k == "shown" && nv.is_object() => {
                if let Some(ns) = nv.as_object() {
                    for (sk, snv) in ns {
                        if ps.get(sk) != Some(snv) {
                            shown_set.insert(sk.clone(), snv.clone());
                        }
                    }
                    for sk in ps.keys() {
                        if !ns.contains_key(sk) {
                            shown_unset.push(Value::String(sk.clone()));
                        }
                    }
                }
            }
            _ => {
                set.insert(k.clone(), nv.clone());
            }
        }
    }
    for k in po.keys() {
        if !no.contains_key(k) {
            unset.push(Value::String(k.clone()));
        }
    }

    let mut out = serde_json::Map::new();
    out.insert("kind".into(), Value::String("delta".into()));
    out.insert("base".into(), json!(base));
    out.insert("v".into(), json!(version));
    if !set.is_empty() {
        out.insert("set".into(), Value::Object(set));
    }
    if !unset.is_empty() {
        out.insert("unset".into(), Value::Array(unset));
    }
    if !shown_set.is_empty() {
        out.insert("shownSet".into(), Value::Object(shown_set));
    }
    if !shown_unset.is_empty() {
        out.insert("shownUnset".into(), Value::Array(shown_unset));
    }
    Value::Object(out)
}

#[derive(Debug, PartialEq, Eq)]
pub enum DeltaApply {
    Applied,
    Stale,
    NeedsResync,
}

/// Applies a wire message (matching `tauri/src/program-delta.ts`) to a client's `(version, state)`.
pub fn apply_program_wire(
    local_version: &mut Option<u64>,
    local_state: &mut Option<Value>,
    wire: &Value,
) -> DeltaApply {
    match wire.get("kind").and_then(Value::as_str) {
        Some("full") => {
            let Some(v) = wire.get("v").and_then(Value::as_u64) else {
                return DeltaApply::NeedsResync;
            };
            if local_version.is_some_and(|cur| v < cur) {
                return DeltaApply::Stale;
            }
            let Some(state) = wire.get("state") else {
                return DeltaApply::NeedsResync;
            };
            *local_version = Some(v);
            *local_state = Some(state.clone());
            DeltaApply::Applied
        }
        Some("delta") => {
            let (Some(base), Some(v)) = (
                wire.get("base").and_then(Value::as_u64),
                wire.get("v").and_then(Value::as_u64),
            ) else {
                return DeltaApply::NeedsResync;
            };
            let Some(cur_v) = *local_version else {
                return DeltaApply::NeedsResync;
            };
            if v <= cur_v {
                return DeltaApply::Stale;
            }
            if base != cur_v {
                return DeltaApply::NeedsResync;
            }
            let Some(state) = local_state.as_mut() else {
                return DeltaApply::NeedsResync;
            };
            apply_patch_fields(state, wire);
            *local_version = Some(v);
            DeltaApply::Applied
        }
        _ => {
            *local_state = Some(wire.clone());
            DeltaApply::Applied
        }
    }
}

/// Applies delta patch fields onto `state` without checking version (used internally after checks,
/// and in tests to demonstrate what happens when version checks are omitted).
pub fn apply_patch_fields(state: &mut Value, wire: &Value) {
    let Some(obj) = state.as_object_mut() else {
        return;
    };
    if let Some(set) = wire.get("set").and_then(Value::as_object) {
        for (k, v) in set {
            obj.insert(k.clone(), v.clone());
        }
    }
    if let Some(unset) = wire.get("unset").and_then(Value::as_array) {
        for k in unset.iter().filter_map(Value::as_str) {
            obj.remove(k);
        }
    }
    if let Some(shown_set) = wire.get("shownSet").and_then(Value::as_object)
        && let Some(shown) = obj.get_mut("shown").and_then(Value::as_object_mut)
    {
        for (k, v) in shown_set {
            shown.insert(k.clone(), v.clone());
        }
    }
    if let Some(shown_unset) = wire.get("shownUnset").and_then(Value::as_array)
        && let Some(shown) = obj.get_mut("shown").and_then(Value::as_object_mut)
    {
        for k in shown_unset.iter().filter_map(Value::as_str) {
            shown.remove(k);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const EVENT: &str = "44444444-4444-4444-8444-444444444444";
    const DECK: &str = "11111111-1111-4111-8111-111111111111";

    /// A data folder with one event holding one deck of this shape.
    fn one_deck(mut meta: Value) -> tempfile::TempDir {
        let dir = tempfile::tempdir().expect("temp dir");
        let folder = dir.path().join("decks").join(DECK);
        std::fs::create_dir_all(&folder).expect("deck folder");
        meta["id"] = json!(DECK);
        std::fs::write(folder.join("deck.json"), meta.to_string()).expect("deck");
        let events = json!([{ "id": EVENT, "name": "E", "deckIds": [DECK] }]);
        std::fs::write(dir.path().join("events.json"), events.to_string()).expect("events");
        dir
    }

    fn start(dir: &tempfile::TempDir) -> AppState {
        AppState::new(dir.path().to_path_buf(), String::new()).expect("state")
    }

    #[test]
    fn a_crash_restart_brings_a_web_page_back_on_hold() {
        let dir = one_deck(json!({ "name": "W", "source": "web", "width": 960, "height": 540,
            "web": { "url": "https://a.example/" }, "slides": [{ "file": "001.png" }] }));
        // A take needs a page that is ready, so the handoff of a page on air is written here.
        let mut on_air = start(&dir).handoff();
        on_air.program["shown"] = json!({ "deckId": DECK, "index": 0, "file": "001.png",
            "web": { "deckId": DECK } });
        on_air.program["airEvent"] = json!(EVENT);

        let mut after = start(&dir);
        after.resume(&on_air);

        assert_eq!(after.program["shown"]["file"], json!("001.png"));
        assert_eq!(after.program["webHold"], json!(true));
    }

    #[test]
    fn the_recovery_notice_is_said_once() {
        let dir = one_deck(json!({ "name": "D", "source": "folder", "width": 960, "height": 540,
            "slides": [{ "file": "001.png" }] }));
        let mut after = start(&dir);
        after.resume(&start(&dir).handoff());

        assert!(after.take_recovery_notice().is_some());
        assert_eq!(after.take_recovery_notice(), None, "a reloaded console repeats it");
    }

    #[test]
    fn a_removed_deck_leaves_the_output_before_its_files_are_deleted() {
        let dir = one_deck(json!({ "name": "D", "source": "folder", "width": 960, "height": 540,
            "slides": [{ "file": "001.png" }] }));
        let mut st = start(&dir);
        st.dispatch(json!({ "type": "take", "deckId": DECK, "file": "001.png" }))
            .expect("take");
        let folder = st.lib.remove_deck(EVENT, DECK).expect("remove");
        assert!(folder.exists());

        let (program, changed, _) = st.refresh();

        assert!(changed);
        assert_eq!(program["shown"], Value::Null);
    }

    #[test]
    fn a_crash_restart_keeps_the_picture_frozen() {
        let slides = json!([{ "file": "001.png" }, { "file": "002.png" }]);
        let dir = one_deck(json!({ "name": "D", "source": "folder", "width": 960, "height": 540,
            "slides": slides }));
        let mut before = start(&dir);
        for action in [
            json!({ "type": "take", "deckId": DECK, "file": "001.png" }),
            json!({ "type": "toggleFreeze" }),
            json!({ "type": "next" }),
        ] {
            before.dispatch(action).expect("dispatch");
        }
        let mut after = start(&dir);
        after.resume(&before.handoff());

        assert_eq!(after.program["frozen"], json!(true));
        assert_eq!(after.program["shown"]["file"], json!("001.png"));
        assert_eq!(after.program["index"], json!(1));
    }

    #[test]
    fn real_program_state_does_not_grow_with_deck_count_and_deltas_reconstruct_exact_state() {
        let dir = tempfile::tempdir().expect("temp dir");
        let mut lib = Library::new(dir.path().to_path_buf()).expect("lib");
        let ev = lib.create_event("Show", 1_700_000_000_000, None).expect("ev");
        let ev_id = ev["id"].as_str().unwrap().to_string();
        let mut deck_ids = Vec::new();
        for i in 0..50 {
            let d = lib
                .add_rendered_deck(
                    &ev_id,
                    &format!("Deck {i:02}"),
                    "image",
                    1920,
                    1080,
                    vec![vec![1], vec![2], vec![3]],
                    None,
                    &[],
                    None,
                )
                .expect("deck");
            deck_ids.push(d["id"].as_str().unwrap().to_string());
        }
        lib.compact_events().expect("compact");
        drop(lib);

        let mut st = start(&dir);
        // Real ProgramState carries no decks array: size is bounded (~500 B) even with 50 decks.
        assert!(st.program.get("decks").is_none());
        let first_wire = st.build_program_broadcast();
        assert_eq!(first_wire["kind"], json!("full"));
        let mut client_v: Option<u64> = None;
        let mut client_state: Option<Value> = None;
        assert_eq!(
            apply_program_wire(&mut client_v, &mut client_state, &first_wire),
            DeltaApply::Applied
        );
        assert_eq!(client_state.as_ref(), Some(&st.program));

        let actions = [
            json!({ "type": "take", "deckId": deck_ids[0], "file": "001.png" }),
            json!({ "type": "next" }),
            json!({ "type": "next" }),
            json!({ "type": "toggleFreeze" }),
            json!({ "type": "prev" }),
            json!({ "type": "toggleFreeze" }),
            json!({ "type": "toggleBlack" }),
            json!({ "type": "toggleBlack" }),
            json!({ "type": "zoomIn" }),
            json!({ "type": "zoomReset" }),
            json!({ "type": "offAir" }),
        ];
        for action in actions {
            let (_, changed, _) = st.dispatch(action).expect("dispatch");
            assert!(changed);
            let wire = st.build_program_broadcast();
            assert_eq!(wire["kind"], json!("delta"));
            assert_eq!(
                apply_program_wire(&mut client_v, &mut client_state, &wire),
                DeltaApply::Applied
            );
            assert_eq!(client_state.as_ref(), Some(&st.program));
        }
        assert!(
            serde_json::to_string(&st.program).unwrap().len() < 1024,
            "real ProgramState stays small regardless of deck count"
        );
    }

    #[test]
    fn delta_failure_modes_late_join_missed_and_out_of_order_corrupt_without_guard_and_resync_with_guard() {
        let slides = json!([{ "file": "001.png" }, { "file": "002.png" }, { "file": "003.png" }]);
        let dir = one_deck(json!({ "name": "D", "source": "folder", "width": 1920, "height": 1080,
            "slides": slides }));
        let mut st = start(&dir);
        let full0 = st.build_program_broadcast(); // v0 full

        st.dispatch(json!({ "type": "take", "deckId": DECK, "file": "001.png" })).unwrap();
        let d1 = st.build_program_broadcast(); // v0 -> v1 (slide 1 live)
        st.dispatch(json!({ "type": "next" })).unwrap();
        let d2 = st.build_program_broadcast(); // v1 -> v2 (slide 2 live)
        st.dispatch(json!({ "type": "toggleBlack" })).unwrap();
        let d3 = st.build_program_broadcast(); // v2 -> v3 (black = true)
        st.dispatch(json!({ "type": "next" })).unwrap();
        let d4 = st.build_program_broadcast(); // v3 -> v4 (slide 3 while black = true)

        // 1. Late-joining window receives delta d4 before getting session:
        //    - Unguarded apply onto initial state leaves wrong/null shown & misses black=true!
        let mut naive_late = initial_program_state(false);
        apply_patch_fields(&mut naive_late, &d4);
        assert_ne!(naive_late, st.program, "naive late joiner has corrupted state");
        assert_eq!(naive_late["black"], json!(false), "naive late joiner missed black=true");
        //    - Guarded receiver refuses and requests resync, then converges via session_payload().
        let mut late_v = None;
        let mut late_s = None;
        assert_eq!(apply_program_wire(&mut late_v, &mut late_s, &d4), DeltaApply::NeedsResync);
        assert!(late_s.is_none());
        let sess = st.session_payload();
        let resync = json!({ "kind": "full", "v": sess["version"], "state": sess["state"] });
        assert_eq!(apply_program_wire(&mut late_v, &mut late_s, &resync), DeltaApply::Applied);
        assert_eq!(late_s.as_ref(), Some(&st.program));

        // 2. Window misses one message (has v2, misses d3 which turned black=true, gets d4):
        //    - Unguarded apply shows slide 3 LIVE while output should be BLACK!
        let mut naive_missed = full0["state"].clone();
        apply_patch_fields(&mut naive_missed, &d1);
        apply_patch_fields(&mut naive_missed, &d2);
        apply_patch_fields(&mut naive_missed, &d4); // d3 dropped!
        assert_eq!(naive_missed["shown"]["file"], json!("003.png"));
        assert_eq!(naive_missed["black"], json!(false), "naive missed-msg shows live slide instead of BLACK");
        //    - Guarded receiver detects base(3) != local(2), refuses corrupt apply, requests resync.
        let mut miss_v = None;
        let mut miss_s = None;
        assert_eq!(apply_program_wire(&mut miss_v, &mut miss_s, &full0), DeltaApply::Applied);
        assert_eq!(apply_program_wire(&mut miss_v, &mut miss_s, &d1), DeltaApply::Applied);
        assert_eq!(apply_program_wire(&mut miss_v, &mut miss_s, &d2), DeltaApply::Applied);
        assert_eq!(apply_program_wire(&mut miss_v, &mut miss_s, &d4), DeltaApply::NeedsResync);
        assert_eq!(miss_s.as_ref().unwrap()["shown"]["file"], json!("002.png"));

        // 3. Out-of-order messages (has v1, receives d4 then d2):
        //    - Unguarded apply reverts Program backwards from slide 3 to slide 2!
        let mut naive_ooo = full0["state"].clone();
        apply_patch_fields(&mut naive_ooo, &d1);
        apply_patch_fields(&mut naive_ooo, &d4);
        apply_patch_fields(&mut naive_ooo, &d2);
        assert_eq!(naive_ooo["shown"]["file"], json!("002.png"), "naive out-of-order regressed to older slide");
        //    - Guarded receiver detects gap on d4 (requests resync) and drops stale d2 after resync.
        let mut ooo_v = None;
        let mut ooo_s = None;
        assert_eq!(apply_program_wire(&mut ooo_v, &mut ooo_s, &full0), DeltaApply::Applied);
        assert_eq!(apply_program_wire(&mut ooo_v, &mut ooo_s, &d1), DeltaApply::Applied);
        assert_eq!(apply_program_wire(&mut ooo_v, &mut ooo_s, &d4), DeltaApply::NeedsResync);
        // After resync to v4, late arrival of d2 is ignored as Stale (never regresses!).
        assert_eq!(apply_program_wire(&mut ooo_v, &mut ooo_s, &resync), DeltaApply::Applied);
        assert_eq!(apply_program_wire(&mut ooo_v, &mut ooo_s, &d2), DeltaApply::Stale);
        assert_eq!(ooo_s.as_ref(), Some(&st.program));
    }
}
