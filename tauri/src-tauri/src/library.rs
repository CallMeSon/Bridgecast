//! Disk-backed events and deck library (`events.json`, `decks/<uuid>/deck.json`, `kv/<eventId>/`),
//! schema-compatible with Electron's `src/main/library.ts`.

use crate::settings::{append_line_checked, write_json_atomic};
use base64::{DecodeError, Engine as _, engine::general_purpose::STANDARD};
use image::imageops::FilterType;
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

pub const DECK_NAME_MAX: usize = 120;
pub const KV_MAX_BYTES: u64 = 50 * 1024 * 1024;
pub const THUMB_WIDTH: u32 = 320;
pub const THUMB_QUALITY: u8 = 80;
pub const JOURNAL_FILE: &str = "events.journal.jsonl";
pub const JOURNAL_COMPACT_EVERY: usize = 32;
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

/// Validates what the Bridgecast PPT player reported for a deck: `[{ "slide": 0..N, "text": "..." }]`.
/// Non-arrays return `None` (never checked); an empty array returns `Some(vec![])` (checked, clean).
pub fn sanitize_player_report(raw: &Value) -> Option<Vec<Value>> {
    let arr = raw.as_array()?;
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let Some(slide) = obj.get("slide").and_then(Value::as_u64) else {
            continue;
        };
        let Some(text) = obj
            .get("text")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        out.push(json!({ "slide": slide, "text": text }));
    }
    Some(out)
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

/// Default bounded worker count for background thumbnails: leaves at least half the logical
/// CPUs free for on-air capture, frame pacing and rendering, capped at 4.
pub fn default_thumb_threads() -> usize {
    let cpus = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    (cpus / 2).clamp(1, 4)
}

/// Generates thumbnails for `(src, dst)` pairs using at most `max_threads` worker threads.
pub fn write_thumbnails_bounded(thumbs: &[(PathBuf, PathBuf)], max_threads: usize) {
    if thumbs.is_empty() {
        return;
    }
    let workers = max_threads.max(1).min(thumbs.len());
    if workers == 1 {
        for (src, dst) in thumbs {
            if !dst.exists() && src.exists() {
                let _ = write_thumbnail(src, dst);
            }
        }
        return;
    }
    let next = AtomicUsize::new(0);
    std::thread::scope(|s| {
        for _ in 0..workers {
            s.spawn(|| loop {
                let idx = next.fetch_add(1, Ordering::Relaxed);
                if idx >= thumbs.len() {
                    break;
                }
                let (src, dst) = &thumbs[idx];
                if !dst.exists() && src.exists() {
                    let _ = write_thumbnail(src, dst);
                }
            });
        }
    });
}

fn write_thumbnails_later(thumbs: Vec<(PathBuf, PathBuf)>) {
    let threads = default_thumb_threads();
    std::thread::spawn(move || {
        write_thumbnails_bounded(&thumbs, threads);
    });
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
    // Only the `thumbs` folder itself: a late thumbnail must not bring back a deleted deck.
    if let Some(parent) = dest.parent()
        && let Err(e) = fs::create_dir(parent)
        && e.kind() != std::io::ErrorKind::AlreadyExists
    {
        return Err(e.to_string());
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
    STANDARD.decode(s).map_err(|e| match e {
        DecodeError::InvalidByte(..) => "invalid base64 character".to_string(),
        _ => "invalid base64 length".to_string(),
    })
}

/// A renderer import that stops sending pages is cleaned up after this long without a page.
const STAGING_IDLE: Duration = Duration::from_secs(10 * 60);
/// More pages than any real deck: a bound on what one batch may write to disk.
const MAX_PAGES: usize = 5000;
const STAGING_PREFIX: &str = "bridgecast-stage-";

/// Removes the page folders of unfinished imports under `temp`, this run's and earlier ones'.
fn remove_idle_staging(temp: &Path, idle: Duration) {
    let Ok(entries) = fs::read_dir(temp) else {
        return;
    };
    for entry in entries.flatten() {
        // Only `bridgecast-stage-<uuid>` folders as `PageStaging::add` names them.
        let ours = entry.file_name().to_str().is_some_and(|name| {
            name.strip_prefix(STAGING_PREFIX)
                .is_some_and(|id| Uuid::parse_str(id).is_ok_and(|u| u.to_string() == id))
        });
        if !ours || !entry.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        // A folder's write time moves with every page added to it.
        let written = entry.metadata().and_then(|m| m.modified());
        if written.is_ok_and(|t| t.elapsed().is_ok_and(|age| age >= idle)) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

/// Looks for idle page folders now and then every minute, for as long as the app runs.
pub fn watch_staging() {
    std::thread::spawn(|| {
        loop {
            remove_idle_staging(&std::env::temp_dir(), STAGING_IDLE);
            std::thread::sleep(Duration::from_secs(60));
        }
    });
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
            Some(existing) if self.batches.get(&existing).is_some_and(|b| b.0.is_dir()) => existing,
            Some(_) => {
                return Err(
                    "The page staging batch was not found. Try importing the file again.".into(),
                );
            }
            None => {
                let new_id = Uuid::new_v4().to_string();
                let dir = std::env::temp_dir().join(format!("{STAGING_PREFIX}{new_id}"));
                fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                self.batches.insert(new_id.clone(), (dir, Vec::new()));
                new_id
            }
        };
        let (dir, pages) = self
            .batches
            .get_mut(&id)
            .ok_or_else(|| "staging batch missing".to_string())?;
        if pages.len() >= MAX_PAGES {
            return Err("The import result is not valid. Try importing the file again.".into());
        }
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

/// A PowerPoint file exported again (PNGs, notes, clicks, optional PDF) for `replace`.
#[derive(Debug)]
pub struct ImportedDeck {
    pub width: i64,
    pub height: i64,
    pub slides: Vec<DeckSlideInput>,
    pub pdf_path: Option<PathBuf>,
    pub is_static: bool,
    /// The PowerPoint file the slides came from; it becomes the deck's `source.*`.
    pub source_path: PathBuf,
}

/// The PowerPoint file kinds a deck keeps as `original.*`, `source.*` and `edit.*`.
const POWERPOINT_EXTS: [&str; 3] = [".pptx", ".ppt", ".odp"];

/// Files of a deck folder that a replacement swaps out: slide PNGs and MP4s, `source.*`, `thumbs`.
fn is_replaced_name(name: &str) -> bool {
    let b = name.as_bytes();
    let numbered = b.len() == 7
        && b[..3].iter().all(u8::is_ascii_digit)
        && matches!(&name[3..], ".png" | ".mp4");
    numbered || name.starts_with("source.") || name == "thumbs"
}

/// Same length and same bytes, read in pieces (a PowerPoint file may be hundreds of MB).
fn same_file(a: &Path, b: &Path) -> bool {
    use std::io::Read;
    fn fill(f: &mut fs::File, buf: &mut [u8]) -> std::io::Result<usize> {
        let mut n = 0;
        while n < buf.len() {
            let k = f.read(&mut buf[n..])?;
            if k == 0 {
                break;
            }
            n += k;
        }
        Ok(n)
    }
    let (Ok(mut fa), Ok(mut fb)) = (fs::File::open(a), fs::File::open(b)) else {
        return false;
    };
    let (mut pa, mut pb) = (vec![0u8; 1 << 16], vec![0u8; 1 << 16]);
    loop {
        let (Ok(na), Ok(nb)) = (fill(&mut fa, &mut pa), fill(&mut fb, &mut pb)) else {
            return false;
        };
        if na != nb || pa[..na] != pb[..nb] {
            return false;
        }
        if na == 0 {
            return true;
        }
    }
}

/// New files of a deck built next to it (`.new-<tag>`), not yet swapped in. Dropping it removes them.
#[derive(Debug)]
pub struct StagedReplacement {
    stage: PathBuf,
    slides: Vec<Value>,
}

/// Deletes the folder of a removed deck. Windows refuses while something still has a file in it
/// open (a page's last picture, a virus scanner), so it tries for two seconds: not under the
/// library lock.
pub fn delete_deck_folder(dir: &Path) -> Result<(), String> {
    let end = Instant::now() + Duration::from_secs(2);
    loop {
        match fs::remove_dir_all(dir) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                if Instant::now() >= end {
                    return Err(format!(
                        "The deck was removed, but its files could not be deleted. Close any program that has them open. ({e})"
                    ));
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            _ => return Ok(()),
        }
    }
}

impl Drop for StagedReplacement {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.stage);
    }
}

/// Copies the new slides, `source.*` and `source.pdf` into a staging folder inside `dir`.
/// Needs no library lock: only the swap (`Library::install_replacement`) does.
pub fn stage_replacement(dir: &Path, imported: &ImportedDeck) -> Result<StagedReplacement, String> {
    if imported.slides.is_empty() {
        return Err("The new version has no slides. Save the file with at least one slide.".into());
    }
    let ext = imported
        .source_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| format!(".{}", e.to_ascii_lowercase()))
        .unwrap_or_default();
    if !POWERPOINT_EXTS.contains(&ext.as_str()) {
        return Err("The new version is not a PowerPoint file. Save it as PPTX or PPT.".into());
    }
    let stage = dir.join(format!(".new-{}", Uuid::new_v4()));
    fs::create_dir(&stage).map_err(|e| e.to_string())?;
    let mut staged = StagedReplacement {
        stage: stage.clone(),
        slides: Vec::new(),
    };
    for (i, s) in imported.slides.iter().enumerate() {
        let file = slide_name(i, "png");
        fs::copy(&s.png_path, stage.join(&file)).map_err(|e| e.to_string())?;
        let mut meta = Map::new();
        meta.insert("file".into(), Value::String(file));
        meta.insert("notes".into(), Value::String(s.notes.clone()));
        if let Some(c) = s.clicks.filter(|&c| c > 0) {
            meta.insert("clicks".into(), json!(c));
        }
        if s.hidden {
            meta.insert("hidden".into(), Value::Bool(true));
        }
        staged.slides.push(Value::Object(meta));
    }
    fs::copy(&imported.source_path, stage.join(format!("source{ext}"))).map_err(|e| e.to_string())?;
    if let Some(pdf) = imported.pdf_path.as_ref().filter(|p| p.is_file()) {
        fs::copy(pdf, stage.join("source.pdf")).map_err(|e| e.to_string())?;
    }
    Ok(staged)
}

/// One deck file copy. The e2e build can slow it down, to stand in for a large file on a slow disk.
fn copy_file(from: impl AsRef<Path>, to: impl AsRef<Path>) -> std::io::Result<u64> {
    #[cfg(feature = "e2e")]
    if let Some(ms) = std::env::var("BRIDGECAST_E2E_SLOW_COPY_MS")
        .ok()
        .and_then(|v| v.parse().ok())
    {
        std::thread::sleep(std::time::Duration::from_millis(ms));
    }
    fs::copy(from, to)
}

/// A new deck folder that is filled with no lock on the library, so a long copy holds up nothing.
/// `Library::register` lists it in its event. A folder that is never registered is removed.
pub struct StagedDeck {
    event_id: String,
    id: String,
    dir: PathBuf,
    deck: Value,
    thumbs: Vec<(PathBuf, PathBuf)>,
    registered: bool,
}

impl StagedDeck {
    fn new(root: &Path, event_id: &str) -> Result<Self, String> {
        let id = Uuid::new_v4().to_string();
        let dir = root.join("decks").join(&id);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(Self {
            event_id: event_id.to_string(),
            id,
            dir,
            deck: Value::Null,
            thumbs: Vec::new(),
            registered: false,
        })
    }

    pub fn set_player_report(&mut self, report: Vec<Value>) {
        if let Some(obj) = self.deck.as_object_mut() {
            obj.insert("playerReport".into(), Value::Array(report));
        }
    }
}

impl Drop for StagedDeck {
    fn drop(&mut self) {
        if !self.registered {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }
}

/// A PDF or image deck from rendered pages.
#[allow(clippy::too_many_arguments)]
pub fn stage_rendered_deck(
    root: &Path,
    event_id: &str,
    name: &str,
    source: &str,
    width: i64,
    height: i64,
    pages: Vec<Vec<u8>>,
    staged_files: Option<Vec<PathBuf>>,
    notes: &[String],
    source_path: Option<&str>,
) -> Result<StagedDeck, String> {
    let mut staged = StagedDeck::new(root, event_id)?;
    let (id, dir) = (staged.id.clone(), staged.dir.clone());

    let mut slides = Vec::new();
    if let Some(files) = staged_files {
        for (i, src_png) in files.iter().enumerate() {
            let file = slide_name(i, "png");
            let dst = dir.join(&file);
            copy_file(src_png, &dst).map_err(|e| e.to_string())?;
            staged.thumbs.push((dst, dir.join("thumbs").join(thumb_file_name(&file))));
            let note = notes.get(i).cloned().unwrap_or_default();
            slides.push(json!({ "file": file, "notes": note }));
        }
    } else {
        for (i, png) in pages.iter().enumerate() {
            let file = slide_name(i, "png");
            let dst = dir.join(&file);
            fs::write(&dst, png).map_err(|e| e.to_string())?;
            staged.thumbs.push((dst, dir.join("thumbs").join(thumb_file_name(&file))));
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
            copy_file(p, dir.join("original.pdf")).map_err(|e| e.to_string())?;
            copy_file(p, dir.join("source.pdf")).map_err(|e| e.to_string())?;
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
    staged.deck = Value::Object(deck);
    Ok(staged)
}

/// A folder or PowerPoint deck whose slide PNGs (and optional videos / source / PDF) are on disk.
#[allow(clippy::too_many_arguments)]
pub fn stage_deck(
    root: &Path,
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
) -> Result<StagedDeck, String> {
    let mut staged = StagedDeck::new(root, event_id)?;
    let (id, dir) = (staged.id.clone(), staged.dir.clone());

    let mut slides = Vec::with_capacity(slides_in.len());
    for (i, s) in slides_in.iter().enumerate() {
        let file = slide_name(i, "png");
        let dst = dir.join(&file);
        copy_file(&s.png_path, &dst).map_err(|e| e.to_string())?;
        staged.thumbs.push((dst, dir.join("thumbs").join(thumb_file_name(&file))));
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
            copy_file(vp, dir.join(&vfile)).map_err(|e| e.to_string())?;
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
        copy_file(sp, dir.join(format!("original.{ext}"))).map_err(|e| e.to_string())?;
        copy_file(sp, dir.join(format!("source.{ext}"))).map_err(|e| e.to_string())?;
    }
    if let Some(pp) = pdf_path
        && pp.is_file()
    {
        copy_file(pp, dir.join("source.pdf")).map_err(|e| e.to_string())?;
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
    staged.deck = Value::Object(deck);
    Ok(staged)
}

/// A one-slide media deck (video file + poster PNG + duration).
#[allow(clippy::too_many_arguments)]
pub fn stage_media_deck(
    root: &Path,
    event_id: &str,
    name: &str,
    width: i64,
    height: i64,
    poster_bytes: &[u8],
    video_path: &Path,
    duration: f64,
) -> Result<StagedDeck, String> {
    let ext = video_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(ext.as_str(), "mp4" | "m4v" | "mov" | "webm" | "mkv" | "ogv") {
        return Err("This file type is not supported. Choose an MP4, M4V, MOV, WebM, MKV or OGV video.".into());
    }
    let mut staged = StagedDeck::new(root, event_id)?;
    let (id, dir) = (staged.id.clone(), staged.dir.clone());

    let file = slide_name(0, "png");
    let video = slide_name(0, &ext);
    let poster_dst = dir.join(&file);
    fs::write(&poster_dst, poster_bytes).map_err(|e| e.to_string())?;
    copy_file(video_path, dir.join(&video)).map_err(|e| e.to_string())?;
    staged.deck = json!({
        "id": id,
        "name": name,
        "source": "media",
        "width": width,
        "height": height,
        "slides": [{ "file": file, "notes": "", "video": video, "duration": duration }],
        "eventId": event_id
    });
    staged
        .thumbs
        .push((poster_dst, dir.join("thumbs").join(thumb_file_name(&file))));
    Ok(staged)
}

fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

fn sanitize_event(ev: &mut Value) {
    let Some(obj) = ev.as_object_mut() else {
        return;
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
    if !obj.get("kvName").is_some_and(Value::is_string) {
        obj.remove("kvName");
    }
}

fn apply_journal_entry(events: &mut Vec<Value>, entry: &Value) -> bool {
    let Some(op) = entry.get("op").and_then(Value::as_str) else {
        return false;
    };
    match op {
        "putEvent" => {
            let Some(mut ev) = entry.get("event").cloned() else {
                return false;
            };
            let Some(id) = ev.get("id").and_then(Value::as_str).map(ToString::to_string) else {
                return false;
            };
            sanitize_event(&mut ev);
            if let Some(slot) = events
                .iter_mut()
                .find(|e| e.get("id").and_then(Value::as_str) == Some(id.as_str()))
            {
                *slot = ev;
            } else {
                events.push(ev);
            }
            true
        }
        "deleteEvent" => {
            let Some(id) = entry.get("id").and_then(Value::as_str) else {
                return false;
            };
            events.retain(|e| e.get("id").and_then(Value::as_str) != Some(id));
            true
        }
        "touch" => {
            let (Some(id), Some(ts)) = (
                entry.get("id").and_then(Value::as_str),
                entry.get("lastOpened"),
            ) else {
                return false;
            };
            if let Some(ev) = events
                .iter_mut()
                .find(|e| e.get("id").and_then(Value::as_str) == Some(id))
                && let Some(obj) = ev.as_object_mut()
            {
                obj.insert("lastOpened".into(), ts.clone());
                sanitize_event(ev);
            }
            true
        }
        "addDeck" => {
            let (Some(id), Some(deck_id)) = (
                entry.get("id").and_then(Value::as_str),
                entry.get("deckId").and_then(Value::as_str),
            ) else {
                return false;
            };
            if let Some(ev) = events
                .iter_mut()
                .find(|e| e.get("id").and_then(Value::as_str) == Some(id))
                && let Some(Value::Array(ids)) = ev.get_mut("deckIds")
                && !ids.iter().any(|x| x.as_str() == Some(deck_id))
            {
                ids.push(Value::String(deck_id.to_string()));
            }
            true
        }
        "removeDeck" => {
            let (Some(id), Some(deck_id)) = (
                entry.get("id").and_then(Value::as_str),
                entry.get("deckId").and_then(Value::as_str),
            ) else {
                return false;
            };
            if let Some(ev) = events
                .iter_mut()
                .find(|e| e.get("id").and_then(Value::as_str) == Some(id))
                && let Some(obj) = ev.as_object_mut()
                && let Some(pos) = obj
                    .get("deckIds")
                    .and_then(Value::as_array)
                    .and_then(|a| a.iter().position(|x| x.as_str() == Some(deck_id)))
            {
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
            true
        }
        "patchOutputs" => {
            let (Some(id), Some(outputs)) = (
                entry.get("id").and_then(Value::as_str),
                entry.get("outputs"),
            ) else {
                return false;
            };
            if let Some(clean) = sanitize_event_outputs(outputs)
                && let Some(ev) = events
                    .iter_mut()
                    .find(|e| e.get("id").and_then(Value::as_str) == Some(id))
                && let Some(obj) = ev.as_object_mut()
            {
                obj.insert("outputs".into(), clean);
            }
            true
        }
        _ => false,
    }
}

pub struct Library {
    root: PathBuf,
    events: Vec<Value>,
    deck_cache: HashMap<String, Value>,
    /// Decks whose old edit.* could not be deleted (still open in PowerPoint); see `discard_edit`.
    stale_edits: HashSet<String>,
    journal_enabled: bool,
    events_base_hash: u64,
    journal_pending: usize,
    journal_compact_every: usize,
}

impl Library {
    pub fn new(root: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(root.join("decks")).map_err(|e| e.to_string())?;
        let (events, events_base_hash, journal_pending) = Self::load_events_with_journal(&root)?;
        Ok(Self {
            root,
            events,
            deck_cache: HashMap::new(),
            stale_edits: HashSet::new(),
            journal_enabled: false,
            events_base_hash,
            journal_pending,
            journal_compact_every: JOURNAL_COMPACT_EVERY,
        })
    }

    pub fn set_journal_enabled(&mut self, enabled: bool) {
        self.journal_enabled = enabled;
    }

    pub fn journal_pending(&self) -> usize {
        self.journal_pending
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn events_file(&self) -> PathBuf {
        self.root.join("events.json")
    }

    fn journal_file(&self) -> PathBuf {
        self.root.join(JOURNAL_FILE)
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

    /// Reads only `events.json` (the format used by Electron and older Rust builds).
    pub fn load_events_legacy(root: &Path) -> Result<Vec<Value>, String> {
        let (events, _) = Self::load_events_snapshot(root)?;
        Ok(events)
    }

    fn load_events_snapshot(root: &Path) -> Result<(Vec<Value>, u64), String> {
        let file = root.join("events.json");
        if !file.exists() {
            return Ok((Vec::new(), 0));
        }
        let bytes = fs::read(&file).map_err(|_| {
            "events.json is damaged and cannot be read. Restore it from a backup, or delete the file to start over.".to_string()
        })?;
        let base_hash = fnv1a_64(&bytes);
        let text = String::from_utf8(bytes).map_err(|_| {
            "events.json is damaged and cannot be read. Restore it from a backup, or delete the file to start over.".to_string()
        })?;
        let parsed: Value = serde_json::from_str(&text).map_err(|_| {
            "events.json is damaged and cannot be read. Restore it from a backup, or delete the file to start over.".to_string()
        })?;
        let Some(mut arr) = parsed.as_array().cloned() else {
            return Err("events.json is damaged and cannot be read. Restore it from a backup, or delete the file to start over.".into());
        };
        for ev in &mut arr {
            sanitize_event(ev);
        }
        Ok((arr, base_hash))
    }

    fn load_events_with_journal(root: &Path) -> Result<(Vec<Value>, u64, usize), String> {
        let (mut arr, base_hash) = Self::load_events_snapshot(root)?;
        let journal = root.join(JOURNAL_FILE);
        if !journal.is_file() {
            return Ok((arr, base_hash, 0));
        }
        let Ok(raw) = fs::read(&journal) else {
            return Ok((arr, base_hash, 0));
        };
        // Only complete newline-terminated lines are considered committed; a crash mid-write
        // leaves a trailing fragment without '\n' (or with a mismatched checksum), which is ignored.
        let expected_base = format!("{base_hash:016x}");
        let mut pending = 0usize;
        let mut start = 0usize;
        while let Some(rel_nl) = raw[start..].iter().position(|&b| b == b'\n') {
            let mut end = start + rel_nl;
            if end > start && raw[end - 1] == b'\r' {
                end -= 1;
            }
            let line = &raw[start..end];
            start += rel_nl + 1;
            if line.is_empty() {
                continue;
            }
            let Ok(line_str) = std::str::from_utf8(line) else {
                break;
            };
            let Some((hex_crc, json_str)) = line_str.split_once('|') else {
                break;
            };
            let Ok(crc) = u64::from_str_radix(hex_crc, 16) else {
                break;
            };
            if crc != fnv1a_64(json_str.as_bytes()) {
                break;
            }
            let Ok(entry) = serde_json::from_str::<Value>(json_str) else {
                break;
            };
            // If `events.json` was already compacted (or overwritten by Electron/older Rust),
            // its hash differs from `base` and the stale journal must not be replayed.
            if entry.get("base").and_then(Value::as_str) != Some(expected_base.as_str()) {
                return Ok((arr, base_hash, 0));
            }
            if !apply_journal_entry(&mut arr, &entry) {
                break;
            }
            pending += 1;
        }
        Ok((arr, base_hash, pending))
    }

    pub(crate) fn load_events(root: &Path) -> Result<Vec<Value>, String> {
        let (events, _, _) = Self::load_events_with_journal(root)?;
        Ok(events)
    }

    pub fn compact_events(&mut self) -> Result<(), String> {
        let path = self.events_file();
        write_json_atomic(&path, &Value::Array(self.events.clone()))?;
        self.events_base_hash = fs::read(&path).map(|b| fnv1a_64(&b)).unwrap_or(0);
        let _ = fs::remove_file(self.journal_file());
        self.journal_pending = 0;
        Ok(())
    }

    fn record_event_op(&mut self, mut entry: Value) -> Result<(), String> {
        if !self.journal_enabled || !self.events_file().is_file() {
            return self.compact_events();
        }
        if let Some(obj) = entry.as_object_mut() {
            obj.insert("base".into(), Value::String(format!("{:016x}", self.events_base_hash)));
        }
        let json_str = serde_json::to_string(&entry).map_err(|e| e.to_string())?;
        let line = format!("{:016x}|{json_str}\n", fnv1a_64(json_str.as_bytes()));
        append_line_checked(&self.journal_file(), &line)?;
        self.journal_pending += 1;
        if self.journal_pending >= self.journal_compact_every {
            self.compact_events()?;
        }
        Ok(())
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
        if let Err(e) = self.record_event_op(json!({ "op": "putEvent", "event": val })) {
            self.events.pop();
            return Err(e);
        }
        Ok(val)
    }

    pub fn touch_event(&mut self, event_id: &str, now: i64) -> Result<Value, String> {
        let idx = self.find_event_idx(event_id)?;
        let prev = self.events[idx].clone();
        if let Some(obj) = self.events[idx].as_object_mut() {
            obj.insert("lastOpened".into(), json!(now));
        }
        if let Err(e) = self.record_event_op(json!({ "op": "touch", "id": event_id, "lastOpened": now })) {
            self.events[idx] = prev;
            return Err(e);
        }
        Ok(self.events[idx].clone())
    }

    pub fn set_archived(&mut self, event_id: &str, archived: bool) -> Result<Value, String> {
        let idx = self.find_event_idx(event_id)?;
        let prev = self.events[idx].clone();
        if let Some(obj) = self.events[idx].as_object_mut() {
            if archived {
                obj.insert("archived".into(), Value::Bool(true));
            } else {
                obj.remove("archived");
            }
        }
        let next_ev = self.events[idx].clone();
        if let Err(e) = self.record_event_op(json!({ "op": "putEvent", "event": next_ev })) {
            self.events[idx] = prev;
            return Err(e);
        }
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
        let removed = self.events.remove(idx);
        if let Err(e) = self.record_event_op(json!({ "op": "deleteEvent", "id": event_id })) {
            self.events.insert(idx, removed);
            return Err(e);
        }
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
            let player_report = obj.remove("playerReport");

            if let Some(Value::Bool(b)) = import_static {
                obj.insert("importStatic".into(), Value::Bool(b));
            }
            if let Some(raw) = player_report
                && let Some(clean) = sanitize_player_report(&raw)
            {
                obj.insert("playerReport".into(), Value::Array(clean));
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
                    && web_rs::port::is_page_zoom(json!(z)).unwrap_or(false)
                    && z != 1.0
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
        if let Err(e) = self.record_event_op(json!({ "op": "addDeck", "id": event_id, "deckId": deck_id })) {
            if let Some(arr) = self.events[idx]
                .get_mut("deckIds")
                .and_then(Value::as_array_mut)
            {
                arr.retain(|x| x.as_str() != Some(deck_id));
            }
            return Err(e);
        }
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
        let next_ev = self.events[idx].clone();
        if let Err(e) = self.record_event_op(json!({ "op": "putEvent", "event": next_ev })) {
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
        let next_ev = self.events[idx].clone();
        if let Err(e) = self.record_event_op(json!({ "op": "putEvent", "event": next_ev })) {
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
        let next_ev = self.events[idx].clone();
        if let Err(e) = self.record_event_op(json!({ "op": "putEvent", "event": next_ev })) {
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
        let next_ev = self.events[idx].clone();
        if let Err(e) = self.record_event_op(json!({ "op": "putEvent", "event": next_ev })) {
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

    /// Saves what the Bridgecast player reports about a deck (`playerReport`). Skips writing when
    /// the stored list already matches, so opening a deck on air does not touch disk needlessly.
    pub fn set_deck_player_report(
        &mut self,
        deck_id: &str,
        report: Vec<Value>,
    ) -> Result<bool, String> {
        let mut deck = self.read_deck(deck_id)?;
        let next = Value::Array(report);
        if deck.get("playerReport") == Some(&next) {
            return Ok(false);
        }
        if let Some(obj) = deck.as_object_mut() {
            obj.insert("playerReport".into(), next);
        }
        self.write_deck(&deck)?;
        Ok(true)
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
        let next_ev = self.events[idx].clone();
        if let Err(e) = self.record_event_op(json!({ "op": "putEvent", "event": next_ev })) {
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
        let prev = self.events[idx].clone();
        if let Some(obj) = self.events[idx].as_object_mut() {
            obj.insert("outputs".into(), next.clone());
        }
        if self
            .record_event_op(json!({ "op": "patchOutputs", "id": event_id, "outputs": next }))
            .is_err()
        {
            self.events[idx] = prev;
            return false;
        }
        true
    }

    /// Takes the deck out of its event. Answers its folder, for `delete_deck_folder`.
    pub fn remove_deck(&mut self, event_id: &str, deck_id: &str) -> Result<PathBuf, String> {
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
        if let Err(e) = self.record_event_op(json!({ "op": "removeDeck", "id": event_id, "deckId": deck_id })) {
            self.events[idx] = prev;
            return Err(e);
        }
        self.deck_cache.remove(deck_id);
        self.deck_dir(deck_id)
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
        let name = p.file_name().map(|n| n.to_string_lossy().into_owned());
        let prev = self.events[idx].clone();
        if let Some(obj) = self.events[idx].as_object_mut() {
            obj.insert("kv".into(), Value::String(file));
            obj.insert("kvName".into(), json!(name));
        }
        let next_ev = self.events[idx].clone();
        if let Err(e) = self.record_event_op(json!({ "op": "putEvent", "event": next_ev })) {
            self.events[idx] = prev;
            let _ = fs::remove_file(&target);
            return Err(e);
        }
        if let Some(old) = prev["kv"].as_str() {
            self.remove_kv_file(event_id, old);
        }
        Ok(self.events[idx].clone())
    }

    pub fn clear_kv(&mut self, event_id: &str) -> Result<Value, String> {
        let idx = self.find_event_idx(event_id)?;
        let prev = self.events[idx].clone();
        if let Some(old) = prev["kv"].as_str() {
            if let Some(obj) = self.events[idx].as_object_mut() {
                obj.remove("kv");
                obj.remove("kvName");
            }
            let next_ev = self.events[idx].clone();
            if let Err(e) = self.record_event_op(json!({ "op": "putEvent", "event": next_ev })) {
                self.events[idx] = prev;
                return Err(e);
            }
            self.remove_kv_file(event_id, old);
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

    /// Lists a staged deck in its event. Only this part of an import needs the library lock.
    pub fn register(&mut self, mut staged: StagedDeck) -> Result<Value, String> {
        let ev_idx = self.find_event_idx(&staged.event_id)?;
        self.write_deck(&staged.deck)?;
        let id = staged.id.clone();
        if let Some(Value::Array(ids)) = self.events[ev_idx].get_mut("deckIds") {
            ids.push(Value::String(id.clone()));
        }
        if let Err(e) = self.record_event_op(json!({ "op": "addDeck", "id": staged.event_id, "deckId": id })) {
            if let Some(Value::Array(ids)) = self.events[ev_idx].get_mut("deckIds") {
                ids.retain(|x| x.as_str() != Some(id.as_str()));
            }
            return Err(e);
        }
        staged.registered = true;
        write_thumbnails_later(std::mem::take(&mut staged.thumbs));
        Ok(std::mem::take(&mut staged.deck))
    }

    #[cfg(test)]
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
        let staged = stage_rendered_deck(
            &self.root,
            event_id,
            name,
            source,
            width,
            height,
            pages,
            staged_files,
            notes,
            source_path,
        )?;
        self.register(staged)
    }

    #[cfg(test)]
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
        let staged = stage_deck(
            &self.root,
            event_id,
            name,
            source,
            width,
            height,
            slides_in,
            source_path,
            pdf_path,
            playback,
            is_static,
        )?;
        self.register(staged)
    }

    #[cfg(test)]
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
        let _ = self.find_event_idx(event_id)?;
        let staged = stage_media_deck(
            &self.root,
            event_id,
            name,
            width,
            height,
            poster_bytes,
            video_path,
            duration,
        )?;
        self.register(staged)
    }

    /// A web deck: one placeholder picture (replaced by a snapshot of the page once it loads)
    /// and the address. `url` must already be cleaned (`sanitize_web_url`).
    #[allow(clippy::too_many_arguments)]
    pub fn add_web_deck(
        &mut self,
        event_id: &str,
        name: &str,
        url: &str,
        width: i64,
        height: i64,
        placeholder_png: &[u8],
        profile: Option<&str>,
    ) -> Result<Value, String> {
        let _ = self.find_event_idx(event_id)?;
        let id = Uuid::new_v4().to_string();
        let dir = self.deck_dir(&id)?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let res = (|| -> Result<Value, String> {
            let file = slide_name(0, "png");
            fs::write(dir.join(&file), placeholder_png).map_err(|e| e.to_string())?;
            let mut web = Map::new();
            web.insert("url".into(), Value::String(url.to_string()));
            if let Some(p) = profile.filter(|p| !p.is_empty() && *p != "default") {
                web.insert("profile".into(), Value::String(p.to_string()));
            }
            let deck = json!({
                "id": id,
                "name": name,
                "source": "web",
                "width": width,
                "height": height,
                "slides": [{ "file": file, "notes": "" }],
                "web": Value::Object(web),
                "eventId": event_id
            });
            self.write_deck(&deck)?;
            let ev_idx = self.find_event_idx(event_id)?;
            if let Some(Value::Array(ids)) = self.events[ev_idx].get_mut("deckIds") {
                ids.push(Value::String(id.clone()));
            }
            if let Err(e) = self.record_event_op(json!({ "op": "addDeck", "id": event_id, "deckId": id })) {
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

    /// Replaces a web deck's picture with a snapshot of its page (`updateWebSnapshot`).
    pub fn update_web_snapshot(&mut self, deck_id: &str, png: &[u8]) -> Result<(), String> {
        let deck = self.get_deck(deck_id)?;
        if deck.get("source").and_then(Value::as_str) != Some("web") {
            return Err("This deck is not a web page. Choose a web deck from the list.".into());
        }
        let file = slide_name(0, "png");
        let dir = self.deck_dir(deck_id)?;
        let tmp = dir.join(format!("{file}.{}.tmp", Uuid::new_v4()));
        if let Err(e) = fs::write(&tmp, png).and_then(|()| fs::rename(&tmp, dir.join(&file))) {
            let _ = fs::remove_file(&tmp);
            return Err(e.to_string());
        }
        // The next request makes a new thumbnail.
        let _ = fs::remove_file(dir.join("thumbs").join(thumb_file_name(&file)));
        Ok(())
    }

    /// Saves a web deck's page zoom (1 is the default and is not stored).
    pub fn set_web_zoom(&mut self, deck_id: &str, zoom: f64) -> Result<Value, String> {
        let mut deck = self.get_deck(deck_id)?;
        if deck.get("source").and_then(Value::as_str) != Some("web") {
            return Err("This deck is not a web page. Choose a web deck from the list.".into());
        }
        if !web_rs::port::is_page_zoom(json!(zoom)).unwrap_or(false) {
            return Err("Choose a page zoom from the list.".into());
        }
        let mut web = deck.get("web").cloned().unwrap_or_else(|| json!({}));
        if let Some(obj) = web.as_object_mut() {
            if zoom != 1.0 {
                obj.insert("zoom".into(), json!(zoom));
            } else {
                obj.remove("zoom");
            }
        }
        deck["web"] = web;
        self.write_deck(&deck)?;
        Ok(deck)
    }

    /// Saves a new address (and optionally a new account profile) of a web deck. `url` must
    /// already be cleaned.
    pub fn set_web_url(
        &mut self,
        deck_id: &str,
        url: &str,
        profile: Option<&str>,
    ) -> Result<Value, String> {
        let mut deck = self.get_deck(deck_id)?;
        if deck.get("source").and_then(Value::as_str) != Some("web") {
            return Err("This deck is not a web page. Choose a web deck from the list.".into());
        }
        let mut web = deck.get("web").cloned().unwrap_or_else(|| json!({}));
        if let Some(obj) = web.as_object_mut() {
            obj.insert("url".into(), Value::String(url.to_string()));
            if let Some(p) = profile {
                if p.is_empty() || p == "default" {
                    obj.remove("profile");
                } else {
                    obj.insert("profile".into(), Value::String(p.to_string()));
                }
            }
        }
        deck["web"] = web;
        self.write_deck(&deck)?;
        Ok(deck)
    }

    /// The decks of every event, each once.
    fn event_deck_ids(&self) -> Vec<String> {
        let mut deck_ids: Vec<String> = Vec::new();
        for ev in &self.events {
            if let Some(arr) = ev.get("deckIds").and_then(Value::as_array) {
                for id in arr.iter().filter_map(Value::as_str) {
                    if !deck_ids.iter().any(|x| x == id) {
                        deck_ids.push(id.to_string());
                    }
                }
            }
        }
        deck_ids
    }

    /// The stored profile of every web deck of every event.
    pub fn web_profiles(&mut self) -> Vec<Option<String>> {
        self.event_deck_ids()
            .iter()
            .filter_map(|id| self.read_deck(id).ok())
            .filter(|d| d["source"] == "web")
            .map(|d| d["web"]["profile"].as_str().map(ToString::to_string))
            .collect()
    }

    /// Moves every web deck across all events from `from_profile` to the `default` folder.
    pub fn migrate_web_profile(&mut self, from_profile: &str) -> Result<Vec<String>, String> {
        let mut moved = Vec::new();
        for id in self.event_deck_ids() {
            let Ok(mut deck) = self.read_deck(&id) else {
                continue;
            };
            if deck.get("source").and_then(Value::as_str) != Some("web") {
                continue;
            }
            if deck["web"]["profile"].as_str() != Some(from_profile) {
                continue;
            }
            if let Some(obj) = deck.get_mut("web").and_then(Value::as_object_mut) {
                obj.remove("profile");
            }
            self.write_deck(&deck)?;
            moved.push(id);
        }
        Ok(moved)
    }

    /// The PowerPoint file `base.<ext>` in the deck folder (`original`, `source` or `edit`), if any.
    fn deck_file(&self, deck_id: &str, base: &str) -> Option<PathBuf> {
        let dir = self.deck_dir(deck_id).ok()?;
        POWERPOINT_EXTS
            .iter()
            .map(|ext| dir.join(format!("{base}{ext}")))
            .find(|f| f.exists())
    }

    /// The deck's file differs from the imported one (it was edited in PowerPoint).
    pub fn is_edited(&self, deck_id: &str) -> bool {
        let Some(original) = self.deck_file(deck_id, "original") else {
            return false;
        };
        let Some(dir) = original.parent() else {
            return false;
        };
        let ext = original.extension().and_then(|e| e.to_str()).unwrap_or("");
        let source = dir.join(format!("source.{ext}"));
        !source.exists() || !same_file(&original, &source)
    }

    /// Path of the imported file (`original.*`, never changed), to import again as the deck's new
    /// version. The copy over `source.*` happens in `install_replacement` when that import
    /// succeeds, so a failed import keeps the edited version with matching slides.
    pub fn revert_deck(&self, deck_id: &str) -> Result<PathBuf, String> {
        let original = self.deck_file(deck_id, "original").ok_or_else(|| {
            "The imported file of this deck was not found. Import the deck again.".to_string()
        })?;
        if !self.is_edited(deck_id) {
            return Err("This deck has not been edited, so there is nothing to undo.".into());
        }
        Ok(original)
    }

    fn stale_marker(&self, deck_id: &str) -> Result<PathBuf, String> {
        Ok(self.deck_dir(deck_id)?.join("edit.stale"))
    }

    /// The working copy holds edits that were discarded but could not be deleted.
    fn is_edit_stale(&self, deck_id: &str) -> bool {
        self.stale_edits.contains(deck_id)
            || self.stale_marker(deck_id).is_ok_and(|m| m.exists())
    }

    fn clear_edit_stale(&mut self, deck_id: &str) {
        self.stale_edits.remove(deck_id);
        if let Ok(m) = self.stale_marker(deck_id) {
            let _ = fs::remove_file(m);
        }
    }

    /// Prepares the working copy `edit.<ext>` from `source.<ext>`. An earlier working copy that
    /// holds changes is kept (`fresh: false`), so unsaved work from a former session is not lost.
    pub fn begin_edit(&mut self, deck_id: &str) -> Result<(PathBuf, bool), String> {
        let source = self.source_file_path(deck_id)?;
        let ext = source
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| format!(".{e}"))
            .unwrap_or_default();
        let dir = self.deck_dir(deck_id)?;
        let file = dir.join(format!("edit{ext}"));
        for other in POWERPOINT_EXTS.iter().filter(|o| **o != ext) {
            let _ = fs::remove_file(dir.join(format!("edit{other}")));
        }
        let stale = self.is_edit_stale(deck_id);
        if !stale && file.exists() {
            return Ok((file, false));
        }
        // A stale copy (old edits that could not be deleted) is overwritten from the file in use.
        if fs::copy(&source, &file).is_err() {
            if stale {
                return Err(
                    "Close the PowerPoint window that has the old edit open, then try again.".into(),
                );
            }
            let _ = fs::remove_file(&file);
            return Err(
                "The working copy could not be prepared. Close the deck in PowerPoint, then try again."
                    .into(),
            );
        }
        self.clear_edit_stale(deck_id);
        Ok((file, true))
    }

    /// The working copy exists and differs from the file in use.
    pub fn edit_changed(&self, deck_id: &str) -> bool {
        let Some(edit) = self.deck_file(deck_id, "edit") else {
            return false;
        };
        if self.is_edit_stale(deck_id) {
            return false;
        }
        self.source_file_path(deck_id)
            .is_ok_and(|source| !same_file(&edit, &source))
    }

    /// Removes the working copy. A copy PowerPoint still holds open cannot be deleted: the deck is
    /// then marked stale (in memory and in `edit.stale`, which survives a restart and goes with the
    /// deck folder), so the next `begin_edit` overwrites it instead of showing discarded edits again.
    pub fn discard_edit(&mut self, deck_id: &str) {
        let Ok(dir) = self.deck_dir(deck_id) else {
            return;
        };
        let mut failed = false;
        for ext in POWERPOINT_EXTS {
            let f = dir.join(format!("edit{ext}"));
            if f.exists() && fs::remove_file(&f).is_err() {
                failed = true; // still open in PowerPoint
            }
        }
        if !failed {
            self.clear_edit_stale(deck_id);
            return;
        }
        self.stale_edits.insert(deck_id.to_string());
        if let Ok(m) = self.stale_marker(deck_id) {
            let _ = fs::write(m, "stale");
        }
    }

    /// The folder of a PowerPoint deck whose files may be replaced.
    pub fn replace_dir(&mut self, deck_id: &str) -> Result<PathBuf, String> {
        let deck = self.read_deck(deck_id)?;
        if deck.get("source").and_then(Value::as_str) != Some("pptx") {
            return Err("Only a PowerPoint deck can be replaced from a PowerPoint file.".into());
        }
        self.deck_dir(deck_id)
    }

    /// Swaps a staged version in: slides (PNGs, notes, clicks, hidden), `source.*` and
    /// `source.pdf` replace the deck's; name, fit, audio and `original.*` stay. If anything fails
    /// the old files and `deck.json` are put back, so the deck is never half replaced. Playback
    /// stays, except `vector` becomes `native` when the new version is not static. Only renames
    /// and one `deck.json` write happen here, so the caller may hold its lock around it.
    pub fn install_replacement(
        &mut self,
        deck_id: &str,
        staged: StagedReplacement,
        imported: &ImportedDeck,
    ) -> Result<Value, String> {
        let dir = self.replace_dir(deck_id)?;
        let current = self.read_deck(deck_id)?;
        let mut deck = current.clone();
        {
            let Some(obj) = deck.as_object_mut() else {
                return Err("Deck not found. Reload the deck list, or import the deck again.".into());
            };
            obj.insert("width".into(), json!(imported.width));
            obj.insert("height".into(), json!(imported.height));
            obj.insert("slides".into(), Value::Array(staged.slides.clone()));
            obj.remove("playback");
            obj.remove("importStatic");
            obj.insert("importStatic".into(), Value::Bool(imported.is_static));
            if let Some(pb) = current.get("playback").and_then(Value::as_str) {
                // Only the import default (a static deck imported as vector) follows the deck to
                // native once it has animation; a mode the operator chose stays as it is.
                let default_vector =
                    pb == "vector" && current.get("importStatic") == Some(&Value::Bool(true));
                let next = if default_vector && !imported.is_static { "native" } else { pb };
                obj.insert("playback".into(), Value::String(next.to_string()));
            }
        }
        let backup = dir.join(format!(".old-{}", Uuid::new_v4()));
        let mut keep_backup = false;
        let res = (|| -> Result<(), String> {
            let old: Vec<String> = fs::read_dir(&dir)
                .map_err(|e| e.to_string())?
                .filter_map(|e| e.ok()?.file_name().into_string().ok())
                .filter(|n| is_replaced_name(n))
                .collect();
            fs::create_dir(&backup).map_err(|e| e.to_string())?;
            let mut moved: Vec<String> = Vec::new();
            let mut placed: Vec<String> = Vec::new();
            let swap = (|| -> Result<(), String> {
                for n in &old {
                    fs::rename(dir.join(n), backup.join(n)).map_err(|e| e.to_string())?;
                    moved.push(n.clone());
                }
                for entry in fs::read_dir(&staged.stage).map_err(|e| e.to_string())? {
                    let n = entry.map_err(|e| e.to_string())?.file_name();
                    fs::rename(staged.stage.join(&n), dir.join(&n)).map_err(|e| e.to_string())?;
                    placed.push(n.to_string_lossy().into_owned());
                }
                self.write_deck(&deck)
            })();
            if let Err(err) = swap {
                for n in &placed {
                    let p = dir.join(n);
                    let _ = if p.is_dir() { fs::remove_dir_all(&p) } else { fs::remove_file(&p) };
                }
                for n in &moved {
                    if fs::rename(backup.join(n), dir.join(n)).is_err() {
                        keep_backup = true; // never delete the only copy of a file
                    }
                }
                return Err(err);
            }
            Ok(())
        })();
        if !keep_backup {
            let _ = fs::remove_dir_all(&backup);
        }
        res?;
        let thumbs = staged
            .slides
            .iter()
            .filter_map(|s| s.get("file").and_then(Value::as_str))
            .map(|f| (dir.join(f), dir.join("thumbs").join(thumb_file_name(f))))
            .collect();
        write_thumbnails_later(thumbs);
        Ok(deck)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_page_zoom_of_the_list_is_kept_after_a_restart() {
        let dir = std::env::temp_dir().join(format!("bc-lib-zoom-{}", Uuid::new_v4()));
        let mut lib = Library::new(dir.clone()).unwrap();
        let ev = lib.create_event("Gala", 1795756335169, None).unwrap();
        let deck = lib
            .add_web_deck(
                ev["id"].as_str().unwrap(),
                "Page",
                "https://example.com/",
                1920,
                1080,
                &[1],
                Some("acc-1"),
            )
            .unwrap();
        let id = deck["id"].as_str().unwrap();
        for zoom in [0.5, 0.75, 0.9, 1.1, 1.25, 1.5, 2.0] {
            lib.set_web_zoom(id, zoom).unwrap();
            let read = Library::new(dir.clone()).unwrap().get_deck(id).unwrap();
            assert_eq!(read["web"]["zoom"], json!(zoom));
            assert_eq!(read["web"]["profile"], json!("acc-1"), "zoom keeps profile");
        }
        let moved = lib.migrate_web_profile("acc-1").unwrap();
        assert_eq!(moved, vec![id.to_string()]);
        let read = Library::new(dir.clone()).unwrap().get_deck(id).unwrap();
        assert!(read["web"].get("profile").is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_key_visual_keeps_the_name_of_the_chosen_file() {
        let dir = std::env::temp_dir().join(format!("bc-lib-kv-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let chosen = dir.join("KV test.png");
        fs::write(&chosen, b"x").unwrap();
        let mut lib = Library::new(dir.clone()).unwrap();
        let ev = lib.create_event("Gala", 1795756335169, None).unwrap();
        let ev_id = ev["id"].as_str().unwrap().to_string();
        let stored = || Library::new(dir.clone()).unwrap().list_events()[0].get("kvName").cloned();

        let set = lib.set_kv(&ev_id, &chosen.to_string_lossy()).unwrap();
        assert_eq!(set["kvName"], "KV test.png");
        assert_ne!(set["kv"], "KV test.png");
        assert_eq!(stored(), Some(json!("KV test.png")));

        lib.clear_kv(&ev_id).unwrap();
        assert_eq!(stored(), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn a_deck_folder_that_cannot_be_deleted_is_reported() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = std::env::temp_dir().join(format!("bc-lib-held-{}", Uuid::new_v4()));
        let mut lib = Library::new(dir.clone()).unwrap();
        let ev = lib.create_event("Gala", 1795756335169, None).unwrap();
        let ev_id = ev["id"].as_str().unwrap().to_string();
        let deck = lib
            .add_rendered_deck(&ev_id, "Intro", "pdf", 16, 9, vec![vec![1]], None, &[], None)
            .unwrap();
        let deck_id = deck["id"].as_str().unwrap().to_string();
        // A file of the test's own: the thumbnail thread may have a slide open.
        let file = dir.join("decks").join(&deck_id).join("held");
        fs::write(&file, b"x").unwrap();
        let held = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&file)
            .unwrap();

        let folder = lib.remove_deck(&ev_id, &deck_id).unwrap();
        assert_eq!(lib.list_events()[0]["deckIds"], json!([]));
        let error = delete_deck_folder(&folder).unwrap_err();
        assert!(error.starts_with("The deck was removed, but"));

        // Released a moment later, as by a page's last picture.
        let release = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            drop(held);
        });
        delete_deck_folder(&folder).unwrap();
        assert!(!folder.exists());
        release.join().unwrap();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn unfinished_page_folders_are_removed_and_capped() {
        let temp = std::env::temp_dir().join(format!("bc-lib-staging-{}", Uuid::new_v4()));
        let ours = temp.join(format!("{STAGING_PREFIX}{}", Uuid::new_v4()));
        let others = [
            temp.join(format!("bridgecast-imp-{}", Uuid::new_v4())),
            temp.join(format!("{STAGING_PREFIX}notes")),
            temp.join(format!("{STAGING_PREFIX}{}-mine", Uuid::new_v4())),
        ];
        for dir in others.iter().chain([&ours]) {
            fs::create_dir_all(dir).unwrap();
            fs::write(dir.join("001.png"), [1]).unwrap();
        }

        remove_idle_staging(&temp, STAGING_IDLE);
        assert!(ours.is_dir(), "a folder in use stays");
        remove_idle_staging(&temp, Duration::ZERO);
        assert!(!ours.exists());
        assert!(others.iter().all(|dir| dir.is_dir()));
        let _ = fs::remove_dir_all(&temp);

        let mut staging = PageStaging::new();
        let batch = staging.add(None, &[1]).unwrap();
        let (dir, pages) = staging.batches.get_mut(&batch).unwrap();
        let dir = dir.clone();
        pages.resize(MAX_PAGES, PathBuf::new());
        assert!(staging.add(Some(batch.clone()), &[1]).is_err());
        // Its folder removed: the batch is gone too.
        fs::remove_dir_all(&dir).unwrap();
        let gone = staging.add(Some(batch), &[1]).unwrap_err();
        assert!(gone.starts_with("The page staging batch was not found."));
    }

    #[test]
    fn a_late_thumbnail_does_not_bring_back_a_deleted_deck() {
        let dir = std::env::temp_dir().join(format!("bc-lib-late-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let src = dir.join("001.png");
        image::RgbImage::new(16, 9).save(&src).unwrap();
        let deck = dir.join("deck");

        assert!(write_thumbnail(&src, &deck.join("thumbs").join("001.jpg")).is_err());

        assert!(!deck.exists());
        let _ = fs::remove_dir_all(&dir);
    }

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

    /// A PowerPoint deck of two slides whose imported file holds `v1`.
    fn pptx_deck(dir: &Path) -> (Library, String, PathBuf) {
        let mut lib = Library::new(dir.to_path_buf()).unwrap();
        let ev = lib.create_event("Gala", 1, None).unwrap();
        let ev_id = ev["id"].as_str().unwrap().to_string();
        let work = dir.join("in");
        fs::create_dir_all(&work).unwrap();
        let slide = |n: &str| DeckSlideInput {
            png_path: {
                let p = work.join(n);
                fs::write(&p, n).unwrap();
                p
            },
            notes: format!("note {n}"),
            video_path: None,
            clicks: None,
            hidden: false,
        };
        let src = work.join("deck.pptx");
        fs::write(&src, "v1").unwrap();
        let deck = lib
            .add_deck(
                &ev_id,
                "Deck",
                "pptx",
                1920,
                1080,
                &[slide("a.png"), slide("b.png")],
                Some(&src),
                None,
                Some("native"),
                Some(false),
            )
            .unwrap();
        let id = deck["id"].as_str().unwrap().to_string();
        let deck_dir = dir.join("decks").join(&id);
        (lib, id, deck_dir)
    }

    fn imported(dir: &Path, text: &str, slides: usize, is_static: bool) -> ImportedDeck {
        let out = dir.join(format!("out-{}", Uuid::new_v4()));
        fs::create_dir_all(&out).unwrap();
        let src = out.join("edit.pptx");
        fs::write(&src, text).unwrap();
        ImportedDeck {
            width: 1280,
            height: 720,
            slides: (0..slides)
                .map(|i| {
                    let png = out.join(format!("s{i}.png"));
                    fs::write(&png, format!("{text}-{i}")).unwrap();
                    DeckSlideInput {
                        png_path: png,
                        notes: format!("{text} note {i}"),
                        video_path: None,
                        clicks: (i == 0).then_some(2),
                        hidden: i == 1,
                    }
                })
                .collect(),
            pdf_path: None,
            is_static,
            source_path: src,
        }
    }

    fn tmp(prefix: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("{prefix}-{}", Uuid::new_v4()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn is_edited_is_false_until_source_differs_from_original() {
        let root = tmp("bc-lib-edited");
        let (lib, id, dir) = pptx_deck(&root);
        assert!(!lib.is_edited(&id));
        assert!(lib.revert_deck(&id).unwrap_err().contains("not been edited"));
        fs::write(dir.join("source.pptx"), "v2").unwrap();
        assert!(lib.is_edited(&id));
        assert_eq!(lib.revert_deck(&id).unwrap(), dir.join("original.pptx"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn begin_edit_copies_source_reuses_unsaved_changes_and_discard_removes_it() {
        let root = tmp("bc-lib-begin");
        let (mut lib, id, dir) = pptx_deck(&root);
        let (file, fresh) = lib.begin_edit(&id).unwrap();
        assert_eq!((file.clone(), fresh), (dir.join("edit.pptx"), true));
        assert_eq!(fs::read_to_string(&file).unwrap(), "v1");
        assert!(!lib.edit_changed(&id));
        fs::write(&file, "v1 plus").unwrap();
        assert!(lib.edit_changed(&id));
        assert_eq!(lib.begin_edit(&id).unwrap(), (file.clone(), false));
        assert_eq!(fs::read_to_string(&file).unwrap(), "v1 plus");
        lib.discard_edit(&id);
        assert!(!file.exists());
        assert!(!lib.edit_changed(&id));
        let _ = fs::remove_dir_all(&root);
    }

    /// A copy PowerPoint still holds open cannot be deleted: the next begin_edit starts again from source.
    #[cfg(windows)]
    #[test]
    fn an_edit_that_cannot_be_deleted_is_stale_and_overwritten_next_time() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = tmp("bc-lib-stale");
        let (mut lib, id, dir) = pptx_deck(&root);
        let (file, _) = lib.begin_edit(&id).unwrap();
        fs::write(&file, "old edits").unwrap();
        // share mode READ only: Windows refuses to delete the file while this handle lives
        let held = fs::OpenOptions::new().read(true).share_mode(1).open(&file).unwrap();
        lib.discard_edit(&id);
        assert!(file.exists());
        assert!(dir.join("edit.stale").exists());
        assert!(!lib.edit_changed(&id), "stale edits are never exported again");
        // the window is still open: the copy cannot be overwritten either
        assert_eq!(
            lib.begin_edit(&id).unwrap_err(),
            "Close the PowerPoint window that has the old edit open, then try again."
        );
        drop(held);
        // a restarted app finds the marker on disk
        let mut restarted = Library::new(root.clone()).unwrap();
        let (again, fresh) = restarted.begin_edit(&id).unwrap();
        assert!(fresh);
        assert_eq!(fs::read_to_string(&again).unwrap(), "v1");
        assert!(!dir.join("edit.stale").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_copy_that_fails_or_has_no_event_to_go_to_leaves_no_folder() {
        let root = tmp("bc-lib-staged");
        let mut lib = Library::new(root.clone()).unwrap();
        let folders = || fs::read_dir(root.join("decks")).map_or(0, |d| d.count());
        let video = root.join("clip.mp4");
        // the source is not there, as when a USB stick is pulled
        assert!(stage_media_deck(&root, "e", "v", 1, 1, &[1], &video, 1.0).is_err());
        assert_eq!(folders(), 0);
        fs::write(&video, b"video").unwrap();
        let gone = Uuid::new_v4().to_string();
        let staged = stage_media_deck(&root, &gone, "v", 1, 1, &[1], &video, 1.0).unwrap();
        assert_eq!(folders(), 1);
        let before = fs::read_to_string(root.join("events.json")).ok();
        assert!(lib.register(staged).is_err());
        assert_eq!(folders(), 0);
        assert_eq!(fs::read_to_string(root.join("events.json")).ok(), before);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn replace_swaps_slides_and_source_and_keeps_name_audio_and_original() {
        let root = tmp("bc-lib-replace");
        let (mut lib, id, dir) = pptx_deck(&root);
        let ev_id = lib.event_of_deck(&id).unwrap();
        lib.rename_deck(&ev_id, &id, "Renamed").unwrap();
        lib.set_deck_audio(&ev_id, &id, &json!({ "volume": 400, "muted": false })).unwrap();
        let new = imported(&root, "v2", 3, false);
        let staged = stage_replacement(&lib.replace_dir(&id).unwrap(), &new).unwrap();
        let deck = lib.install_replacement(&id, staged, &new).unwrap();
        assert_eq!(deck["name"], json!("Renamed"));
        assert_eq!(deck["audio"]["volume"], json!(400));
        assert_eq!(deck["width"], json!(1280));
        let slides = deck["slides"].as_array().unwrap();
        assert_eq!(slides.len(), 3);
        assert_eq!(slides[0]["clicks"], json!(2));
        assert_eq!(slides[1]["hidden"], json!(true));
        assert_eq!(slides[2]["notes"], json!("v2 note 2"));
        assert_eq!(fs::read_to_string(dir.join("003.png")).unwrap(), "v2-2");
        assert_eq!(fs::read_to_string(dir.join("source.pptx")).unwrap(), "v2");
        assert_eq!(fs::read_to_string(dir.join("original.pptx")).unwrap(), "v1");
        assert_eq!(deck["playback"], json!("native"));
        // no staging or backup folder is left
        let left: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok()?.file_name().into_string().ok())
            .filter(|n| n.starts_with(".new-") || n.starts_with(".old-"))
            .collect();
        assert!(left.is_empty(), "{left:?}");
        assert_eq!(lib.get_deck(&id).unwrap()["slides"].as_array().unwrap().len(), 3);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn replace_drops_slides_the_new_version_no_longer_has() {
        let root = tmp("bc-lib-fewer");
        let (mut lib, id, dir) = pptx_deck(&root);
        let new = imported(&root, "v2", 1, false);
        let staged = stage_replacement(&lib.replace_dir(&id).unwrap(), &new).unwrap();
        lib.install_replacement(&id, staged, &new).unwrap();
        assert!(dir.join("001.png").exists());
        assert!(!dir.join("002.png").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_static_deck_imported_as_vector_follows_the_new_version_to_native() {
        let root = tmp("bc-lib-vector");
        let (mut lib, id, _dir) = pptx_deck(&root);
        let ev_id = lib.event_of_deck(&id).unwrap();
        // the import default: static and vector
        let mut deck = lib.get_deck(&id).unwrap();
        deck["playback"] = json!("vector");
        deck["importStatic"] = json!(true);
        lib.write_deck(&deck).unwrap();
        let _ = ev_id;
        let new = imported(&root, "v2", 1, false);
        let staged = stage_replacement(&lib.replace_dir(&id).unwrap(), &new).unwrap();
        let deck = lib.install_replacement(&id, staged, &new).unwrap();
        assert_eq!(deck["playback"], json!("native"));
        assert_eq!(deck["importStatic"], json!(false));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_mode_the_operator_chose_stays_after_a_replacement() {
        let root = tmp("bc-lib-images");
        let (mut lib, id, _dir) = pptx_deck(&root);
        let mut deck = lib.get_deck(&id).unwrap();
        deck["playback"] = json!("images");
        lib.write_deck(&deck).unwrap();
        let new = imported(&root, "v2", 1, false);
        let staged = stage_replacement(&lib.replace_dir(&id).unwrap(), &new).unwrap();
        assert_eq!(lib.install_replacement(&id, staged, &new).unwrap()["playback"], json!("images"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_new_version_without_slides_or_a_powerpoint_file_is_refused_and_nothing_changes() {
        let root = tmp("bc-lib-refuse");
        let (mut lib, id, dir) = pptx_deck(&root);
        let dir_of = lib.replace_dir(&id).unwrap();
        let empty = imported(&root, "v2", 0, false);
        assert!(stage_replacement(&dir_of, &empty).unwrap_err().contains("no slides"));
        let mut odd = imported(&root, "v2", 1, false);
        let txt = odd.source_path.with_file_name("edit.txt");
        fs::write(&txt, "x").unwrap();
        odd.source_path = txt;
        assert!(stage_replacement(&dir_of, &odd).unwrap_err().contains("not a PowerPoint file"));
        assert_eq!(fs::read_to_string(dir.join("source.pptx")).unwrap(), "v1");
        assert_eq!(lib.get_deck(&id).unwrap()["slides"].as_array().unwrap().len(), 2);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_failing_swap_puts_the_old_files_back() {
        let root = tmp("bc-lib-rollback");
        let (mut lib, id, dir) = pptx_deck(&root);
        let new = imported(&root, "v2", 3, false);
        let staged = stage_replacement(&lib.replace_dir(&id).unwrap(), &new).unwrap();
        // a folder where deck.json belongs makes the final write fail after the files moved
        fs::remove_file(dir.join("deck.json")).unwrap();
        fs::create_dir(dir.join("deck.json")).unwrap();
        assert!(lib.install_replacement(&id, staged, &new).is_err());
        fs::remove_dir(dir.join("deck.json")).unwrap();
        assert_eq!(fs::read_to_string(dir.join("source.pptx")).unwrap(), "v1");
        assert_eq!(fs::read_to_string(dir.join("001.png")).unwrap(), "a.png");
        assert!(!dir.join("003.png").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn only_a_powerpoint_deck_can_be_replaced() {
        let root = tmp("bc-lib-notppt");
        let mut lib = Library::new(root.clone()).unwrap();
        let ev = lib.create_event("E", 1, None).unwrap();
        let deck = lib
            .add_rendered_deck(ev["id"].as_str().unwrap(), "P", "pdf", 1, 1, vec![vec![1]], None, &[], None)
            .unwrap();
        assert!(
            lib.replace_dir(deck["id"].as_str().unwrap())
                .unwrap_err()
                .contains("Only a PowerPoint deck")
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn same_file_compares_bytes_across_buffer_sizes() {
        let d = tmp("bc-same");
        let big: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
        fs::write(d.join("a"), &big).unwrap();
        fs::write(d.join("b"), &big).unwrap();
        assert!(same_file(&d.join("a"), &d.join("b")));
        let mut other = big.clone();
        *other.last_mut().unwrap() ^= 1;
        fs::write(d.join("c"), &other).unwrap();
        assert!(!same_file(&d.join("a"), &d.join("c")), "a difference in the last byte");
        fs::write(d.join("d"), &big[..big.len() - 1]).unwrap();
        assert!(!same_file(&d.join("a"), &d.join("d")), "a shorter file");
        assert!(!same_file(&d.join("a"), &d.join("missing")));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn player_report_sanitizes_roundtrips_and_skips_unchanged_writes() {
        assert_eq!(sanitize_player_report(&json!("bad")), None);
        assert_eq!(sanitize_player_report(&json!([])), Some(vec![]));
        let clean = sanitize_player_report(&json!([
            { "slide": 0, "text": "  The font Gotham is missing.  " },
            { "slide": -1, "text": "ignored" },
            { "slide": 2, "text": "   " },
            { "slide": 5, "text": "The entrance Bounce plays as a simple fade." }
        ]))
        .unwrap();
        assert_eq!(
            clean,
            vec![
                json!({ "slide": 0, "text": "The font Gotham is missing." }),
                json!({ "slide": 5, "text": "The entrance Bounce plays as a simple fade." }),
            ]
        );

        let root = tmp("bc-lib-report");
        let (mut lib, id, _dir) = pptx_deck(&root);
        assert!(lib.get_deck(&id).unwrap().get("playerReport").is_none());
        assert_eq!(lib.set_deck_player_report(&id, vec![]).unwrap(), true);
        assert_eq!(lib.set_deck_player_report(&id, vec![]).unwrap(), false);
        assert_eq!(lib.set_deck_player_report(&id, clean.clone()).unwrap(), true);
        assert_eq!(lib.set_deck_player_report(&id, clean.clone()).unwrap(), false);

        let mut reloaded = Library::new(root.clone()).unwrap();
        let deck = reloaded.get_deck(&id).unwrap();
        assert_eq!(deck["playerReport"], Value::Array(clean));
        assert_eq!(deck["name"], json!("Deck"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn parallel_thumbnails_are_byte_for_byte_identical_across_thread_counts() {
        let root = tmp("bc-lib-thumbs-eq");
        let src_dir = root.join("slides");
        fs::create_dir_all(&src_dir).unwrap();
        let mut srcs = Vec::new();
        for i in 0..12u32 {
            let p = src_dir.join(format!("{:03}.png", i + 1));
            let mut img = image::RgbImage::from_pixel(640, 360, image::Rgb([(i * 19) as u8, 120, 210]));
            for y in 0..40 {
                for x in 0..640 {
                    img.put_pixel(x, y, image::Rgb([30, (i * 21) as u8, 90]));
                }
            }
            img.save(&p).unwrap();
            srcs.push(p);
        }
        let mut ref_bytes: Vec<Vec<u8>> = Vec::new();
        for threads in [1usize, 2, 4, 8] {
            let out_dir = root.join(format!("out-{threads}"));
            let pairs: Vec<(PathBuf, PathBuf)> = srcs
                .iter()
                .enumerate()
                .map(|(i, s)| (s.clone(), out_dir.join(format!("{:03}.jpg", i + 1))))
                .collect();
            write_thumbnails_bounded(&pairs, threads);
            let got: Vec<Vec<u8>> = pairs.iter().map(|(_, d)| fs::read(d).unwrap()).collect();
            if ref_bytes.is_empty() {
                ref_bytes = got;
            } else {
                assert_eq!(got, ref_bytes, "thumbnails differed at threads={threads}");
            }
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn journal_opens_legacy_events_json_and_survives_crash_at_every_write_step() {
        // 1. Old events.json (no journal) opens identically.
        let root = tmp("bc-lib-journal-steps");
        let ev_id = Uuid::new_v4().to_string();
        let legacy = json!([{
            "id": ev_id,
            "name": "Legacy Sunday",
            "deckIds": [],
            "createdAt": 1700000000000_i64,
            "lastOpened": 1700000000000_i64,
            "outputs": { "hdmi": true, "omt": false, "ndi": false }
        }]);
        fs::write(root.join("events.json"), serde_json::to_string_pretty(&legacy).unwrap()).unwrap();
        let mut lib = Library::new(root.clone()).unwrap();
        lib.set_journal_enabled(true);
        assert_eq!(lib.list_events(), legacy.as_array().unwrap().clone());
        assert_eq!(lib.journal_pending(), 0);

        // 2. Crash after every single write step during an append (touch_event):
        let old_state = lib.list_events();
        lib.touch_event(&ev_id, 1700000005000).unwrap();
        let new_state = lib.list_events();
        assert_eq!(lib.journal_pending(), 1);
        let full_journal = fs::read(root.join(JOURNAL_FILE)).unwrap();

        // Step A: truncated at EVERY byte offset before the trailing '\n' -> opens with OLD state.
        for cut in 0..full_journal.len() {
            fs::write(root.join(JOURNAL_FILE), &full_journal[..cut]).unwrap();
            let reopened = Library::new(root.clone()).unwrap();
            assert_eq!(
                reopened.list_events(),
                old_state,
                "truncated journal at byte {cut} must recover old state, never a mix"
            );
        }
        // Step B: corrupted byte inside the committed line -> bad CRC -> opens with OLD state.
        let mut bad_crc = full_journal.clone();
        bad_crc[20] ^= 0x01;
        fs::write(root.join(JOURNAL_FILE), &bad_crc).unwrap();
        assert_eq!(Library::new(root.clone()).unwrap().list_events(), old_state);

        // Step C: complete line on disk -> opens with NEW state.
        fs::write(root.join(JOURNAL_FILE), &full_journal).unwrap();
        assert_eq!(Library::new(root.clone()).unwrap().list_events(), new_state);

        // 3. Crash after every single write step during compaction (including S_new == S_old revert!):
        let deck = lib
            .add_rendered_deck(&ev_id, "Intro", "image", 16, 9, vec![vec![1]], None, &[], None)
            .unwrap();
        let deck_id = deck["id"].as_str().unwrap().to_string();
        let with_deck = lib.list_events();
        let journal_with_deck = fs::read(root.join(JOURNAL_FILE)).unwrap();
        let events_before_compact = fs::read(root.join("events.json")).unwrap();

        // Step D: tmp file written before rename -> events.json still old, journal has deck -> NEW state.
        let tmp_file = root.join("events.json.crash.tmp");
        fs::write(&tmp_file, serde_json::to_string_pretty(&with_deck).unwrap()).unwrap();
        assert_eq!(Library::new(root.clone()).unwrap().list_events(), with_deck);
        let _ = fs::remove_file(&tmp_file);

        // Step E: events.json ALREADY renamed over old file, crash BEFORE journal is deleted!
        // Must open with NEW state and must NOT double-apply addDeck or corrupt!
        fs::write(root.join("events.json"), serde_json::to_string_pretty(&with_deck).unwrap()).unwrap();
        fs::write(root.join(JOURNAL_FILE), &journal_with_deck).unwrap();
        let after_rename_crash = Library::new(root.clone()).unwrap();
        assert_eq!(after_rename_crash.list_events(), with_deck);
        assert_eq!(after_rename_crash.list_events()[0]["deckIds"], json!([deck_id]));

        // Step F: full-revert compaction edge case (events.json reverts to identical bytes as base,
        // crash right after rename before removing journal): because the reverting op was appended
        // to the journal before rename, replay still lands on exact NEW state!
        fs::write(root.join("events.json"), &events_before_compact).unwrap();
        fs::write(root.join(JOURNAL_FILE), &journal_with_deck).unwrap();
        let mut revert_lib = Library::new(root.clone()).unwrap();
        revert_lib.set_journal_enabled(true);
        let _ = revert_lib.remove_deck(&ev_id, &deck_id).unwrap();
        revert_lib.touch_event(&ev_id, 1700000000000).unwrap();
        let reverted_state = revert_lib.list_events();
        assert_eq!(reverted_state, old_state);
        let journal_with_revert = fs::read(root.join(JOURNAL_FILE)).unwrap();
        // Simulate rename completed (now byte-identical to original events.json) + crash before unlink:
        fs::write(root.join("events.json"), &events_before_compact).unwrap();
        fs::write(root.join(JOURNAL_FILE), &journal_with_revert).unwrap();
        assert_eq!(Library::new(root.clone()).unwrap().list_events(), reverted_state);

        // Step G: journal removed after compaction -> opens with NEW state.
        let _ = fs::remove_file(root.join(JOURNAL_FILE));
        assert_eq!(Library::new(root.clone()).unwrap().list_events(), reverted_state);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn journal_compatibility_with_electron_and_older_rust() {
        let root = tmp("bc-lib-journal-compat");
        let mut lib = Library::new(root.clone()).unwrap();
        lib.set_journal_enabled(true);
        let ev = lib.create_event("Sunday", 1_700_000_000_000, None).unwrap();
        let ev_id = ev["id"].as_str().unwrap().to_string();

        // Add a deck: persisted in journal, NOT yet compacted into events.json (< 32 changes).
        let deck = lib
            .add_rendered_deck(&ev_id, "Worship", "image", 16, 9, vec![vec![1]], None, &[], None)
            .unwrap();
        let deck_id = deck["id"].as_str().unwrap().to_string();
        assert_eq!(lib.journal_pending(), 1);

        // Electron and older Rust only read `events.json` (`load_events_legacy`):
        // they CAN open the folder without error, BUT silently miss uncompacted changes!
        let legacy_view = Library::load_events_legacy(&root).unwrap();
        assert_eq!(
            legacy_view[0]["deckIds"],
            json!([]),
            "Electron / older Rust opens without error but silently loses uncompacted deck"
        );

        // If Electron/older Rust then saves a change to events.json, reopening new Rust sees
        // baseHash mismatch and keeps Electron's write instead of corrupting it (losing journal).
        let mut electron_events = legacy_view;
        electron_events[0]["name"] = json!("Edited in Electron");
        write_json_atomic(&root.join("events.json"), &Value::Array(electron_events)).unwrap();
        let reopened = Library::new(root.clone()).unwrap();
        assert_eq!(reopened.list_events()[0]["name"], json!("Edited in Electron"));
        assert_eq!(reopened.list_events()[0]["deckIds"], json!([]));

        // After compaction, Electron / older Rust sees the exact state.
        let mut lib2 = Library::new(root.clone()).unwrap();
        lib2.set_journal_enabled(true);
        lib2.restore_deck(&deck_id, &ev_id).unwrap();
        lib2.compact_events().unwrap();
        let legacy_after = Library::load_events_legacy(&root).unwrap();
        assert_eq!(legacy_after[0]["deckIds"], json!([deck_id]));
        let _ = fs::remove_dir_all(&root);
    }
}
