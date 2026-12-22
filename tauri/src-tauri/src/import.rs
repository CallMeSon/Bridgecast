//! Deck import queue (`decks:import`) for folder decks (`page-NN.png` / `page-NN.mp4`),
//! PowerPoint files (via `scripts/export-pptx.ps1` or the `--features e2e` fake PPTX hook),
//! and media deck validation (`decks:addMedia`).

use crate::library::{DeckSlideInput, ImportedDeck};
use crate::state::AppState;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

const PNG_SIG: [u8; 8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

#[derive(Clone, Debug)]
pub struct ImportJob {
    pub id: String,
    pub event_id: String,
    pub name: String,
    pub path: PathBuf,
}

#[cfg(feature = "e2e")]
#[derive(Clone, Debug)]
pub struct FakePptxImport {
    pub png: PathBuf,
    pub msg: String,
}

#[derive(Debug)]
pub struct FolderDeck {
    pub name: String,
    pub width: i64,
    pub height: i64,
    pub slides: Vec<DeckSlideInput>,
}

pub fn png_size(file: &Path) -> Result<(i64, i64), String> {
    let fname = file
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("page.png");
    let fail = || {
        format!(
            "{fname} is not a readable PNG image. Export the page again, then import the folder again."
        )
    };
    let mut f = fs::File::open(file).map_err(|_| fail())?;
    let mut head = [0u8; 24];
    f.read_exact(&mut head).map_err(|_| fail())?;
    if head[0..8] != PNG_SIG {
        return Err(fail());
    }
    let w = u32::from_be_bytes([head[16], head[17], head[18], head[19]]) as i64;
    let h = u32::from_be_bytes([head[20], head[21], head[22], head[23]]) as i64;
    if w == 0 || h == 0 {
        return Err(fail());
    }
    Ok((w, h))
}

fn parse_page_filename(name: &str) -> Option<(u64, String, bool)> {
    let lower = name.to_ascii_lowercase();
    let rest = lower.strip_prefix("page-")?;
    let (digits, is_png) = if let Some(d) = rest.strip_suffix(".png") {
        (d, true)
    } else if let Some(d) = rest.strip_suffix(".mp4") {
        (d, false)
    } else {
        return None;
    };
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let num: u64 = digits.parse().ok()?;
    let orig_digits = &name[5..5 + digits.len()];
    Some((num, orig_digits.to_string(), is_png))
}

/// Reads a folder of `page-NN.png` (required) and `page-NN.mp4` (optional), matching `src/main/import/folder.ts`.
pub fn read_folder_deck(dir: &Path) -> Result<FolderDeck, String> {
    struct Page {
        png: Option<PathBuf>,
        mp4: Option<PathBuf>,
        label: String,
    }
    let mut pages: BTreeMap<u64, Page> = BTreeMap::new();
    let entries = fs::read_dir(dir).map_err(|e| format!("Could not read folder: {e}"))?;
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if let Some((num, label, is_png)) = parse_page_filename(&name) {
            let slot = pages.entry(num).or_insert_with(|| Page {
                png: None,
                mp4: None,
                label,
            });
            if is_png {
                slot.png = Some(p);
            } else {
                slot.mp4 = Some(p);
            }
        }
    }
    if !pages.values().any(|p| p.png.is_some()) {
        return Err("This folder has no page-NN.png files. Choose a folder exported from Canva (page-01.png, page-01.mp4, ...).".into());
    }
    let mut slides = Vec::with_capacity(pages.len());
    for page in pages.into_values() {
        let Some(png) = page.png else {
            return Err(format!(
                "Page {} has a video but no page-{}.png. Export that page again, then import the folder again.",
                page.label, page.label
            ));
        };
        slides.push(DeckSlideInput {
            png_path: png,
            notes: String::new(),
            video_path: page.mp4,
            clicks: None,
            hidden: false,
        });
    }
    let mut first_size = (1920, 1080);
    for (i, s) in slides.iter().enumerate() {
        let sz = png_size(&s.png_path)?;
        if i == 0 {
            first_size = sz;
        }
    }
    let deck_name = dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Folder")
        .to_string();
    Ok(FolderDeck {
        name: deck_name,
        width: first_size.0,
        height: first_size.1,
        slides,
    })
}

pub fn is_pptx_path(p: &Path) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("pptx") || e.eq_ignore_ascii_case("ppt"))
}

pub fn is_media_path(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).is_some_and(|e| {
        matches!(
            e.to_ascii_lowercase().as_str(),
            "mp4" | "m4v" | "mov" | "webm" | "mkv" | "ogv"
        )
    })
}

fn find_export_pptx_script() -> Option<PathBuf> {
    let script = "scripts/export-pptx.ps1";
    crate::ppt::bundled_file(script, script)
}

/// The operator copy for a failed `scripts/export-pptx.ps1` (its stderr is `CODE: detail`).
fn friendly_pptx_error(stderr: &str) -> String {
    let code = ["NOTFOUND", "NOAPP", "OPEN", "EXPORT", "INUSE", "PASSWORD"]
        .into_iter()
        .find(|c| stderr.lines().any(|l| l.starts_with(&format!("{c}:"))));
    let lower = stderr.to_lowercase();
    match code {
        Some("NOTFOUND") => "File not found. Check the file location, then choose it again.".into(),
        Some("NOAPP") => "PowerPoint was not found on this computer. Install Microsoft PowerPoint, or export the file to PDF and import the PDF.".into(),
        Some("PASSWORD") => "This presentation has a password. Remove it in PowerPoint, then import again.".into(),
        Some("OPEN") if ["password", "kata sandi", "protected", "dilindungi"].iter().any(|w| lower.contains(w)) => "This file is password protected. Remove the password in PowerPoint, save, then import again.".into(),
        Some("OPEN") => "Could not open the file. Close it in PowerPoint, then try again. If the file is damaged, open and save it again in PowerPoint.".into(),
        Some("INUSE") => "This file is open in PowerPoint. Save and close it there, then import again.".into(),
        Some("EXPORT") => "PowerPoint could not export the slides. Make sure the file is not damaged and there is enough disk space, then try again.".into(),
        _ => "PowerPoint import failed. Close the file in PowerPoint, then try again.".into(),
    }
}

/// Exported slide files in slide order: the number at the end of the name decides.
fn order_exported_files(mut names: Vec<String>) -> Vec<String> {
    let num = |n: &str| -> u64 {
        let digits: String = n
            .trim_end_matches(|c: char| !c.is_ascii_digit())
            .chars()
            .rev()
            .take_while(char::is_ascii_digit)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        digits.parse().unwrap_or(0)
    };
    names.retain(|n| n.to_lowercase().ends_with(".png"));
    names.sort_by(|a, b| num(a).cmp(&num(b)).then_with(|| a.cmp(b)));
    names
}

type PptxExport = (String, i64, i64, Vec<DeckSlideInput>, Option<PathBuf>, bool, Option<String>);

/// As in `src/main/import/pptx.ts`: a dialog left open in PowerPoint must not stall the queue.
const EXPORT_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const EXPORT_TOO_LONG: &str =
    "The import took too long (over 5 minutes). Close any dialog open in PowerPoint, then try again.";

/// `Command::output` with a limit: a process that runs past it is killed (`Ok(None)`).
fn output_within(cmd: &mut Command, limit: Duration) -> std::io::Result<Option<Output>> {
    fn drain(pipe: Option<impl Read + Send + 'static>) -> thread::JoinHandle<Vec<u8>> {
        thread::spawn(move || {
            let mut bytes = Vec::new();
            if let Some(mut pipe) = pipe {
                let _ = pipe.read_to_end(&mut bytes);
            }
            bytes
        })
    }
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    // Read while it runs: a full pipe would stop the script.
    let (stdout, stderr) = (drain(child.stdout.take()), drain(child.stderr.take()));
    let deadline = Instant::now() + limit;
    loop {
        if let Some(status) = child.try_wait()? {
            return Ok(Some(Output {
                status,
                stdout: stdout.join().unwrap_or_default(),
                stderr: stderr.join().unwrap_or_default(),
            }));
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Ok(None);
        }
        thread::sleep(Duration::from_millis(100));
    }
}

/// PowerPoint import (Windows): `scripts/export-pptx.ps1` through PowerPoint COM, the same call and
/// the same one-line JSON manifest as `src/main/import/pptx.ts`.
fn export_pptx_windows(file: &Path, out_dir: &Path) -> Result<PptxExport, String> {
    let script = find_export_pptx_script().ok_or_else(|| {
        "PowerPoint export script (scripts/export-pptx.ps1) not found.".to_string()
    })?;
    fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
    let mut cmd = Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        &script.to_string_lossy(),
        "-Path",
        &file.to_string_lossy(),
        "-OutDir",
        &out_dir.to_string_lossy(),
        "-Width",
        "1920",
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let output = output_within(&mut cmd, EXPORT_TIMEOUT)
        .map_err(|_| "PowerShell was not found. PowerPoint import is supported on Windows only.".to_string())?
        .ok_or_else(|| EXPORT_TOO_LONG.to_string())?;
    if !output.status.success() {
        return Err(friendly_pptx_error(&String::from_utf8_lossy(&output.stderr)));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let line = stdout
        .trim_start_matches('\u{feff}')
        .lines()
        .map(str::trim)
        .rfind(|l| !l.is_empty())
        .unwrap_or("");
    let meta: Value = serde_json::from_str(line)
        .map_err(|_| "The PowerPoint import result could not be read. Try again.".to_string())?;
    let work = out_dir.join("_export");
    let names: Vec<String> = fs::read_dir(&work)
        .map_err(|_| NO_SLIDES.to_string())?
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .collect();
    let names = order_exported_files(names);
    if names.is_empty() {
        return Err(NO_SLIDES.into());
    }
    let list = |key: &str| meta.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
    let (notes, clicks, hidden) = (list("notes"), list("clicks"), list("hidden"));
    let mut slides = Vec::with_capacity(names.len());
    for (i, n) in names.iter().enumerate() {
        let png = out_dir.join(format!("{:03}.png", i + 1));
        fs::rename(work.join(n), &png).map_err(|e| e.to_string())?;
        slides.push(DeckSlideInput {
            png_path: png,
            notes: notes.get(i).and_then(Value::as_str).unwrap_or("").to_string(),
            video_path: None,
            clicks: clicks.get(i).and_then(Value::as_i64).filter(|&n| n > 0),
            hidden: hidden.get(i).and_then(Value::as_bool).unwrap_or(false),
        });
    }
    let _ = fs::remove_dir_all(&work);
    let width = meta.get("width").and_then(Value::as_i64).unwrap_or(1920);
    let height = meta.get("height").and_then(Value::as_i64).unwrap_or(1080);
    let is_static = meta.get("isStatic").and_then(Value::as_bool).unwrap_or(false);
    let pdf = meta
        .get("pdf")
        .and_then(Value::as_str)
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .filter(|p| p.is_file());
    let name = file
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or("Presentation")
        .to_string();
    Ok((name, width, height, slides, pdf, is_static, None))
}

/// PowerPoint runs one export at a time (imports and edits share this).
static POWERPOINT: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn export_pptx_one_at_a_time(file: &Path, out_dir: &Path) -> Result<PptxExport, String> {
    let _turn = POWERPOINT.lock().unwrap_or_else(|e| e.into_inner());
    export_pptx_windows(file, out_dir)
}

/// Exports a saved working copy (or the imported file, for Revert) again.
pub fn export_for_edit(file: &Path, out_dir: &Path) -> Result<ImportedDeck, String> {
    let (_name, width, height, slides, pdf_path, is_static, _) = export_pptx_one_at_a_time(file, out_dir)?;
    Ok(ImportedDeck {
        width,
        height,
        slides,
        pdf_path,
        is_static,
        source_path: file.to_path_buf(),
    })
}

const NO_SLIDES: &str = "No slides were exported. Make sure the file contains slides, then try again.";

const VIDEO_CANNOT_PLAY: &str =
    "This video cannot be played by Bridgecast. Export it as H.264 MP4 or WebM, then add it again.";
const VIDEO_EMPTY: &str = "This video file is empty. Choose another file.";
const VIDEO_UNREADABLE: &str =
    "Could not read this video file. Check that it still exists, then add it again.";

fn probe_and_grab_video(file: &Path, out_dir: &Path) -> Result<(Vec<u8>, i64, i64, f64), String> {
    let meta = fs::metadata(file).map_err(|_| VIDEO_UNREADABLE.to_string())?;
    if !meta.is_file() {
        return Err(VIDEO_UNREADABLE.into());
    }
    if meta.len() == 0 {
        return Err(VIDEO_EMPTY.into());
    }
    fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
    let poster_path = out_dir.join("poster.png");
    let ff = Command::new("ffmpeg")
        .args([
            "-y",
            "-v",
            "error",
            "-i",
            &file.to_string_lossy(),
            "-frames:v",
            "1",
            "-f",
            "image2",
            &poster_path.to_string_lossy(),
        ])
        .output()
        .map_err(|_| VIDEO_CANNOT_PLAY.to_string())?;
    if !ff.status.success() || !poster_path.is_file() {
        return Err(VIDEO_CANNOT_PLAY.into());
    }
    let (width, height) = png_size(&poster_path).map_err(|_| VIDEO_CANNOT_PLAY.to_string())?;
    let png = fs::read(&poster_path).map_err(|_| VIDEO_CANNOT_PLAY.to_string())?;

    let duration = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            &file.to_string_lossy(),
        ])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<f64>().ok())
        .filter(|d| d.is_finite() && *d > 0.0)
        .unwrap_or(0.0);

    Ok((png, width, height, duration))
}

pub fn spawn_import_worker(app: AppHandle, state: Arc<Mutex<AppState>>) -> Sender<ImportJob> {
    let (tx, rx) = mpsc::channel::<ImportJob>();
    thread::spawn(move || {
        for job in rx {
            let emit_progress = |percent: u32, status: &str, deck_id: Option<&str>, message: Option<&str>| {
                let mut payload = json!({
                    "id": job.id,
                    "name": job.name,
                    "percent": percent,
                    "status": status
                });
                if let Some(o) = payload.as_object_mut() {
                    if let Some(did) = deck_id {
                        o.insert("deckId".into(), Value::String(did.to_string()));
                    }
                    if let Some(msg) = message {
                        o.insert("message".into(), Value::String(msg.to_string()));
                    }
                }
                let _ = app.emit("import:progress", &payload);
            };

            emit_progress(10, "busy", None, None);
            let result: Result<(String, Option<String>), String> = (|| {
                if job.path.is_dir() {
                    let folder = read_folder_deck(&job.path)?;
                    emit_progress(90, "busy", None, None);
                    let (deck_id, out) = {
                        let mut guard = state.lock().map_err(|_| "state lock poisoned".to_string())?;
                        let deck = guard.lib.add_deck(
                            &job.event_id,
                            &folder.name,
                            "folder",
                            folder.width,
                            folder.height,
                            &folder.slides,
                            None,
                            None,
                            None,
                            None,
                        )?;
                        let deck_id = deck["id"].as_str().unwrap_or("").to_string();
                        let (prog, changed, new_owner) = guard.refresh();
                        let out = crate::emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
                        (deck_id, out)
                    };
                    crate::finish_reconcile(&app, out);
                    return Ok((deck_id, None));
                }
                if is_media_path(&job.path) {
                    let out_dir =
                        std::env::temp_dir().join(format!("bridgecast-vid-{}", Uuid::new_v4()));
                    let res = (|| -> Result<(String, Option<String>), String> {
                        let (poster, width, height, duration) =
                            probe_and_grab_video(&job.path, &out_dir)?;
                        emit_progress(90, "busy", None, None);
                        let deck_name = job
                            .path
                            .file_stem()
                            .and_then(|n| n.to_str())
                            .unwrap_or("Video")
                            .to_string();
                        let (deck_id, out) = {
                            let mut guard =
                                state.lock().map_err(|_| "state lock poisoned".to_string())?;
                            let deck = if duration > 0.0 {
                                guard.lib.add_media_deck(
                                    &job.event_id,
                                    &deck_name,
                                    width,
                                    height,
                                    &poster,
                                    &job.path,
                                    duration,
                                )?
                            } else {
                                let poster_path = out_dir.join("poster.png");
                                let slides = vec![DeckSlideInput {
                                    png_path: poster_path,
                                    notes: String::new(),
                                    video_path: Some(job.path.clone()),
                                    clicks: None,
                                    hidden: false,
                                }];
                                guard.lib.add_deck(
                                    &job.event_id,
                                    &deck_name,
                                    "folder",
                                    width,
                                    height,
                                    &slides,
                                    None,
                                    None,
                                    None,
                                    None,
                                )?
                            };
                            let deck_id = deck["id"].as_str().unwrap_or("").to_string();
                            let (prog, changed, new_owner) = guard.refresh();
                            let out =
                                crate::emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
                            (deck_id, out)
                        };
                        crate::finish_reconcile(&app, out);
                        Ok((deck_id, None))
                    })();
                    let _ = fs::remove_dir_all(&out_dir);
                    return res;
                }
                if !is_pptx_path(&job.path) {
                    return Err("This file type is not supported. Choose a PPTX, PPT, PDF, image (PNG, JPG, WebP, GIF, BMP, AVIF), MP4, M4V, WebM, MOV, or MKV file.".into());
                }

                #[cfg(feature = "e2e")]
                let fake_cfg = state
                    .lock()
                    .ok()
                    .and_then(|s| s.fake_pptx_import.clone());

                let out_dir = std::env::temp_dir().join(format!("bridgecast-imp-{}", Uuid::new_v4()));
                let res = (|| -> Result<(String, Option<String>), String> {
                    #[cfg(feature = "e2e")]
                    if let Some(fake) = fake_cfg {
                        fs::create_dir_all(&out_dir).map_err(|e| e.to_string())?;
                        let slide_png = out_dir.join("001.png");
                        fs::copy(&fake.png, &slide_png).map_err(|e| e.to_string())?;
                        emit_progress(90, "busy", None, None);
                        let deck_name = job
                            .path
                            .file_stem()
                            .and_then(|n| n.to_str())
                            .unwrap_or("Deck")
                            .to_string();
                        let slides = vec![DeckSlideInput {
                            png_path: slide_png,
                            notes: String::new(),
                            video_path: None,
                            clicks: None,
                            hidden: false,
                        }];
                        let (deck_id, out) = {
                            let mut guard = state.lock().map_err(|_| "state lock poisoned".to_string())?;
                            let deck = guard.lib.add_deck(
                                &job.event_id,
                                &deck_name,
                                "pptx",
                                640,
                                360,
                                &slides,
                                Some(&job.path),
                                None,
                                Some("images"),
                                Some(true),
                            )?;
                            let deck_id = deck["id"].as_str().unwrap_or("").to_string();
                            let (prog, changed, new_owner) = guard.refresh();
                            let out = crate::emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
                            (deck_id, out)
                        };
                        crate::finish_reconcile(&app, out);
                        return Ok((deck_id, Some(fake.msg)));
                    }

                    let (name, width, height, slides, pdf_path, is_static, warning) =
                        export_pptx_one_at_a_time(&job.path, &out_dir)?;
                    emit_progress(90, "busy", None, None);
                    let playback = if is_static && pdf_path.is_some() {
                        "vector"
                    } else {
                        "native"
                    };
                    let (deck_id, out) = {
                        let mut guard = state.lock().map_err(|_| "state lock poisoned".to_string())?;
                        let deck = guard.lib.add_deck(
                            &job.event_id,
                            &name,
                            "pptx",
                            width,
                            height,
                            &slides,
                            Some(&job.path),
                            pdf_path.as_deref(),
                            Some(playback),
                            Some(is_static),
                        )?;
                        let deck_id = deck["id"].as_str().unwrap_or("").to_string();
                        let (prog, changed, new_owner) = guard.refresh();
                        let out = crate::emit_state_and_outputs(&app, &mut guard, &prog, changed, new_owner);
                        (deck_id, out)
                    };
                    crate::finish_reconcile(&app, out);
                    Ok((deck_id, warning))
                })();
                let _ = fs::remove_dir_all(&out_dir);
                res
            })();

            match result {
                Ok((deck_id, warning)) => {
                    emit_progress(100, "done", Some(&deck_id), warning.as_deref());
                }
                Err(msg) => {
                    emit_progress(100, "error", None, Some(&msg));
                }
            }
        }
    });
    tx
}

#[cfg(test)]
mod tests {
    #[cfg(windows)]
    #[test]
    fn a_process_past_its_limit_is_killed_and_a_quick_one_keeps_its_output() {
        let limit = Duration::from_millis(500);
        let slow = output_within(Command::new("ping").args(["-n", "30", "127.0.0.1"]), limit);
        assert!(slow.expect("ping starts").is_none());
        let quick = output_within(
            Command::new("cmd").args(["/C", "echo done"]),
            Duration::from_secs(20),
        );
        let quick = quick.expect("cmd starts").expect("in time");
        assert!(quick.status.success());
        assert_eq!(String::from_utf8_lossy(&quick.stdout).trim(), "done");
    }

    use super::*;

    #[test]
    fn exported_slides_are_ordered_by_their_number() {
        let names = ["Slide10.PNG", "Slide2.png", "notes.txt", "Slide1.png"]
            .map(String::from)
            .to_vec();
        assert_eq!(
            order_exported_files(names),
            vec!["Slide1.png", "Slide2.png", "Slide10.PNG"]
        );
    }

    #[test]
    fn a_failed_export_gets_the_operator_copy_of_its_code() {
        assert!(friendly_pptx_error("NOAPP: no COM").starts_with("PowerPoint was not found"));
        assert!(friendly_pptx_error("OPEN: file is Protected").contains("password protected"));
        assert!(friendly_pptx_error("INUSE: x").contains("open in PowerPoint"));
        assert!(friendly_pptx_error("something else").starts_with("PowerPoint import failed"));
    }

    #[test]
    fn folder_deck_rejects_empty_and_missing_png() {
        let dir = std::env::temp_dir().join(format!("bc-folder-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        assert!(read_folder_deck(&dir).unwrap_err().contains("page-NN.png"));
        fs::write(dir.join("page-02.mp4"), b"vid").unwrap();
        assert!(read_folder_deck(&dir).unwrap_err().contains("page-NN.png"));
        let _ = fs::remove_dir_all(&dir);
    }
}
