//! Deck import queue (`decks:import`) for folder decks (`page-NN.png` / `page-NN.mp4`),
//! PowerPoint files (via `scripts/export-pptx.ps1` or the `--features e2e` fake PPTX hook),
//! and media deck validation (`decks:addMedia`).

use crate::library::{DeckSlideInput, ImportedDeck, StagedDeck, stage_deck};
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

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PptxExporter {
    PowerPoint,
    Player,
}

impl PptxExporter {
    fn from_engine_name(name: &str) -> Self {
        if name == "player" {
            Self::Player
        } else {
            Self::PowerPoint
        }
    }
}

fn find_export_pptx_script() -> Option<PathBuf> {
    let script = "scripts/export-pptx.ps1";
    crate::ppt::bundled_file(script, script)
}

fn find_player_host() -> Option<PathBuf> {
    crate::ppt::bundled_file(
        "ppt-player/ppt-player-host.exe",
        "native/ppt-player/target/release/ppt-player-host.exe",
    )
}

fn build_export_command(
    exporter: PptxExporter,
    tool: &Path,
    file: &Path,
    out_dir: &Path,
) -> Command {
    let mut cmd = match exporter {
        PptxExporter::PowerPoint => {
            let mut c = Command::new("powershell.exe");
            c.args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                &tool.to_string_lossy(),
                "-Path",
                &file.to_string_lossy(),
                "-OutDir",
                &out_dir.to_string_lossy(),
                "-Width",
                "1920",
            ]);
            c
        }
        PptxExporter::Player => {
            let mut c = Command::new(tool);
            c.args([
                "export",
                &file.to_string_lossy(),
                &out_dir.to_string_lossy(),
                "1920",
            ]);
            c
        }
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

/// The operator copy for a failed export (`scripts/export-pptx.ps1` or `ppt-player-host export`,
/// whose stderr is `CODE: detail`).
fn friendly_pptx_error(stderr: &str, exporter: PptxExporter) -> String {
    let code = lasting_code(stderr);
    let detail: String = stderr.trim().lines().next().unwrap_or("").chars().take(200).collect();
    let detail = if detail.is_empty() { detail } else { format!(" ({detail})") };
    let lower = stderr.to_lowercase();
    let is_player = exporter == PptxExporter::Player;
    match code {
        Some("NOTFOUND") => "File not found. Check the file location, then choose it again.".into(),
        Some("NOAPP") => "PowerPoint was not found on this computer. Install Microsoft PowerPoint, or export the file to PDF and import the PDF. Or choose the Bridgecast player in Settings.".into(),
        Some("OLDFORMAT") => "This is an old PowerPoint file (.ppt). Save it as .pptx in PowerPoint, then import it again.".into(),
        Some("PASSWORD") if is_player => "This presentation has a password. Remove the password, then import again.".into(),
        Some("PASSWORD") => "This presentation has a password. Remove it in PowerPoint, then import again.".into(),
        Some("OPEN") if ["password", "kata sandi", "protected", "dilindungi"].iter().any(|w| lower.contains(w)) => {
            if is_player {
                "This file is password protected. Remove the password, save, then import again.".into()
            } else {
                "This file is password protected. Remove the password in PowerPoint, save, then import again.".into()
            }
        }
        Some("OPEN") if is_player => "Could not open the file. Close the file in other programs, then try again. Make sure the file is not damaged.".into(),
        Some("OPEN") => "Could not open the file. Close it in PowerPoint, then try again. If the file is damaged, open and save it again in PowerPoint.".into(),
        Some("INUSE") if is_player => "This file is open in another program. Close the file in other programs, then import again.".into(),
        Some("INUSE") => "This file is open in PowerPoint. Save and close it there, then import again.".into(),
        Some("EXPORT") if is_player => "Could not export the slides. Make sure the file is not damaged and there is enough disk space, then try again.".into(),
        Some("EXPORT") => "PowerPoint could not export the slides. Make sure the file is not damaged and there is enough disk space, then try again.".into(),
        _ if is_player => format!("Import failed. Close the file in other programs, then try again.{detail}"),
        _ => format!("PowerPoint import failed. Close the file in PowerPoint, then try again.{detail}"),
    }
}

/// The code of a failure that stays the same when the import runs again.
fn lasting_code(stderr: &str) -> Option<&'static str> {
    ["NOTFOUND", "NOAPP", "OLDFORMAT", "OPEN", "EXPORT", "INUSE", "PASSWORD"]
        .into_iter()
        .find(|c| stderr.lines().any(|l| l.starts_with(&format!("{c}:"))))
}

fn report_warning(report: &[Value]) -> Option<String> {
    match report.len() {
        0 => None,
        1 => Some("1 thing looks different from PowerPoint. See Deck settings.".into()),
        n => Some(format!(
            "{n} things look different from PowerPoint. See Deck settings."
        )),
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

struct PptxExport {
    name: String,
    width: i64,
    height: i64,
    slides: Vec<DeckSlideInput>,
    pdf_path: Option<PathBuf>,
    is_static: bool,
    player_report: Option<Vec<Value>>,
    warning: Option<String>,
}

/// As in `src/main/import/pptx.ts`: a dialog left open in PowerPoint must not stall the queue.
const EXPORT_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const EXPORT_TOO_LONG: &str =
    "The import took too long (over 5 minutes). Close any dialog open in PowerPoint, then try again.";
const PLAYER_EXPORT_TOO_LONG: &str =
    "The import took too long (over 5 minutes). Try importing the file again.";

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

/// PowerPoint needs some seconds to close after the last import.
const EXPORT_RETRY_WAIT: Duration = Duration::from_secs(5);

/// Runs the export; once more after `wait` when PowerPoint was closing or busy.
fn run_export(
    cmd: &mut Command,
    exporter: PptxExporter,
    wait: Duration,
) -> Result<Output, String> {
    let (spawn_err, timeout_err) = match exporter {
        PptxExporter::PowerPoint => (
            "PowerShell was not found. PowerPoint import is supported on Windows only.",
            EXPORT_TOO_LONG,
        ),
        PptxExporter::Player => (
            "The slide player could not start. Reinstall Bridgecast.",
            PLAYER_EXPORT_TOO_LONG,
        ),
    };
    let mut again = exporter == PptxExporter::PowerPoint;
    loop {
        let output = output_within(cmd, EXPORT_TIMEOUT)
            .map_err(|_| spawn_err.to_string())?
            .ok_or_else(|| timeout_err.to_string())?;
        if output.status.success() {
            return Ok(output);
        }
        let stderr = String::from_utf8_lossy(&output.stderr);
        eprintln!("[import] export failed: {}", stderr.trim());
        if !again || lasting_code(&stderr).is_some() {
            return Err(friendly_pptx_error(&stderr, exporter));
        }
        again = false;
        thread::sleep(wait);
    }
}

/// PowerPoint import (Windows): either `scripts/export-pptx.ps1` (PowerPoint COM) or
/// `ppt-player-host export` (Bridgecast player). Both write `_export/*.png` and print one JSON
/// line, so everything after running the program stays one path.
fn export_pptx_windows(
    file: &Path,
    out_dir: &Path,
    exporter: PptxExporter,
) -> Result<PptxExport, String> {
    let tool = match exporter {
        PptxExporter::PowerPoint => find_export_pptx_script().ok_or_else(|| {
            "PowerPoint export script (scripts/export-pptx.ps1) not found.".to_string()
        })?,
        PptxExporter::Player => find_player_host()
            .ok_or_else(|| "The slide player was not found. Reinstall Bridgecast.".to_string())?,
    };
    fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
    let mut cmd = build_export_command(exporter, &tool, file, out_dir);
    let output = run_export(&mut cmd, exporter, EXPORT_RETRY_WAIT)?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let line = stdout
        .trim_start_matches('\u{feff}')
        .lines()
        .map(str::trim)
        .rfind(|l| !l.is_empty())
        .unwrap_or("");
    let bad_json = match exporter {
        PptxExporter::PowerPoint => "The PowerPoint import result could not be read. Try again.",
        PptxExporter::Player => "The import result could not be read. Try again.",
    };
    let meta: Value = serde_json::from_str(line).map_err(|_| bad_json.to_string())?;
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
    let pdf_path = meta
        .get("pdf")
        .and_then(Value::as_str)
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .filter(|p| p.is_file());
    let player_report = if exporter == PptxExporter::Player {
        meta.get("report")
            .and_then(crate::library::sanitize_player_report)
    } else {
        None
    };
    let warning = player_report.as_deref().and_then(report_warning);
    let name = file
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or("Presentation")
        .to_string();
    Ok(PptxExport {
        name,
        width,
        height,
        slides,
        pdf_path,
        is_static,
        player_report,
        warning,
    })
}

/// PowerPoint runs one export at a time (imports and edits share this).
static POWERPOINT: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn export_pptx_one_at_a_time(
    file: &Path,
    out_dir: &Path,
    exporter: PptxExporter,
) -> Result<PptxExport, String> {
    let _turn = POWERPOINT.lock().unwrap_or_else(|e| e.into_inner());
    export_pptx_windows(file, out_dir, exporter)
}

/// Exports a saved working copy (or the imported file, for Revert) again.
pub fn export_for_edit(file: &Path, out_dir: &Path) -> Result<ImportedDeck, String> {
    let exported = export_pptx_one_at_a_time(file, out_dir, PptxExporter::PowerPoint)?;
    Ok(ImportedDeck {
        width: exported.width,
        height: exported.height,
        slides: exported.slides,
        pdf_path: exported.pdf_path,
        is_static: exported.is_static,
        source_path: file.to_path_buf(),
    })
}

const NO_SLIDES: &str = "No slides were exported. Make sure the file contains slides, then try again.";

/// Copies a new deck's files with no lock held, then locks only to list it.
fn add_imported(
    app: &AppHandle,
    state: &Mutex<AppState>,
    stage: impl FnOnce(&Path) -> Result<StagedDeck, String>,
) -> Result<String, String> {
    let lock = || state.lock().map_err(|_| "state lock poisoned".to_string());
    let root = lock()?.lib.root().to_path_buf();
    let staged = stage(&root)?;
    let mut guard = lock()?;
    let deck = guard.lib.register(staged)?;
    let (prog, changed, new_owner) = guard.refresh();
    crate::emit_state_and_outputs(app, &mut guard, &prog, changed, new_owner);
    Ok(deck["id"].as_str().unwrap_or("").to_string())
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
                    let deck_id = add_imported(&app, &state, |root| {
                        stage_deck(
                            root,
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
                        )
                    })?;
                    return Ok((deck_id, None));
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
                        let deck_id = add_imported(&app, &state, |root| {
                            stage_deck(
                                root,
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
                            )
                        })?;
                        return Ok((deck_id, Some(fake.msg)));
                    }

                    let exporter = state
                        .lock()
                        .ok()
                        .map_or(PptxExporter::PowerPoint, |s| {
                            PptxExporter::from_engine_name(s.engine_name)
                        });
                    let exported = export_pptx_one_at_a_time(&job.path, &out_dir, exporter)?;
                    emit_progress(90, "busy", None, None);
                    let playback = if exported.is_static && exported.pdf_path.is_some() {
                        "vector"
                    } else {
                        "native"
                    };
                    let player_report = exported.player_report;
                    let deck_id = add_imported(&app, &state, |root| {
                        let mut staged = stage_deck(
                            root,
                            &job.event_id,
                            &exported.name,
                            "pptx",
                            exported.width,
                            exported.height,
                            &exported.slides,
                            Some(&job.path),
                            exported.pdf_path.as_deref(),
                            Some(playback),
                            Some(exported.is_static),
                        )?;
                        if let Some(report) = player_report {
                            staged.set_player_report(report);
                        }
                        Ok(staged)
                    })?;
                    Ok((deck_id, exported.warning))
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
    fn export_command_picks_powershell_or_player_host() {
        assert_eq!(
            PptxExporter::from_engine_name("powerpoint"),
            PptxExporter::PowerPoint
        );
        assert_eq!(
            PptxExporter::from_engine_name("player"),
            PptxExporter::Player
        );

        let pp = build_export_command(
            PptxExporter::PowerPoint,
            Path::new("scripts/export-pptx.ps1"),
            Path::new("deck.pptx"),
            Path::new("out"),
        );
        assert_eq!(pp.get_program(), "powershell.exe");
        let pp_args: Vec<_> = pp.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert!(pp_args.contains(&"-File".to_string()));
        assert!(pp_args.contains(&"scripts/export-pptx.ps1".to_string()));
        assert!(pp_args.contains(&"deck.pptx".to_string()));

        let pl = build_export_command(
            PptxExporter::Player,
            Path::new("ppt-player/ppt-player-host.exe"),
            Path::new("deck.pptx"),
            Path::new("out"),
        );
        assert_eq!(pl.get_program(), "ppt-player/ppt-player-host.exe");
        let pl_args: Vec<_> = pl.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert_eq!(pl_args, vec!["export", "deck.pptx", "out", "1920"]);
    }

    #[test]
    fn a_failed_export_gets_the_operator_copy_of_its_code() {
        let noapp = friendly_pptx_error("NOAPP: no COM", PptxExporter::PowerPoint);
        assert!(noapp.starts_with("PowerPoint was not found"));
        assert!(noapp.ends_with("Or choose the Bridgecast player in Settings."));
        assert!(
            friendly_pptx_error("OPEN: file is Protected", PptxExporter::PowerPoint)
                .contains("password protected")
        );
        assert!(
            friendly_pptx_error("INUSE: x", PptxExporter::PowerPoint)
                .contains("open in PowerPoint")
        );
        assert!(
            friendly_pptx_error("FAILED: line 71: no\r\n", PptxExporter::PowerPoint)
                .ends_with("then try again. (FAILED: line 71: no)")
        );

        assert_eq!(
            friendly_pptx_error("OLDFORMAT: binary ppt", PptxExporter::Player),
            "This is an old PowerPoint file (.ppt). Save it as .pptx in PowerPoint, then import it again."
        );
        for err in [
            "NOTFOUND: missing",
            "PASSWORD: locked",
            "OPEN: file is Protected",
            "OPEN: corrupt",
            "INUSE: locked",
            "EXPORT: disk full",
            "something else",
        ] {
            let text = friendly_pptx_error(err, PptxExporter::Player);
            assert!(
                !text.contains("PowerPoint"),
                "player error for `{err}` must not blame PowerPoint: {text}"
            );
        }
        assert!(
            friendly_pptx_error("OPEN: corrupt", PptxExporter::Player)
                .contains("Close the file in other programs")
        );
    }

    #[cfg(windows)]
    #[test]
    fn an_export_runs_once_more_only_when_powerpoint_was_closing_or_busy() {
        let dir = std::env::temp_dir().join(format!("bc-export-{}", Uuid::new_v4()));
        // (what the script says, how often it fails, runs, works)
        for (i, (error, fails, runs, works)) in [
            ("BUSY: The RPC server is unavailable.", 1, 2, true),
            ("FAILED: line 71: no", 9, 2, false),
            ("PASSWORD: x", 9, 1, false),
        ]
        .into_iter()
        .enumerate()
        {
            let dir = dir.join(i.to_string());
            fs::create_dir_all(&dir).unwrap();
            let script = dir.join("export.ps1");
            fs::write(
                &script,
                format!(
                    "Add-Content \"$PSScriptRoot\\runs\" 'run'\n\
                     if (@(Get-Content \"$PSScriptRoot\\runs\").Count -le {fails}) {{ [Console]::Error.WriteLine('{error}'); exit 2 }}"
                ),
            )
            .unwrap();
            let mut cmd = build_export_command(PptxExporter::PowerPoint, &script, &dir, &dir);
            let result = run_export(&mut cmd, PptxExporter::PowerPoint, Duration::ZERO);
            assert_eq!(result.is_ok(), works, "{error}");
            let ran = fs::read_to_string(dir.join("runs")).unwrap();
            assert_eq!(ran.lines().count(), runs, "{error}");
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn report_warning_counts_differences() {
        assert_eq!(report_warning(&[]), None);
        assert_eq!(
            report_warning(&[json!({"slide": 1, "text": "x"})]).as_deref(),
            Some("1 thing looks different from PowerPoint. See Deck settings.")
        );
        assert_eq!(
            report_warning(&[
                json!({"slide": 1, "text": "x"}),
                json!({"slide": 2, "text": "y"}),
                json!({"slide": 3, "text": "z"}),
            ])
            .as_deref(),
            Some("3 things look different from PowerPoint. See Deck settings.")
        );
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
