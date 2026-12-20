//! Disk-backed events and deck library (`events.json`, `decks/<uuid>/deck.json`, `kv/<eventId>/`),
//! schema-compatible with Electron's `src/main/library.ts`.

use crate::settings::write_json_atomic;
use image::imageops::FilterType;
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

pub const DECK_NAME_MAX: usize = 120;
pub const KV_MAX_BYTES: u64 = 50 * 1024 * 1024;
pub const THUMB_WIDTH: u32 = 320;
pub const THUMB_QUALITY: u8 = 80;
pub const CANVAS_INVALID: &str =
    "Use a width and height from 320 to 7680 pixels, at most 3840\u{00d7}2160 in total.";

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

pub fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 36 {
        return false;
    }
    for (i, &c) in b.iter().enumerate() {
        if matches!(i, 8 | 13 | 18 | 23) {
            if c != b'-' {
                return false;
            }
        } else if !c.is_ascii_hexdigit() {
            return false;
        }
    }
    true
}

pub fn is_kv_file_name(file: &str) -> bool {
    let Some((stem, ext)) = file.rsplit_once('.') else {
        return false;
    };
    is_uuid(stem) && stem == stem.to_ascii_lowercase() && matches!(ext, "png" | "jpg" | "jpeg" | "webp")
}

pub fn thumb_file_name(slide_file: &str) -> String {
    if let Some(stem) = slide_file
        .strip_suffix(".png")
        .or_else(|| slide_file.strip_suffix(".PNG"))
    {
        format!("{stem}.jpg")
    } else {
        format!("{slide_file}.jpg")
    }
}

pub fn slide_name(i: usize, ext: &str) -> String {
    format!("{:03}.{ext}", i + 1)
}

fn is_control_or_format(c: char) -> bool {
    let u = c as u32;
    c.is_control()
        || matches!(
            u,
            0x00AD
                | 0x061C
                | 0x180E
                | 0x200B..=0x200F
                | 0x202A..=0x202E
                | 0x2060..=0x2064
                | 0x2066..=0x206F
                | 0xFEFF
        )
}

pub fn sanitize_event_outputs(raw: &Value) -> Option<Value> {
    let o = raw.as_object()?;
    let hdmi = o.get("hdmi")?.as_bool()?;
    let omt = o.get("omt")?.as_bool()?;
    let ndi = o.get("ndi")?.as_bool()?;
    Some(json!({ "hdmi": hdmi, "omt": omt, "ndi": ndi }))
}

pub fn sanitize_deck_audio(raw: &Value) -> Value {
    let o = raw.as_object();
    let volume = o
        .and_then(|m| m.get("volume"))
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())
        .map_or(100, |v| (v.round() as i64).clamp(0, 400));
    let muted = o
        .and_then(|m| m.get("muted"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    json!({ "volume": volume, "muted": muted })
}

fn is_page_zoom(v: f64) -> bool {
    const ZOOMS: [f64; 7] = [0.5, 0.75, 0.9, 1.0, 1.1, 1.25, 1.5];
    ZOOMS.iter().any(|&z| (z - v).abs() < 1e-9)
}

fn can_native(deck: &Map<String, Value>) -> bool {
    deck.get("source").and_then(Value::as_str) == Some("pptx")
}

fn is_playback(v: Option<&Value>) -> Option<&str> {
    match v.and_then(Value::as_str) {
        Some(s @ ("native" | "vector" | "images")) => Some(s),
        _ => None,
    }
}

pub fn write_thumbnail(src: &Path, dest: &Path) -> Result<(), String> {
    let img = image::open(src).map_err(|e| format!("failed to decode image: {e}"))?;
    let small = if img.width() > THUMB_WIDTH {
        let h = ((img.height() as u64 * THUMB_WIDTH as u64) / img.width().max(1) as u64).max(1)
            as u32;
        img.resize_exact(THUMB_WIDTH, h, FilterType::Triangle)
    } else {
        img
    };
    let rgb = small.to_rgb8();
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = dest.with_file_name(format!(
        "{}.{}.tmp",
        dest.file_name().and_then(|n| n.to_str()).unwrap_or("thumb"),
        Uuid::new_v4()
    ));
    let mut buf = Vec::new();
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, THUMB_QUALITY);
    enc.encode_image(&rgb).map_err(|e| e.to_string())?;
    if let Err(e) = fs::write(&tmp, &buf) {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    if let Err(e) = fs::rename(&tmp, dest) {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    Ok(())
}

/// Decodes a base64 string or JSON array of numbers into raw bytes.
pub fn decode_bytes(v: &Value) -> Result<Vec<u8>, String> {
    if let Some(arr) = v.as_array() {
        let mut out = Vec::with_capacity(arr.len());
        for x in arr {
            let n = x
                .as_u64()
                .and_then(|u| u8::try_from(u).ok())
                .ok_or_else(|| "invalid byte value".to_string())?;
            out.push(n);
        }
        return Ok(out);
    }
    let Some(s) = v.as_str() else {
        return Err("expected base64 string or byte array".into());
    };
    decode_base64(s)
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let bytes: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if !bytes.len().is_multiple_of(4) {
        return Err("invalid base64 length".into());
    }
    let val = |b: u8| -> Result<u8, String> {
        match b {
            b'A'..=b'Z' => Ok(b - b'A'),
            b'a'..=b'z' => Ok(b - b'a' + 26),
            b'0'..=b'9' => Ok(b - b'0' + 52),
            b'+' => Ok(62),
            b'/' => Ok(63),
            _ => Err("invalid base64 character".into()),
        }
    };
    let mut out = Vec::with_capacity((bytes.len() / 4) * 3);
    for chunk in bytes.chunks_exact(4) {
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        out.push((a << 2) | (b >> 4));
        if chunk[2] != b'=' {
            let c = val(chunk[2])?;
            out.push((b << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = val(chunk[3])?;
                out.push((c << 6) | d);
            }
        }
    }
    Ok(out)
}

pub struct PageStaging {
    batches: HashMap<String, (PathBuf, Vec<PathBuf>)>,
}

impl PageStaging {
    pub fn new() -> Self {
        Self {
            batches: HashMap::new(),
        }
    }

    pub fn add(&mut self, batch: Option<String>, png: &[u8]) -> Result<String, String> {
        let id = match batch {
            Some(existing) if self.batches.contains_key(&existing) => existing,
            Some(_) => {
                return Err(
                    "The page staging batch was not found. Try importing the file again.".into(),
                );
            }
            None => {
                let new_id = Uuid::new_v4().to_string();
                let dir = std::env::temp_dir().join(format!("bridgecast-stage-{new_id}"));
                fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                self.batches.insert(new_id.clone(), (dir, Vec::new()));
                new_id
            }
        };
        let (dir, pages) = self
            .batches
            .get_mut(&id)
            .ok_or_else(|| "staging batch missing".to_string())?;
        let path = dir.join(slide_name(pages.len(), "png"));
        fs::write(&path, png).map_err(|e| e.to_string())?;
        pages.push(path);
        Ok(id)
    }

    pub fn take(&mut self, batch: &str) -> Result<(PathBuf, Vec<PathBuf>), String> {
        self.batches.remove(batch).ok_or_else(|| {
            "The page staging batch was not found. Try importing the file again.".into()
        })
    }
}

#[derive(Debug)]
pub struct DeckSlideInput {
    pub png_path: PathBuf,
    pub notes: String,
    pub video_path: Option<PathBuf>,
    pub clicks: Option<i64>,
    pub hidden: bool,
}

pub struct Library {
    root: PathBuf,
    events: Vec<Value>,
    deck_cache: HashMap<String, Value>,
}

impl Library {
    pub fn new(root: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(root.join("decks")).map_err(|e| e.to_string())?;
        let events = Self::load_events(&root)?;
        Ok(Self {
            root,
            events,
            deck_cache: HashMap::new(),
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn events_file(&self) -> PathBuf {
        self.root.join("events.json")
    }

    fn deck_dir(&self, deck_id: &str) -> Result<PathBuf, String> {
        if !is_uuid(deck_id) {
            return Err(
                "The deck ID is not valid. Reload the deck list, then choose a deck from it."
                    .into(),
            );
        }
        Ok(self.root.join("decks").join(deck_id))
    }

    /// Path of the deck's PowerPoint file (`source.<ext>`).
    pub fn source_file_path(&self, deck_id: &str) -> Result<PathBuf, String> {
        let dir = self.deck_dir(deck_id)?;
        for ext in [".pptx", ".ppt", ".odp"] {
            let file = dir.join(format!("source{ext}"));
            if file.exists() {
                return Ok(file);
            }
        }
        Err("The PowerPoint file of this deck was not found. Import the deck again.".into())
    }

    fn kv_dir(&self, event_id: &str) -> Result<PathBuf, String> {
        if !is_uuid(event_id) {
            return Err(
                "The event ID is not valid. Reload the app, then choose an event from the menu."
                    .into(),
            );
        }
        Ok(self.root.join("kv").join(event_id))
    }

    fn load_events(root: &Path) -> Result<Vec<Value>, String> {
        let file = root.join("events.json");
        if !file.exists() {
            return Ok(Vec::new());
        }
        let text = fs::read_to_string(&file).map_err(|_| {
            "events.json is damaged and cannot be read. Restore it from a backup, or delete the file to start over.".to_string()
        })?;
        let parsed: Value = serde_json::from_str(&text).map_err(|_| {
            "events.json is damaged and cannot be read. Restore it from a backup, or delete the file to start over.".to_string()
        })?;
        let Some(mut arr) = parsed.as_array().cloned() else {
            return Err("events.json is damaged and cannot be read. Restore it from a backup, or delete the file to start over.".into());
        };
        for ev in &mut arr {
            let Some(obj) = ev.as_object_mut() else {
                continue;
            };
            let deck_count = obj
                .get("deckIds")
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
            if let Some(raw_secs) = obj.get("sections").cloned()
                && let Ok(sanitized) =
                    sections_rs::port::sanitize_sections(raw_secs, deck_count as f64)
            {
                let cleaned: Vec<Value> = sanitized
                    .into_iter()
                    .filter_map(|mut s| {
                        let o = s.as_object_mut()?;
                        let name = o.get("name")?.as_str()?.trim().to_string();
                        if name.is_empty() {
                            return None;
                        }
                        o.insert("name".into(), Value::String(name));
                        Some(s)
                    })
                    .collect();
                obj.insert("sections".into(), Value::Array(cleaned));
            }
            if let Some(raw_canvas) = obj.get("canvas").cloned() {
                match canvas_rs::port::sanitize_canvas(raw_canvas) {
                    Ok(Some(c)) => {
                        obj.insert("canvas".into(), c);
                    }
                    _ => {
                        obj.remove("canvas");
                    }
                }
            }
            if let Some(raw_outputs) = obj.get("outputs").cloned() {
                if let Some(c) = sanitize_event_outputs(&raw_outputs) {
                    obj.insert("outputs".into(), c);
                } else {
                    obj.remove("outputs");
                }
            }
            for k in ["createdAt", "lastOpened"] {
                if let Some(v) = obj.get(k) {
                    let ok = v.as_f64().is_some_and(|n| n.is_finite() && n >= 0.0);
                    if !ok {
                        obj.remove(k);
                    }
                }
            }
            if obj.get("archived") != Some(&Value::Bool(true)) {
                obj.remove("archived");
            }
        }
        Ok(arr)
    }

    fn save_events(&self) -> Result<(), String> {
        write_json_atomic(&self.events_file(), &Value::Array(self.events.clone()))
    }

    fn find_event_idx(&self, event_id: &str) -> Result<usize, String> {
        self.events
            .iter()
            .position(|e| e.get("id").and_then(Value::as_str) == Some(event_id))
            .ok_or_else(|| {
                "Event not found. Choose another event from the menu, or create a new one.".into()
            })
    }

    pub fn list_events(&self) -> Vec<Value> {
        self.events.clone()
    }

    pub fn find_event(&self, event_id: &str) -> Option<&Value> {
        self.events
            .iter()
            .find(|e| e.get("id").and_then(Value::as_str) == Some(event_id))
    }

    pub fn create_event(
        &mut self,
        name: &str,
        now: i64,
        options: Option<&Value>,
    ) -> Result<Value, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("Event name is empty. Type a name for the event.".into());
        }
        let mut ev = Map::new();
        ev.insert("id".into(), Value::String(Uuid::new_v4().to_string()));
        ev.insert("name".into(), Value::String(trimmed.to_string()));
        ev.insert("deckIds".into(), Value::Array(Vec::new()));
        ev.insert("createdAt".into(), json!(now));
        ev.insert("lastOpened".into(), json!(now));

        if let Some(opts) = options.and_then(Value::as_object) {
            if let Some(raw_canvas) = opts.get("canvas")
                && !raw_canvas.is_null()
            {
                let clean = canvas_rs::port::sanitize_canvas(raw_canvas.clone())?
                    .ok_or_else(|| CANVAS_INVALID.to_string())?;
                ev.insert("canvas".into(), clean);
            }
            if let Some(raw_outputs) = opts.get("outputs")
                && let Some(clean) = sanitize_event_outputs(raw_outputs)
            {
                ev.insert("outputs".into(), clean);
            }
        }
        let val = Value::Object(ev);
        self.events.push(val.clone());
        if let Err(e) = self.save_events() {
            self.events.pop();
            return Err(e);
        }
        Ok(val)
    }

    pub fn touch_event(&mut self, event_id: &str, now: i64) -> Result<Value, String> {
        let idx = self.find_event_idx(event_id)?;
        if let Some(obj) = self.events[idx].as_object_mut() {
            obj.insert("lastOpened".into(), json!(now));
        }
        self.save_events()?;
        Ok(self.events[idx].clone())
    }

    pub fn set_archived(&mut self, event_id: &str, archived: bool) -> Result<Value, String> {
        let idx = self.find_event_idx(event_id)?;
        if let Some(obj) = self.events[idx].as_object_mut() {
            if archived {
                obj.insert("archived".into(), Value::Bool(true));
            } else {
                obj.remove("archived");
            }
        }
        self.save_events()?;
        Ok(self.events[idx].clone())
    }

    pub fn delete_event(&mut self, event_id: &str) -> Result<(), String> {
        let idx = self.find_event_idx(event_id)?;
        let deck_ids: Vec<String> = self.events[idx]
            .get("deckIds")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(ToString::to_string)
                    .collect()
            })
            .unwrap_or_default();
        self.events.remove(idx);
        self.save_events()?;
        for id in deck_ids {
            if self.event_of_deck(&id).is_some() {
                continue;
            }
            self.deck_cache.remove(&id);
            if let Ok(dir) = self.deck_dir(&id) {
                let _ = fs::remove_dir_all(dir);
            }
        }
        if let Ok(kv) = self.kv_dir(event_id) {
            let _ = fs::remove_dir_all(kv);
        }
        Ok(())
    }

    pub fn event_of_deck(&self, deck_id: &str) -> Option<String> {
        self.events.iter().find_map(|ev| {
            let has = ev
                .get("deckIds")
                .and_then(Value::as_array)?
                .iter()
                .any(|x| x.as_str() == Some(deck_id));
            has.then(|| ev.get("id").and_then(Value::as_str).map(ToString::to_string))
                .flatten()
        })
    }

    fn read_deck(&mut self, deck_id: &str) -> Result<Value, String> {
        if let Some(cached) = self.deck_cache.get(deck_id) {
            return Ok(cached.clone());
        }
        let dir = self.deck_dir(deck_id)?;
        let file = dir.join("deck.json");
        if !file.exists() {
            return Err(
                "Deck not found. Reload the deck list, or import the deck again.".into(),
            );
        }
        let text = fs::read_to_string(&file).map_err(|_| {
            "Deck not found. Reload the deck list, or import the deck again.".to_string()
        })?;
        let mut deck: Value = serde_json::from_str(&text).map_err(|_| {
            "Deck not found. Reload the deck list, or import the deck again.".to_string()
        })?;
        if let Some(obj) = deck.as_object_mut() {
            let fit = obj.remove("fit");
            let audio = obj.remove("audio");
            let web = obj.remove("web");
            let playback = obj.remove("playback");
            let import_static = obj.remove("importStatic");

            if let Some(Value::Bool(b)) = import_static {
                obj.insert("importStatic".into(), Value::Bool(b));
            }
            if let Some(pb) = is_playback(playback.as_ref())
                && (pb != "native" || can_native(obj))
            {
                obj.insert("playback".into(), Value::String(pb.to_string()));
            }
            if let Some(Value::Array(slides)) = obj.get_mut("slides") {
                for s in slides {
                    if let Some(so) = s.as_object_mut() {
                        let clicks = so.remove("clicks");
                        let hidden = so.remove("hidden");
                        if let Some(n) = clicks.and_then(|c| c.as_i64())
                            && n > 0
                        {
                            so.insert("clicks".into(), json!(n));
                        }
                        if hidden == Some(Value::Bool(true)) {
                            so.insert("hidden".into(), Value::Bool(true));
                        }
                    }
                }
            }
            if let Some(f) = fit
                && canvas_rs::port::is_deck_fit(f.clone()).unwrap_or(false)
            {
                obj.insert("fit".into(), f);
            }
            if let Some(a) = audio
                && a.is_object()
            {
                obj.insert("audio".into(), sanitize_deck_audio(&a));
            }
            if let Some(Value::Object(wo)) = web
                && let Some(url) = wo.get("url").and_then(Value::as_str)
            {
                let mut clean_web = Map::new();
                clean_web.insert("url".into(), Value::String(url.to_string()));
                if let Some(z) = wo.get("zoom").and_then(Value::as_f64)
                    && is_page_zoom(z)
                    && (z - 1.0).abs() > 1e-9
                {
                    clean_web.insert("zoom".into(), json!(z));
                }
                if let Some(p) = wo.get("profile").and_then(Value::as_str) {
                    clean_web.insert("profile".into(), Value::String(p.to_string()));
                }
                obj.insert("web".into(), Value::Object(clean_web));
            }
        }
        self.deck_cache.insert(deck_id.to_string(), deck.clone());
        Ok(deck)
    }

    fn write_deck(&mut self, deck: &Value) -> Result<(), String> {
        let id = deck
            .get("id")
            .and_then(Value::as_str)
            .ok_or_else(|| "deck missing id".to_string())?;
        self.deck_cache.remove(id);
        let dir = self.deck_dir(id)?;
        write_json_atomic(&dir.join("deck.json"), deck)
    }

    pub fn get_deck(&mut self, deck_id: &str) -> Result<Value, String> {
        self.read_deck(deck_id)
    }

    pub fn get_decks(&mut self, event_id: &str) -> Result<Vec<Value>, String> {
        let idx = self.find_event_idx(event_id)?;
        let ids: Vec<String> = self.events[idx]
            .get("deckIds")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(ToString::to_string)
                    .collect()
            })
            .unwrap_or_default();
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            out.push(self.read_deck(&id)?);
        }
        Ok(out)
    }

    pub fn event_summaries(&mut self) -> Vec<Value> {
        let events_snap: Vec<(String, Vec<String>)> = self
            .events
            .iter()
            .filter_map(|ev| {
                let id = ev.get("id")?.as_str()?.to_string();
                let ids = ev
                    .get("deckIds")
                    .and_then(Value::as_array)
                    .map(|a| {
                        a.iter()
                            .filter_map(Value::as_str)
                            .map(ToString::to_string)
                            .collect()
                    })
                    .unwrap_or_default();
                Some((id, ids))
            })
            .collect();

        let mut summaries = Vec::with_capacity(events_snap.len());
        for (ev_id, deck_ids) in events_snap {
            let mut decks = Vec::new();
            for id in &deck_ids {
                if let Ok(d) = self.read_deck(id) {
                    decks.push(d);
                }
            }
            let deck_names: Vec<Value> = decks
                .iter()
                .map(|d| d.get("name").cloned().unwrap_or(Value::String(String::new())))
                .collect();
            let has_web = decks
                .iter()
                .any(|d| d.get("source").and_then(Value::as_str) == Some("web"));
            let first = decks
                .iter()
                .find(|d| {
                    d.get("slides")
                        .and_then(Value::as_array)
                        .is_some_and(|s| !s.is_empty())
                })
                .map(|d| {
                    json!({
                        "deckId": d.get("id").cloned().unwrap_or(Value::Null),
                        "file": d["slides"][0].get("file").cloned().unwrap_or(Value::Null),
                        "web": d.get("source").and_then(Value::as_str) == Some("web"),
                    })
                })
                .unwrap_or(Value::Null);
            summaries.push(json!({
                "id": ev_id,
                "deckCount": decks.len(),
                "deckNames": deck_names,
                "hasWeb": has_web,
                "first": first,
            }));
        }
        summaries
    }

    pub fn orphan_decks(&mut self) -> Vec<Value> {
        let known: HashSet<String> = self
            .events
            .iter()
            .filter_map(|e| e.get("deckIds").and_then(Value::as_array))
            .flatten()
            .filter_map(Value::as_str)
            .map(ToString::to_string)
            .collect();
        let event_ids: HashSet<String> = self
            .events
            .iter()
            .filter_map(|e| e.get("id").and_then(Value::as_str))
            .map(ToString::to_string)
            .collect();
        let mut orphans: Vec<(String, Value)> = Vec::new();
        if let Ok(entries) = fs::read_dir(self.root.join("decks")) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if !entry.path().is_dir() || !is_uuid(&name) || known.contains(&name) {
                    continue;
                }
                if let Ok(deck) = self.read_deck(&name) {
                    let deck_name = deck
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let owner = deck
                        .get("eventId")
                        .and_then(Value::as_str)
                        .filter(|eid| event_ids.contains(*eid))
                        .map(|s| Value::String(s.to_string()))
                        .unwrap_or(Value::Null);
                    orphans.push((
                        deck_name.to_ascii_lowercase(),
                        json!({ "deckId": name, "name": deck_name, "eventId": owner }),
                    ));
                }
            }
        }
        orphans.sort_by(|a, b| a.0.cmp(&b.0));
        orphans.into_iter().map(|(_, v)| v).collect()
    }

    pub fn restore_deck(&mut self, deck_id: &str, event_id: &str) -> Result<bool, String> {
        let Some(idx) = self
            .events
            .iter()
            .position(|e| e.get("id").and_then(Value::as_str) == Some(event_id))
        else {
            return Ok(false);
        };
        let already = self.events[idx]
            .get("deckIds")
            .and_then(Value::as_array)
            .is_some_and(|a| a.iter().any(|x| x.as_str() == Some(deck_id)));
        if already {
            return Ok(true);
        }
        let _ = self.read_deck(deck_id)?;
        if let Some(arr) = self.events[idx]
            .get_mut("deckIds")
            .and_then(Value::as_array_mut)
        {
            arr.push(Value::String(deck_id.to_string()));
        }
        self.save_events()?;
        Ok(true)
    }

    fn deck_in_event(&mut self, event_id: &str, deck_id: &str) -> Result<Value, String> {
        let idx = self.find_event_idx(event_id)?;
        let present = self.events[idx]
            .get("deckIds")
            .and_then(Value::as_array)
            .is_some_and(|a| a.iter().any(|x| x.as_str() == Some(deck_id)));
        if !present {
            return Err(
                "Deck not found in this event. Reload the deck list, then choose a deck from it."
                    .into(),
            );
        }
        self.read_deck(deck_id)
    }

    pub fn reorder(&mut self, event_id: &str, items: Vec<Value>) -> Result<(), String> {
        for it in &items {
            if !sections_rs::port::is_order_item(it.clone()).unwrap_or(false) {
                return Err("The deck order is not valid. Reload the app, then try again.".into());
            }
        }
        let idx = self.find_event_idx(event_id)?;
        let deck_ids: Vec<String> = self.events[idx]
            .get("deckIds")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(ToString::to_string)
                    .collect()
            })
            .unwrap_or_default();
        let sections: Vec<Value> = self.events[idx]
            .get("sections")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let mut expected: HashSet<String> = deck_ids.iter().map(|id| format!("d:{id}")).collect();
        for s in &sections {
            if let Some(id) = s.get("id").and_then(Value::as_str) {
                expected.insert(format!("s:{id}"));
            }
        }
        let keys: Vec<String> = items
            .iter()
            .map(|it| {
                if let Some(d) = it.get("deck").and_then(Value::as_str) {
                    format!("d:{d}")
                } else if let Some(s) = it.get("section").and_then(Value::as_str) {
                    format!("s:{s}")
                } else {
                    String::new()
                }
            })
            .collect();
        let unique: HashSet<&String> = keys.iter().collect();
        if keys.len() != expected.len()
            || unique.len() != keys.len()
            || !keys.iter().all(|k| expected.contains(k))
        {
            return Err(
                "The deck list changed meanwhile. It has been reloaded; try the move again.".into(),
            );
        }
        let split = sections_rs::port::split_order(items, sections)?;
        let prev = self.events[idx].clone();
        if let Some(obj) = self.events[idx].as_object_mut() {
            obj.insert("deckIds".into(), split["deckIds"].clone());
            if obj.contains_key("sections") {
                obj.insert("sections".into(), split["sections"].clone());
            }
        }
        if let Err(e) = self.save_events() {
            self.events[idx] = prev;
            return Err(e);
        }
        Ok(())
    }

    fn validate_section_name(name: &str) -> Result<String, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("Section name is empty. Type a name, for example \"Opening\".".into());
        }
        if trimmed.chars().any(is_control_or_format) {
            return Err("Section name contains unsupported characters. Retype the name.".into());
        }
        if trimmed.chars().count() > DECK_NAME_MAX {
            return Err(format!(
                "Section name is too long. Use {DECK_NAME_MAX} characters or fewer."
            ));
        }
        Ok(trimmed.to_string())
    }

    pub fn add_section(
        &mut self,
        event_id: &str,
        at_val: &Value,
        name: Option<&str>,
    ) -> Result<Value, String> {
        let idx = self.find_event_idx(event_id)?;
        let deck_len = self.events[idx]
            .get("deckIds")
            .and_then(Value::as_array)
            .map_or(0, Vec::len);
        let at: usize = if at_val.as_str() == Some("end") {
            deck_len
        } else if let Some(n) = at_val.as_u64()
            && (n as usize) <= deck_len
        {
            n as usize
        } else {
            return Err("The section position is not valid. Reload the app, then try again.".into());
        };
        let mut sections: Vec<Value> = self.events[idx]
            .get("sections")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let clean = match name {
            Some(n) => Self::validate_section_name(n)?,
            None => format!("Section {}", sections.len() + 1),
        };
        let sec_id = Uuid::new_v4().to_string();
        let sec = json!({ "id": sec_id, "name": clean, "at": at });
        let mut insert_at = sections.len();
        while insert_at > 0
            && sections[insert_at - 1]
                .get("at")
                .and_then(Value::as_u64)
                .unwrap_or(0)
                > at as u64
        {
            insert_at -= 1;
        }
        sections.insert(insert_at, sec);
        let prev = self.events[idx].clone();
        if let Some(obj) = self.events[idx].as_object_mut() {
            obj.insert("sections".into(), Value::Array(sections));
        }
        if let Err(e) = self.save_events() {
            self.events[idx] = prev;
            return Err(e);
        }
        Ok(json!({ "event": self.events[idx], "sectionId": sec_id }))
    }

    pub fn rename_section(
        &mut self,
        event_id: &str,
        section_id: &str,
        name: &str,
    ) -> Result<Value, String> {
        let idx = self.find_event_idx(event_id)?;
        let clean = Self::validate_section_name(name)?;
        let prev = self.events[idx].clone();
        let mut found = false;
        if let Some(Value::Array(secs)) = self.events[idx].get_mut("sections") {
            for s in secs {
                if s.get("id").and_then(Value::as_str) == Some(section_id)
                    && let Some(so) = s.as_object_mut()
                {
                    so.insert("name".into(), Value::String(clean.clone()));
                    found = true;
                    break;
                }
            }
        }
        if !found {
            return Err("Section not found. Reload the app, then try again.".into());
        }
        if let Err(e) = self.save_events() {
            self.events[idx] = prev;
            return Err(e);
        }
        Ok(self.events[idx].clone())
    }

    pub fn remove_section(&mut self, event_id: &str, section_id: &str) -> Result<Value, String> {
        let idx = self.find_event_idx(event_id)?;
        let prev = self.events[idx].clone();
        let mut found = false;
        if let Some(Value::Array(secs)) = self.events[idx].get_mut("sections") {
            let before = secs.len();
            secs.retain(|s| s.get("id").and_then(Value::as_str) != Some(section_id));
            found = secs.len() != before;
        }
        if !found {
            return Err("Section not found. Reload the app, then try again.".into());
        }
        if let Err(e) = self.save_events() {
            self.events[idx] = prev;
            return Err(e);
        }
        Ok(self.events[idx].clone())
    }

    pub fn reorder_slides(&mut self, deck_id: &str, order: &[usize]) -> Result<(), String> {
        let mut deck = self.read_deck(deck_id)?;
        let slides = deck
            .get("slides")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let n = slides.len();
        let unique: HashSet<usize> = order.iter().copied().collect();
        if order.len() != n || unique.len() != n || !order.iter().all(|&i| i < n) {
            return Err("The slide order is not valid: it must list every slide exactly once. Reload the app, then try again.".into());
        }
        let next_slides: Vec<Value> = order.iter().map(|&from| slides[from].clone()).collect();
        if let Some(obj) = deck.as_object_mut() {
            obj.insert("slides".into(), Value::Array(next_slides));
        }
        self.write_deck(&deck)
    }

    pub fn rename_deck(
        &mut self,
        event_id: &str,
        deck_id: &str,
        name: &str,
    ) -> Result<Value, String> {
        let mut deck = self.deck_in_event(event_id, deck_id)?;
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(
                "Deck name is empty. Type a name, for example \"Session 1: Opening\".".into(),
            );
        }
        if trimmed.chars().any(is_control_or_format) {
            return Err("Deck name contains unsupported characters. Retype the name.".into());
        }
        if trimmed.chars().count() > DECK_NAME_MAX {
            return Err(format!(
                "Deck name is too long. Use {DECK_NAME_MAX} characters or fewer."
            ));
        }
        if let Some(obj) = deck.as_object_mut() {
            obj.insert("name".into(), Value::String(trimmed.to_string()));
        }
        self.write_deck(&deck)?;
        Ok(deck)
    }

    pub fn set_deck_fit(
        &mut self,
        event_id: &str,
        deck_id: &str,
        fit: Value,
    ) -> Result<Value, String> {
        let mut deck = self.deck_in_event(event_id, deck_id)?;
        if !canvas_rs::port::is_deck_fit(fit.clone()).unwrap_or(false) {
            return Err("The display mode is not valid. Choose Fit, Fill or Stretch.".into());
        }
        if let Some(obj) = deck.as_object_mut() {
            obj.insert("fit".into(), fit);
        }
        self.write_deck(&deck)?;
        Ok(deck)
    }

    pub fn set_playback(
        &mut self,
        event_id: &str,
        deck_id: &str,
        playback: Value,
    ) -> Result<Value, String> {
        let mut deck = self.deck_in_event(event_id, deck_id)?;
        let Some(pb) = is_playback(Some(&playback)) else {
            return Err("The playback mode is not valid for this deck.".into());
        };
        let is_pptx = deck.get("source").and_then(Value::as_str) == Some("pptx");
        if pb == "native" && !is_pptx {
            return Err("The playback mode is not valid for this deck.".into());
        }
        if let Some(obj) = deck.as_object_mut() {
            obj.insert("playback".into(), Value::String(pb.to_string()));
        }
        self.write_deck(&deck)?;
        Ok(deck)
    }

    pub fn set_deck_audio(
        &mut self,
        event_id: &str,
        deck_id: &str,
        audio: &Value,
    ) -> Result<Value, String> {
        let mut deck = self.deck_in_event(event_id, deck_id)?;
        let clean = sanitize_deck_audio(audio);
        if let Some(obj) = deck.as_object_mut() {
            obj.insert("audio".into(), clean);
        }
        self.write_deck(&deck)?;
        Ok(deck)
    }

    pub fn set_event_canvas(
        &mut self,
        event_id: &str,
        canvas: Option<Value>,
    ) -> Result<Value, String> {
        let idx = self.find_event_idx(event_id)?;
        let prev = self.events[idx].clone();
        if let Some(obj) = self.events[idx].as_object_mut() {
            match canvas {
                None | Some(Value::Null) => {
                    obj.remove("canvas");
                }
                Some(raw) => {
                    let clean = canvas_rs::port::sanitize_canvas(raw)?
                        .ok_or_else(|| CANVAS_INVALID.to_string())?;
                    obj.insert("canvas".into(), clean);
                }
            }
        }
        if let Err(e) = self.save_events() {
            self.events[idx] = prev;
            return Err(e);
        }
        Ok(self.events[idx].clone())
    }

    pub fn patch_event_outputs(&mut self, event_id: &str, patch: &Value) -> bool {
        let Ok(idx) = self.find_event_idx(event_id) else {
            return false;
        };
        let Some(cur) = self.events[idx]
            .get("outputs")
            .and_then(Value::as_object)
            .cloned()
        else {
            return false;
        };
        let mut merged = cur;
        if let Some(po) = patch.as_object() {
            for (k, v) in po {
                merged.insert(k.clone(), v.clone());
            }
        }
        let Some(next) = sanitize_event_outputs(&Value::Object(merged)) else {
            return false;
        };
        if let Some(obj) = self.events[idx].as_object_mut() {
            obj.insert("outputs".into(), next);
        }
        self.save_events().is_ok()
    }

    pub fn remove_deck(&mut self, event_id: &str, deck_id: &str) -> Result<(), String> {
        let idx = self.find_event_idx(event_id)?;
        let pos = self.events[idx]
            .get("deckIds")
            .and_then(Value::as_array)
            .and_then(|a| a.iter().position(|x| x.as_str() == Some(deck_id)))
            .ok_or_else(|| {
                "Deck not found in this event. Reload the deck list, then choose a deck from it."
                    .to_string()
            })?;
        let prev = self.events[idx].clone();
        if let Some(obj) = self.events[idx].as_object_mut() {
            if let Some(Value::Array(ids)) = obj.get_mut("deckIds") {
                ids.remove(pos);
            }
            if let Some(Value::Array(secs)) = obj.get_mut("sections") {
                for s in secs {
                    if let Some(so) = s.as_object_mut()
                        && let Some(at) = so.get("at").and_then(Value::as_u64)
                        && (at as usize) > pos
                    {
                        so.insert("at".into(), json!(at - 1));
                    }
                }
            }
        }
        if let Err(e) = self.save_events() {
            self.events[idx] = prev;
            return Err(e);
        }
        self.deck_cache.remove(deck_id);
        if let Ok(dir) = self.deck_dir(deck_id) {
            let _ = fs::remove_dir_all(dir);
        }
        Ok(())
    }

    pub fn set_kv(&mut self, event_id: &str, src_path: &str) -> Result<Value, String> {
        let idx = self.find_event_idx(event_id)?;
        if src_path.starts_with("\\\\") || src_path.starts_with("//") {
            return Err(
                "Choose a KV image from a disk on this computer, not from the network.".into(),
            );
        }
        let p = Path::new(src_path);
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp") {
            return Err(
                "This KV format is not supported. Choose a PNG, JPG, or WebP image.".into(),
            );
        }
        let meta = fs::symlink_metadata(p)
            .map_err(|_| "KV file not found. Choose the KV image again.".to_string())?;
        if meta.file_type().is_symlink() {
            return Err(
                "A KV image cannot be a shortcut or link. Choose the image file itself.".into(),
            );
        }
        if !meta.is_file() {
            return Err(
                "The selection is not a file. Choose a KV image file (PNG, JPG, or WebP).".into(),
            );
        }
        if meta.len() > KV_MAX_BYTES {
            return Err("The KV file is too large. Use an image of 50 MB or less.".into());
        }
        let dir = self.kv_dir(event_id)?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let file = format!("{}.{ext}", Uuid::new_v4());
        let target = dir.join(&file);
        fs::copy(p, &target).map_err(|e| e.to_string())?;
        if fs::metadata(&target).map_or(0, |m| m.len()) > KV_MAX_BYTES {
            let _ = fs::remove_file(&target);
            return Err("The KV file is too large. Use an image of 50 MB or less.".into());
        }
        let prev = self.events[idx]
            .get("kv")
            .and_then(Value::as_str)
            .map(ToString::to_string);
        if let Some(obj) = self.events[idx].as_object_mut() {
            obj.insert("kv".into(), Value::String(file));
        }
        if let Err(e) = self.save_events() {
            if let Some(obj) = self.events[idx].as_object_mut() {
                if let Some(old) = prev {
                    obj.insert("kv".into(), Value::String(old));
                } else {
                    obj.remove("kv");
                }
            }
            let _ = fs::remove_file(&target);
            return Err(e);
        }
        if let Some(old) = prev {
            self.remove_kv_file(event_id, &old);
        }
        Ok(self.events[idx].clone())
    }

    pub fn clear_kv(&mut self, event_id: &str) -> Result<Value, String> {
        let idx = self.find_event_idx(event_id)?;
        let prev = self.events[idx]
            .get("kv")
            .and_then(Value::as_str)
            .map(ToString::to_string);
        if let Some(old) = prev {
            if let Some(obj) = self.events[idx].as_object_mut() {
                obj.remove("kv");
            }
            if let Err(e) = self.save_events() {
                if let Some(obj) = self.events[idx].as_object_mut() {
                    obj.insert("kv".into(), Value::String(old));
                }
                return Err(e);
            }
            self.remove_kv_file(event_id, &old);
        }
        Ok(self.events[idx].clone())
    }

    fn remove_kv_file(&self, event_id: &str, file: &str) {
        if !is_kv_file_name(file) {
            return;
        }
        if let Ok(dir) = self.kv_dir(event_id) {
            let _ = fs::remove_file(dir.join(file));
            let _ = fs::remove_file(dir.join("thumbs").join(format!("{file}.jpg")));
        }
    }

    /// Adds a rendered PDF or image deck from in-memory PNG pages or staged files on disk.
    #[allow(clippy::too_many_arguments)]
    pub fn add_rendered_deck(
        &mut self,
        event_id: &str,
        name: &str,
        source: &str,
        width: i64,
        height: i64,
        pages: Vec<Vec<u8>>,
        staged_files: Option<Vec<PathBuf>>,
        notes: &[String],
        source_path: Option<&str>,
    ) -> Result<Value, String> {
        let _ = self.find_event_idx(event_id)?;
        let id = Uuid::new_v4().to_string();
        let dir = self.deck_dir(&id)?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let res = (|| -> Result<Value, String> {
            let mut slides = Vec::new();
            let mut thumb_pairs: Vec<(PathBuf, PathBuf)> = Vec::new();
            if let Some(staged) = staged_files {
                for (i, src_png) in staged.iter().enumerate() {
                    let file = slide_name(i, "png");
                    let dst = dir.join(&file);
                    fs::copy(src_png, &dst).map_err(|e| e.to_string())?;
                    thumb_pairs.push((dst, dir.join("thumbs").join(thumb_file_name(&file))));
                    let note = notes.get(i).cloned().unwrap_or_default();
                    slides.push(json!({ "file": file, "notes": note }));
                }
            } else {
                for (i, png) in pages.iter().enumerate() {
                    let file = slide_name(i, "png");
                    let dst = dir.join(&file);
                    fs::write(&dst, png).map_err(|e| e.to_string())?;
                    thumb_pairs.push((dst, dir.join("thumbs").join(thumb_file_name(&file))));
                    let note = notes.get(i).cloned().unwrap_or_default();
                    slides.push(json!({ "file": file, "notes": note }));
                }
            }

            let mut playback: Option<&str> = None;
            if source == "pdf"
                && let Some(sp) = source_path
            {
                let p = Path::new(sp);
                let is_pdf = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|e| e.eq_ignore_ascii_case("pdf"));
                if p.is_absolute() && is_pdf && p.is_file() {
                    fs::copy(p, dir.join("original.pdf")).map_err(|e| e.to_string())?;
                    fs::copy(p, dir.join("source.pdf")).map_err(|e| e.to_string())?;
                    playback = Some("vector");
                }
            }

            let mut deck = Map::new();
            deck.insert("id".into(), Value::String(id.clone()));
            deck.insert("name".into(), Value::String(name.to_string()));
            deck.insert("source".into(), Value::String(source.to_string()));
            deck.insert("width".into(), json!(width));
            deck.insert("height".into(), json!(height));
            deck.insert("slides".into(), Value::Array(slides));
            deck.insert("eventId".into(), Value::String(event_id.to_string()));
            if let Some(pb) = playback {
                deck.insert("playback".into(), Value::String(pb.to_string()));
            }
            let deck_val = Value::Object(deck);
            self.write_deck(&deck_val)?;

            let ev_idx = self.find_event_idx(event_id)?;
            if let Some(Value::Array(ids)) = self.events[ev_idx].get_mut("deckIds") {
                ids.push(Value::String(id.clone()));
            }
            if let Err(e) = self.save_events() {
                if let Some(Value::Array(ids)) = self.events[ev_idx].get_mut("deckIds") {
                    ids.retain(|x| x.as_str() != Some(id.as_str()));
                }
                return Err(e);
            }

            // Generate thumbnails asynchronously in the background.
            std::thread::spawn(move || {
                for (src, dst) in thumb_pairs {
                    if !dst.exists() && src.exists() {
                        let _ = write_thumbnail(&src, &dst);
                    }
                }
            });

            Ok(deck_val)
        })();
        if res.is_err() {
            let _ = fs::remove_dir_all(&dir);
        }
        res
    }

    /// Adds a folder or PowerPoint deck whose slide PNGs (and optional videos / source / PDF) are on disk.
    #[allow(clippy::too_many_arguments)]
    pub fn add_deck(
        &mut self,
        event_id: &str,
        name: &str,
        source: &str,
        width: i64,
        height: i64,
        slides_in: &[DeckSlideInput],
        source_path: Option<&Path>,
        pdf_path: Option<&Path>,
        playback: Option<&str>,
        is_static: Option<bool>,
    ) -> Result<Value, String> {
        let _ = self.find_event_idx(event_id)?;
        let id = Uuid::new_v4().to_string();
        let dir = self.deck_dir(&id)?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let res = (|| -> Result<Value, String> {
            let mut slides = Vec::with_capacity(slides_in.len());
            let mut thumb_pairs = Vec::with_capacity(slides_in.len());
            for (i, s) in slides_in.iter().enumerate() {
                let file = slide_name(i, "png");
                let dst = dir.join(&file);
                fs::copy(&s.png_path, &dst).map_err(|e| e.to_string())?;
                thumb_pairs.push((dst, dir.join("thumbs").join(thumb_file_name(&file))));
                let mut sm = Map::new();
                sm.insert("file".into(), Value::String(file));
                sm.insert("notes".into(), Value::String(s.notes.clone()));
                if let Some(c) = s.clicks
                    && c > 0
                {
                    sm.insert("clicks".into(), json!(c));
                }
                if s.hidden {
                    sm.insert("hidden".into(), Value::Bool(true));
                }
                if let Some(vp) = &s.video_path {
                    let vfile = slide_name(i, "mp4");
                    fs::copy(vp, dir.join(&vfile)).map_err(|e| e.to_string())?;
                    sm.insert("video".into(), Value::String(vfile));
                }
                slides.push(Value::Object(sm));
            }
            if let Some(sp) = source_path
                && sp.is_file()
            {
                let ext = sp
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.to_ascii_lowercase())
                    .unwrap_or_else(|| "pptx".into());
                fs::copy(sp, dir.join(format!("original.{ext}"))).map_err(|e| e.to_string())?;
                fs::copy(sp, dir.join(format!("source.{ext}"))).map_err(|e| e.to_string())?;
            }
            if let Some(pp) = pdf_path
                && pp.is_file()
            {
                fs::copy(pp, dir.join("source.pdf")).map_err(|e| e.to_string())?;
            }
            let mut deck = Map::new();
            deck.insert("id".into(), Value::String(id.clone()));
            deck.insert("name".into(), Value::String(name.to_string()));
            deck.insert("source".into(), Value::String(source.to_string()));
            deck.insert("width".into(), json!(width));
            deck.insert("height".into(), json!(height));
            deck.insert("slides".into(), Value::Array(slides));
            deck.insert("eventId".into(), Value::String(event_id.to_string()));
            if let Some(pb) = playback {
                deck.insert("playback".into(), Value::String(pb.to_string()));
            }
            if let Some(st) = is_static {
                deck.insert("importStatic".into(), Value::Bool(st));
            }
            let deck_val = Value::Object(deck);
            self.write_deck(&deck_val)?;

            let ev_idx = self.find_event_idx(event_id)?;
            if let Some(Value::Array(ids)) = self.events[ev_idx].get_mut("deckIds") {
                ids.push(Value::String(id.clone()));
            }
            if let Err(e) = self.save_events() {
                if let Some(Value::Array(ids)) = self.events[ev_idx].get_mut("deckIds") {
                    ids.retain(|x| x.as_str() != Some(id.as_str()));
                }
                return Err(e);
            }
            std::thread::spawn(move || {
                for (src, dst) in thumb_pairs {
                    if !dst.exists() && src.exists() {
                        let _ = write_thumbnail(&src, &dst);
                    }
                }
            });
            Ok(deck_val)
        })();
        if res.is_err() {
            let _ = fs::remove_dir_all(&dir);
        }
        res
    }

    /// Adds a one-slide media deck (video file + poster PNG + duration).
    #[allow(clippy::too_many_arguments)]
    pub fn add_media_deck(
        &mut self,
        event_id: &str,
        name: &str,
        width: i64,
        height: i64,
        poster_bytes: &[u8],
        video_path: &Path,
        duration: f64,
    ) -> Result<Value, String> {
        let ext = video_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if !matches!(ext.as_str(), "mp4" | "m4v" | "mov" | "webm" | "mkv" | "ogv") {
            return Err("This file type is not supported. Choose an MP4, M4V, MOV, WebM, MKV or OGV video.".into());
        }
        let _ = self.find_event_idx(event_id)?;
        let id = Uuid::new_v4().to_string();
        let dir = self.deck_dir(&id)?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let res = (|| -> Result<Value, String> {
            let file = slide_name(0, "png");
            let video = slide_name(0, &ext);
            let poster_dst = dir.join(&file);
            fs::write(&poster_dst, poster_bytes).map_err(|e| e.to_string())?;
            fs::copy(video_path, dir.join(&video)).map_err(|e| e.to_string())?;
            let deck = json!({
                "id": id,
                "name": name,
                "source": "media",
                "width": width,
                "height": height,
                "slides": [{ "file": file, "notes": "", "video": video, "duration": duration }],
                "eventId": event_id
            });
            self.write_deck(&deck)?;
            let ev_idx = self.find_event_idx(event_id)?;
            if let Some(Value::Array(ids)) = self.events[ev_idx].get_mut("deckIds") {
                ids.push(Value::String(id.clone()));
            }
            if let Err(e) = self.save_events() {
                if let Some(Value::Array(ids)) = self.events[ev_idx].get_mut("deckIds") {
                    ids.retain(|x| x.as_str() != Some(id.as_str()));
                }
                return Err(e);
            }
            let thumb_dst = dir.join("thumbs").join(thumb_file_name(&file));
            std::thread::spawn(move || {
                if !thumb_dst.exists() && poster_dst.exists() {
                    let _ = write_thumbnail(&poster_dst, &thumb_dst);
                }
            });
            Ok(deck)
        })();
        if res.is_err() {
            let _ = fs::remove_dir_all(&dir);
        }
        res
    }

    /// A web deck: one placeholder picture (replaced by a snapshot of the page once it loads)
    /// and the address. `url` must already be cleaned (`sanitize_web_url`).
    pub fn add_web_deck(
        &mut self,
        event_id: &str,
        name: &str,
        url: &str,
        width: i64,
        height: i64,
        placeholder_png: &[u8],
    ) -> Result<Value, String> {
        let _ = self.find_event_idx(event_id)?;
        let id = Uuid::new_v4().to_string();
        let dir = self.deck_dir(&id)?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let res = (|| -> Result<Value, String> {
            let file = slide_name(0, "png");
            fs::write(dir.join(&file), placeholder_png).map_err(|e| e.to_string())?;
            let deck = json!({
                "id": id,
                "name": name,
                "source": "web",
                "width": width,
                "height": height,
                "slides": [{ "file": file, "notes": "" }],
                "web": { "url": url },
                "eventId": event_id
            });
            self.write_deck(&deck)?;
            let ev_idx = self.find_event_idx(event_id)?;
            if let Some(Value::Array(ids)) = self.events[ev_idx].get_mut("deckIds") {
                ids.push(Value::String(id.clone()));
            }
            if let Err(e) = self.save_events() {
                if let Some(Value::Array(ids)) = self.events[ev_idx].get_mut("deckIds") {
                    ids.retain(|x| x.as_str() != Some(id.as_str()));
                }
                return Err(e);
            }
            Ok(deck)
        })();
        if res.is_err() {
            let _ = fs::remove_dir_all(&dir);
        }
        res
    }

    /// Saves a new address of a web deck. `url` must already be cleaned.
    /// Saves a web deck's page zoom (1 is the default and is not stored).
    pub fn set_web_zoom(&mut self, deck_id: &str, zoom: f64) -> Result<Value, String> {
        let mut deck = self.get_deck(deck_id)?;
        if deck.get("source").and_then(Value::as_str) != Some("web") {
            return Err("This deck is not a web page. Choose a web deck from the list.".into());
        }
        if !web_rs::port::is_page_zoom(json!(zoom)).unwrap_or(false) {
            return Err("Choose a page zoom from the list.".into());
        }
        let url = deck
            .get("web")
            .and_then(|w| w.get("url"))
            .cloned()
            .unwrap_or(Value::Null);
        let mut web = json!({ "url": url });
        if zoom != 1.0 {
            web["zoom"] = json!(zoom);
        }
        deck["web"] = web;
        self.write_deck(&deck)?;
        Ok(deck)
    }

    pub fn set_web_url(&mut self, deck_id: &str, url: &str) -> Result<Value, String> {
        let mut deck = self.get_deck(deck_id)?;
        if deck.get("source").and_then(Value::as_str) != Some("web") {
            return Err("This deck is not a web page. Choose a web deck from the list.".into());
        }
        let mut web = deck.get("web").cloned().unwrap_or_else(|| json!({}));
        web["url"] = Value::String(url.to_string());
        deck["web"] = web;
        self.write_deck(&deck)?;
        Ok(deck)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_folder_starts_with_zero_events() {
        let dir = std::env::temp_dir().join(format!("bc-lib-empty-{}", Uuid::new_v4()));
        let lib = Library::new(dir.clone()).unwrap();
        assert!(lib.list_events().is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn events_sections_decks_and_roundtrip() {
        let dir = std::env::temp_dir().join(format!("bc-lib-rt-{}", Uuid::new_v4()));
        let mut lib = Library::new(dir.clone()).unwrap();
        let ev = lib
            .create_event(
                "  Gala  ",
                1795756335169,
                Some(&json!({
                    "canvas": { "width": 3840, "height": 2160 },
                    "outputs": { "hdmi": false, "omt": true, "ndi": false }
                })),
            )
            .unwrap();
        let ev_id = ev["id"].as_str().unwrap().to_string();
        assert_eq!(ev["name"], json!("Gala"));
        assert_eq!(ev["canvas"], json!({ "width": 3840, "height": 2160 }));
        assert_eq!(
            ev["outputs"],
            json!({ "hdmi": false, "omt": true, "ndi": false })
        );

        // Add rendered deck and check summaries
        let deck = lib
            .add_rendered_deck(&ev_id, "Intro", "pdf", 1920, 1080, vec![vec![1, 2, 3]], None, &[], None)
            .unwrap();
        let deck_id = deck["id"].as_str().unwrap().to_string();
        let sums = lib.event_summaries();
        assert_eq!(sums[0]["deckCount"], json!(1));
        assert_eq!(sums[0]["first"]["deckId"], json!(deck_id));

        // Sections and deck audio
        let sec = lib.add_section(&ev_id, &json!("end"), Some("Part 2")).unwrap();
        assert_eq!(sec["event"]["sections"][0]["name"], json!("Part 2"));
        let d_audio = lib
            .set_deck_audio(&ev_id, &deck_id, &json!({ "volume": 400, "muted": false }))
            .unwrap();
        assert_eq!(d_audio["audio"]["volume"], json!(400));

        // Reload from disk and verify everything survived
        let mut reloaded = Library::new(dir.clone()).unwrap();
        assert_eq!(reloaded.list_events().len(), 1);
        let decks = reloaded.get_decks(&ev_id).unwrap();
        assert_eq!(decks.len(), 1);
        assert_eq!(decks[0]["audio"]["volume"], json!(400));

        let _ = fs::remove_dir_all(&dir);
    }
}
