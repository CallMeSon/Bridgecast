//! The deck editor wired into the app: library calls under the state lock, PowerPoint exports
//! through the import script, events to the windows, and a poll that watches the working copy.

use super::editor::{DeckEditor, EditorDeps, StopWatch};
use crate::library::{self, DeckSlideInput, ImportedDeck};
use crate::state::AppState;
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

/// How often the folder of a working copy is looked at (PowerPoint saves in several steps, and
/// the editor waits for the last change anyway).
const WATCH_POLL: Duration = Duration::from_millis(200);

pub struct RealDeps {
    app: AppHandle,
    state: Arc<Mutex<AppState>>,
    /// e2e only (`PPT_ENGINE_FAKE=1`): no PowerPoint to export, so the "export" re-uses the
    /// deck's current slides and the saved working copy becomes the new source file.
    fake_export: bool,
}

impl RealDeps {
    fn lock(&self) -> MutexGuard<'_, AppState> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn slideshow(&self) -> Option<super::SlideShowHandle> {
        self.lock().slideshow.clone()
    }
}

/// What the deck on disk already holds, as an export result (slides kept, source file replaced).
fn export_of_current_slides(
    deck: &Value,
    dir: &Path,
    file: &Path,
    out_dir: &Path,
) -> Result<ImportedDeck, String> {
    fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
    let mut slides = Vec::new();
    for s in deck["slides"].as_array().into_iter().flatten() {
        let name = s["file"].as_str().unwrap_or_default();
        let png = out_dir.join(name);
        fs::copy(dir.join(name), &png).map_err(|e| e.to_string())?;
        slides.push(DeckSlideInput {
            png_path: png,
            notes: s["notes"].as_str().unwrap_or_default().to_string(),
            video_path: None,
            clicks: s["clicks"].as_i64().filter(|&c| c > 0),
            hidden: s["hidden"].as_bool() == Some(true),
        });
    }
    Ok(ImportedDeck {
        width: deck["width"].as_i64().unwrap_or(1920),
        height: deck["height"].as_i64().unwrap_or(1080),
        slides,
        pdf_path: None,
        is_static: false,
        source_path: file.to_path_buf(),
    })
}

impl EditorDeps for RealDeps {
    fn edit_blocked(&self) -> Option<&'static str> {
        (self.lock().engine_name == "player").then_some(super::editor::EDIT_NEEDS_POWERPOINT)
    }

    fn can_edit(&self, deck_id: &str) -> bool {
        self.lock()
            .lib
            .get_deck(deck_id)
            .is_ok_and(|d| d["source"].as_str() == Some("pptx"))
    }

    fn begin_edit(&self, deck_id: &str) -> Result<(PathBuf, bool), String> {
        self.lock().lib.begin_edit(deck_id)
    }

    fn edit_changed(&self, deck_id: &str) -> bool {
        self.lock().lib.edit_changed(deck_id)
    }

    fn discard_edit(&self, deck_id: &str) {
        self.lock().lib.discard_edit(deck_id);
    }

    fn revert_deck(&self, deck_id: &str) -> Result<PathBuf, String> {
        self.lock().lib.revert_deck(deck_id)
    }

    fn export_deck(
        &self,
        deck_id: &str,
        file: &Path,
        out_dir: &Path,
    ) -> Result<ImportedDeck, String> {
        if self.fake_export {
            let (deck, dir) = {
                let mut g = self.lock();
                (g.lib.get_deck(deck_id)?, g.lib.replace_dir(deck_id)?)
            };
            return export_of_current_slides(&deck, &dir, file, out_dir);
        }
        crate::import::export_for_edit(file, out_dir)
    }

    fn replace(&self, deck_id: &str, imported: &ImportedDeck, force: bool) -> Result<bool, String> {
        // The files are copied without the state lock; only the swap (renames) runs under it.
        let dir = self.lock().lib.replace_dir(deck_id)?;
        let staged = library::stage_replacement(&dir, imported)?;
        let mut g = self.lock();
        if !force && is_live(&g, deck_id) {
            return Ok(false);
        }
        g.lib.install_replacement(deck_id, staged, imported)?;
        Ok(true)
    }

    fn open_in_powerpoint(&self, file: &Path) -> Result<(), String> {
        let handle = self.slideshow().ok_or_else(|| {
            "PowerPoint is not available. Restart the app, then try again.".to_string()
        })?;
        handle.edit(&file.to_string_lossy())
    }

    fn is_live(&self, deck_id: &str) -> bool {
        is_live(&self.lock(), deck_id)
    }

    fn suspend(&self, deck_id: &str) {
        if let Some(h) = self.slideshow() {
            h.suspend(deck_id);
        }
    }

    fn resume(&self, deck_id: &str) {
        if let Some(h) = self.slideshow() {
            h.resume(deck_id);
        }
    }

    fn applied(&self, _deck_id: &str) {
        {
            let mut g = self.lock();
            let (prog, changed, new_owner) = g.refresh();
            crate::emit_state_and_outputs(&self.app, &mut g, &prog, changed, new_owner)
        };
    }

    fn on_pending(&self, deck_id: &str, pending: bool) {
        let _ = self.app.emit(
            "deck:pending",
            json!({ "deckId": deck_id, "pending": pending }),
        );
    }

    fn on_error(&self, deck_id: &str, message: &str) {
        let _ = self.app.emit(
            "deck:editError",
            json!({ "deckId": deck_id, "message": message }),
        );
    }

    fn watch(
        &self,
        file: &Path,
        changed: Arc<dyn Fn() + Send + Sync>,
    ) -> Result<StopWatch, String> {
        poll_watch(file, changed)
    }

    fn temp_dir(&self) -> Result<PathBuf, String> {
        let dir = std::env::temp_dir().join(format!("ppt-share-edit-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(dir)
    }
}

fn is_live(g: &AppState, deck_id: &str) -> bool {
    g.program["shown"]["deckId"].as_str() == Some(deck_id)
}

type Stamp = Vec<Option<(u64, Option<SystemTime>)>>;

/// Watches `edit.pptx` / `edit.ppt` / `edit.odp` in the folder of `file` (PowerPoint saves by
/// renaming, so the folder is looked at, not one file). A poll needs no extra dependency and a
/// change is only exported a second later anyway.
pub fn poll_watch(file: &Path, changed: Arc<dyn Fn() + Send + Sync>) -> Result<StopWatch, String> {
    let dir = file
        .parent()
        .filter(|d| d.is_dir())
        .ok_or_else(|| "The folder of the working copy was not found.".to_string())?
        .to_path_buf();
    let stamp = move || -> Stamp {
        ["pptx", "ppt", "odp"]
            .iter()
            .map(|ext| {
                fs::metadata(dir.join(format!("edit.{ext}")))
                    .ok()
                    .map(|m| (m.len(), m.modified().ok()))
            })
            .collect()
    };
    let stop = Arc::new(AtomicBool::new(false));
    let flag = Arc::clone(&stop);
    let mut last = stamp();
    thread::spawn(move || {
        while !flag.load(Ordering::SeqCst) {
            thread::sleep(WATCH_POLL);
            let now = stamp();
            if now != last && !flag.load(Ordering::SeqCst) {
                last = now;
                changed();
            }
        }
    });
    Ok(Box::new(move || stop.store(true, Ordering::SeqCst)))
}

pub fn spawn(app: &AppHandle, state: &Arc<Mutex<AppState>>) -> Arc<DeckEditor> {
    let fake_export =
        cfg!(feature = "e2e") && std::env::var("PPT_ENGINE_FAKE").as_deref() == Ok("1");
    Arc::new(DeckEditor::new(Arc::new(RealDeps {
        app: app.clone(),
        state: Arc::clone(state),
        fake_export,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    fn dir() -> PathBuf {
        let d = std::env::temp_dir().join(format!("bc-poll-{}", Uuid::new_v4()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn wait(cond: impl Fn() -> bool) -> bool {
        let end = std::time::Instant::now() + Duration::from_secs(3);
        while std::time::Instant::now() < end {
            if cond() {
                return true;
            }
            thread::sleep(Duration::from_millis(20));
        }
        false
    }

    #[test]
    fn a_save_of_the_working_copy_is_noticed_and_other_files_are_not() {
        let d = dir();
        let edit = d.join("edit.pptx");
        fs::write(&edit, "v1").unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let h = Arc::clone(&hits);
        let stop = poll_watch(
            &edit,
            Arc::new(move || {
                h.fetch_add(1, Ordering::SeqCst);
            }),
        )
        .unwrap();
        fs::write(d.join("~$edit.pptx"), "lock").unwrap();
        fs::write(d.join("001.png"), "png").unwrap();
        thread::sleep(WATCH_POLL * 3);
        assert_eq!(
            hits.load(Ordering::SeqCst),
            0,
            "files that are not the working copy are ignored"
        );
        fs::write(&edit, "v2 longer").unwrap();
        assert!(
            wait(|| hits.load(Ordering::SeqCst) >= 1),
            "a save is noticed"
        );
        // PowerPoint saves by writing a temporary file and renaming it over the original
        let before = hits.load(Ordering::SeqCst);
        fs::write(d.join("tmp.bin"), "v3").unwrap();
        fs::rename(d.join("tmp.bin"), &edit).unwrap();
        assert!(
            wait(|| hits.load(Ordering::SeqCst) > before),
            "a rename over it is noticed"
        );
        stop();
        thread::sleep(WATCH_POLL * 2);
        let after = hits.load(Ordering::SeqCst);
        fs::write(&edit, "v4 and more").unwrap();
        thread::sleep(WATCH_POLL * 3);
        assert_eq!(
            hits.load(Ordering::SeqCst),
            after,
            "nothing is reported after stop"
        );
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_missing_folder_cannot_be_watched() {
        let gone = std::env::temp_dir()
            .join(format!("bc-gone-{}", Uuid::new_v4()))
            .join("edit.pptx");
        assert!(poll_watch(&gone, Arc::new(|| {})).is_err());
    }

    #[test]
    fn the_fake_export_keeps_the_slides_and_takes_the_saved_file_as_source() {
        let d = dir();
        fs::write(d.join("001.png"), "png").unwrap();
        let deck = json!({
            "width": 640, "height": 360,
            "slides": [{ "file": "001.png", "notes": "n", "clicks": 2, "hidden": true }]
        });
        let file = d.join("snap.pptx");
        let out = export_of_current_slides(&deck, &d, &file, &d.join("out")).unwrap();
        assert_eq!((out.width, out.height, out.source_path), (640, 360, file));
        assert_eq!(out.slides.len(), 1);
        assert_eq!(out.slides[0].clicks, Some(2));
        assert!(out.slides[0].hidden);
        assert_eq!(fs::read_to_string(&out.slides[0].png_path).unwrap(), "png");
        let _ = fs::remove_dir_all(&d);
    }
}
