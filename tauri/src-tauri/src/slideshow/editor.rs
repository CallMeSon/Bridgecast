//! Edit in PowerPoint and Revert (port of `src/main/slideshow/editor.ts`).
//!
//! The deck's `source.*` is copied to `edit.*` and opened in a normal PowerPoint window; every
//! save is exported again (PNGs, PDF, clicks, hidden) from a snapshot of the file and swapped in.
//! While the deck is on air nothing changes: the new version waits as pending and is applied when
//! the deck leaves air (`left_air`) or on `apply_now`. A failing export or replace keeps the old
//! files completely.
//!
//! One worker thread runs the jobs (done, apply now, revert, export after a save, left air), so
//! two jobs never touch a deck at the same time and PowerPoint exports run one after the other.
//! A timer thread turns the last file change into an export `debounce` later.

use crate::library::ImportedDeck;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

/// A save is exported this long after the last file change (PowerPoint writes in several steps).
pub const EDIT_DEBOUNCE: Duration = Duration::from_millis(1000);

pub const EDIT_FAILED: &str = "Your changes could not be loaded. The previous version is still used. Save the file again in PowerPoint.";
pub const EDIT_NEEDS_POWERPOINT: &str =
    "Editing needs PowerPoint. Choose PowerPoint in Settings and restart Bridgecast.";
const REVERT_FAILED: &str = "The imported file could not be restored. The previous version is still used. Try Revert again.";
const NO_CHANGES: &str = "There are no saved changes to apply. Save the file in PowerPoint first.";
const NOT_POWERPOINT: &str = "Only a PowerPoint deck can be edited in PowerPoint. Choose a deck imported from a PPTX or PPT file.";
const WATCH_FAILED: &str =
    "The working copy could not be watched. Close the deck folder, then try again.";

/// Stops a watch started by `EditorDeps::watch`.
pub type StopWatch = Box<dyn FnOnce() + Send>;

/// Everything the editor needs from the rest of the app.
pub trait EditorDeps: Send + Sync + 'static {
    /// If editing is disabled in the current mode, returns the operator message.
    fn edit_blocked(&self) -> Option<&'static str> {
        None
    }
    /// The deck exists and is a PowerPoint deck.
    fn can_edit(&self, deck_id: &str) -> bool;
    fn begin_edit(&self, deck_id: &str) -> Result<(PathBuf, bool), String>;
    fn edit_changed(&self, deck_id: &str) -> bool;
    fn discard_edit(&self, deck_id: &str);
    /// Path of the imported file, to export again.
    fn revert_deck(&self, deck_id: &str) -> Result<PathBuf, String>;
    /// Exports a PowerPoint file to PNGs, PDF and metadata (blocking; one PowerPoint job at a time).
    fn export_deck(
        &self,
        deck_id: &str,
        file: &Path,
        out_dir: &Path,
    ) -> Result<ImportedDeck, String>;
    /// Replaces the deck's files. `Ok(false)` = the deck is on air and `force` is not set, nothing changed.
    fn replace(&self, deck_id: &str, imported: &ImportedDeck, force: bool) -> Result<bool, String>;
    /// Opens the working copy in a normal PowerPoint window.
    fn open_in_powerpoint(&self, file: &Path) -> Result<(), String>;
    /// The deck is on air (shown on an output).
    fn is_live(&self, deck_id: &str) -> bool;
    /// Closes the deck's slide show session and keeps it closed while its files are replaced.
    fn suspend(&self, deck_id: &str);
    /// The files are replaced (or kept): the slide show session may open again.
    fn resume(&self, deck_id: &str);
    /// The deck's files changed: re-validate the program state.
    fn applied(&self, deck_id: &str);
    /// The pending state of a deck changed.
    fn on_pending(&self, deck_id: &str, pending: bool);
    /// A background export or replace failed (the message says what to do).
    fn on_error(&self, deck_id: &str, message: &str);
    /// Calls `changed` on every change of the working copy; the returned function stops watching.
    fn watch(&self, file: &Path, changed: Arc<dyn Fn() + Send + Sync>)
    -> Result<StopWatch, String>;
    fn temp_dir(&self) -> Result<PathBuf, String>;
    fn debounce(&self) -> Duration {
        EDIT_DEBOUNCE
    }
}

struct Staged {
    imported: ImportedDeck,
    tmp: PathBuf,
    /// What to report when the replace fails.
    failure: &'static str,
}

struct Watch {
    id: u64,
    file: PathBuf,
    stop: Option<StopWatch>,
    /// The working copy was prepared for this session (removed again if PowerPoint cannot open it).
    fresh: bool,
}

#[derive(Default)]
struct Inner {
    watches: HashMap<String, Watch>,
    staged: HashMap<String, Staged>,
    pending: HashSet<String>,
    /// When the last change of a working copy is old enough to export, with the watch it belongs to.
    deadlines: HashMap<String, (Instant, u64)>,
    /// What to report when applying the staged version of a deck fails.
    last_failure: HashMap<String, &'static str>,
    next_watch: u64,
    left_air_queued: bool,
    closed: bool,
}

enum Job {
    Done(String, Sender<Result<(), String>>),
    ApplyNow(String, Sender<Result<(), String>>),
    Revert(String, Sender<Result<(), String>>),
    Export(String, u64),
    LeftAir,
    Quit,
}

struct Core {
    deps: Arc<dyn EditorDeps>,
    inner: Mutex<Inner>,
    timer: Condvar,
    jobs: Mutex<Sender<Job>>,
}

pub struct DeckEditor {
    core: Arc<Core>,
}

impl DeckEditor {
    pub fn new(deps: Arc<dyn EditorDeps>) -> Self {
        let (tx, rx) = mpsc::channel();
        let core = Arc::new(Core {
            deps,
            inner: Mutex::new(Inner::default()),
            timer: Condvar::new(),
            jobs: Mutex::new(tx),
        });
        let worker = Arc::clone(&core);
        thread::spawn(move || worker.run_jobs(rx));
        let timer = Arc::clone(&core);
        thread::spawn(move || timer.run_timer());
        Self { core }
    }

    /// A saved version waits for the deck to leave air.
    pub fn pending(&self, deck_id: &str) -> bool {
        self.core.lock().pending.contains(deck_id)
    }

    /// Opens the deck's working copy in PowerPoint and exports it again on every save.
    pub fn edit(&self, deck_id: &str) -> Result<(), String> {
        let core = &self.core;
        if let Some(reason) = core.deps.edit_blocked() {
            return Err(reason.into());
        }
        if !core.deps.can_edit(deck_id) {
            return Err(NOT_POWERPOINT.into());
        }
        let file = {
            let existing = core.lock().watches.get(deck_id).map(|w| w.file.clone());
            match existing {
                Some(file) => file,
                None => {
                    let (file, fresh) = core.deps.begin_edit(deck_id)?;
                    let id = {
                        let mut inner = core.lock();
                        inner.next_watch += 1;
                        inner.next_watch
                    };
                    let on_change: Arc<dyn Fn() + Send + Sync> = {
                        let core = Arc::clone(core);
                        let deck = deck_id.to_string();
                        Arc::new(move || core.schedule(&deck, id))
                    };
                    let stop = match core.deps.watch(&file, on_change) {
                        Ok(stop) => stop,
                        Err(_) => {
                            if fresh {
                                core.deps.discard_edit(deck_id);
                            }
                            return Err(WATCH_FAILED.into());
                        }
                    };
                    core.lock().watches.insert(
                        deck_id.to_string(),
                        Watch {
                            id,
                            file: file.clone(),
                            stop: Some(stop),
                            fresh,
                        },
                    );
                    file
                }
            }
        };
        if let Err(err) = core.deps.open_in_powerpoint(&file) {
            let fresh = core.stop_watch(deck_id);
            if fresh == Some(true) {
                core.deps.discard_edit(deck_id);
            }
            return Err(err);
        }
        Ok(())
    }

    /// The operator is done: stop watching and export the last saved version at once.
    pub fn done(&self, deck_id: &str) -> Result<(), String> {
        self.request(|reply| Job::Done(deck_id.to_string(), reply))
    }

    /// Applies the pending version now, even while the deck is on air (the caller has confirmed).
    pub fn apply_now(&self, deck_id: &str) -> Result<(), String> {
        self.request(|reply| Job::ApplyNow(deck_id.to_string(), reply))
    }

    /// Goes back to the imported file (`original.*`): export it again and replace the deck's files.
    pub fn revert(&self, deck_id: &str) -> Result<(), String> {
        self.request(|reply| Job::Revert(deck_id.to_string(), reply))
    }

    /// Call on every program state change: pending versions of decks that left air are applied.
    pub fn left_air(&self) {
        {
            let mut inner = self.core.lock();
            if inner.closed || inner.left_air_queued || inner.pending.is_empty() {
                return;
            }
            inner.left_air_queued = true;
        }
        self.core.send(Job::LeftAir);
    }

    /// The deck was deleted: stop watching and drop what waits for it.
    pub fn forget(&self, deck_id: &str) {
        self.core.stop_watch(deck_id);
        self.core.drop_staged(deck_id);
        self.core.lock().pending.remove(deck_id);
    }

    pub fn dispose(&self) {
        let decks: Vec<String> = {
            let mut inner = self.core.lock();
            inner.closed = true;
            inner.watches.keys().cloned().collect()
        };
        for deck in &decks {
            self.core.stop_watch(deck);
        }
        let staged: Vec<String> = self.core.lock().staged.keys().cloned().collect();
        for deck in &staged {
            self.core.drop_staged(deck);
        }
        self.core.lock().pending.clear();
        self.core.send(Job::Quit);
        self.core.timer.notify_all();
    }

    fn request(&self, job: impl FnOnce(Sender<Result<(), String>>) -> Job) -> Result<(), String> {
        let (reply, answer) = mpsc::channel();
        self.core.send(job(reply));
        answer.recv().unwrap_or_else(|_| {
            Err("The deck editor is closed. Restart the app, then try again.".into())
        })
    }
}

impl Core {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn send(&self, job: Job) {
        let _ = self
            .jobs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .send(job);
    }

    fn run_jobs(&self, rx: Receiver<Job>) {
        for job in rx {
            match job {
                Job::Quit => break,
                Job::Done(deck, reply) => {
                    let _ = reply.send(self.job_done(&deck));
                }
                Job::ApplyNow(deck, reply) => {
                    let _ = reply.send(self.job_apply_now(&deck));
                }
                Job::Revert(deck, reply) => {
                    let _ = reply.send(self.job_revert(&deck));
                }
                Job::Export(deck, watch) => {
                    let file = self
                        .lock()
                        .watches
                        .get(&deck)
                        .filter(|w| w.id == watch)
                        .map(|w| w.file.clone());
                    if let Some(file) = file
                        && let Err(err) = self.export_edit(&deck, &file)
                    {
                        self.deps.on_error(&deck, &err);
                    }
                }
                Job::LeftAir => self.job_left_air(),
            }
        }
    }

    /// Exports a working copy `debounce` after its last change.
    fn run_timer(&self) {
        let mut inner = self.lock();
        loop {
            if inner.closed {
                return;
            }
            let now = Instant::now();
            let due: Vec<(String, u64)> = inner
                .deadlines
                .iter()
                .filter(|(_, (at, _))| *at <= now)
                .map(|(deck, (_, watch))| (deck.clone(), *watch))
                .collect();
            for (deck, watch) in due {
                inner.deadlines.remove(&deck);
                self.send(Job::Export(deck, watch));
            }
            let next = inner.deadlines.values().map(|(at, _)| *at).min();
            inner = match next {
                Some(at) => {
                    self.timer
                        .wait_timeout(inner, at.saturating_duration_since(Instant::now()))
                        .unwrap_or_else(|e| e.into_inner())
                        .0
                }
                None => self.timer.wait(inner).unwrap_or_else(|e| e.into_inner()),
            };
        }
    }

    fn schedule(&self, deck_id: &str, watch: u64) {
        let mut inner = self.lock();
        if inner.watches.get(deck_id).is_none_or(|w| w.id != watch) {
            return;
        }
        inner.deadlines.insert(
            deck_id.to_string(),
            (Instant::now() + self.deps.debounce(), watch),
        );
        self.timer.notify_all();
    }

    /// Stops watching a deck; returns whether its working copy was prepared for this session.
    fn stop_watch(&self, deck_id: &str) -> Option<bool> {
        let (stop, fresh) = {
            let mut inner = self.lock();
            inner.deadlines.remove(deck_id);
            let mut watch = inner.watches.remove(deck_id)?;
            (watch.stop.take(), watch.fresh)
        };
        if let Some(stop) = stop {
            stop();
        }
        Some(fresh)
    }

    fn job_done(&self, deck_id: &str) -> Result<(), String> {
        let Some(file) = self.lock().watches.get(deck_id).map(|w| w.file.clone()) else {
            return Ok(());
        };
        self.stop_watch(deck_id);
        let result = self.export_edit(deck_id, &file);
        if !self.lock().staged.contains_key(deck_id) {
            self.deps.discard_edit(deck_id);
        }
        result
    }

    fn job_apply_now(&self, deck_id: &str) -> Result<(), String> {
        if !self.lock().staged.contains_key(deck_id) {
            return Err(NO_CHANGES.into());
        }
        self.apply(deck_id, true)
    }

    fn job_revert(&self, deck_id: &str) -> Result<(), String> {
        let original = self.deps.revert_deck(deck_id)?;
        self.stage(deck_id, &original, REVERT_FAILED)?;
        // The edit session is over: a later save of the old working copy must not undo the revert.
        self.stop_watch(deck_id);
        self.deps.discard_edit(deck_id);
        Ok(())
    }

    fn job_left_air(&self) {
        let waiting: Vec<String> = {
            let mut inner = self.lock();
            inner.left_air_queued = false;
            inner.pending.iter().cloned().collect()
        };
        for deck in waiting {
            if self.deps.is_live(&deck) {
                continue;
            }
            if self.apply(&deck, false).is_err() {
                let message = self
                    .lock()
                    .last_failure
                    .get(&deck)
                    .copied()
                    .unwrap_or(EDIT_FAILED);
                self.deps.on_error(&deck, message);
            }
        }
    }

    /// Exports the saved working copy; a copy that equals the file in use cancels what waited.
    fn export_edit(&self, deck_id: &str, file: &Path) -> Result<(), String> {
        if !self.deps.edit_changed(deck_id) {
            self.drop_staged(deck_id);
            self.set_pending(deck_id, false);
            return Ok(());
        }
        self.stage(deck_id, file, EDIT_FAILED)
    }

    /// Exports a snapshot of `file` and applies it, or keeps it pending while the deck is live.
    fn stage(&self, deck_id: &str, file: &Path, failure: &'static str) -> Result<(), String> {
        let tmp = self.deps.temp_dir().map_err(|_| failure.to_string())?;
        let exported = (|| -> Result<ImportedDeck, String> {
            // PowerPoint keeps the working copy open: export a copy of what was saved.
            let name = file.file_name().ok_or_else(|| "no file name".to_string())?;
            let snap = tmp.join("snap").join(name);
            fs::create_dir_all(snap.parent().unwrap_or(&tmp)).map_err(|e| e.to_string())?;
            fs::copy(file, &snap).map_err(|e| e.to_string())?;
            self.deps.export_deck(deck_id, &snap, &tmp.join("out"))
        })();
        let imported = match exported {
            Ok(imported) => imported,
            Err(err) => {
                eprintln!("[editor] export failed: {err}");
                let _ = fs::remove_dir_all(&tmp);
                return Err(failure.to_string());
            }
        };
        self.drop_staged(deck_id);
        {
            let mut inner = self.lock();
            inner.staged.insert(
                deck_id.to_string(),
                Staged {
                    imported,
                    tmp,
                    failure,
                },
            );
            inner.last_failure.insert(deck_id.to_string(), failure);
        }
        if self.deps.is_live(deck_id) {
            self.set_pending(deck_id, true);
            Ok(())
        } else {
            self.apply(deck_id, false)
        }
    }

    /// Swaps the staged version in. Without `force` a deck that is on air stays pending.
    fn apply(&self, deck_id: &str, force: bool) -> Result<(), String> {
        if !self.lock().staged.contains_key(deck_id) {
            return Ok(());
        }
        self.deps.suspend(deck_id);
        let outcome = self.swap_in(deck_id, force);
        self.deps.resume(deck_id);
        outcome?;
        // A save that arrived while the files were being copied.
        if self.lock().staged.contains_key(deck_id) && !self.deps.is_live(deck_id) {
            return self.apply(deck_id, false);
        }
        Ok(())
    }

    fn swap_in(&self, deck_id: &str, force: bool) -> Result<(), String> {
        if !force && self.deps.is_live(deck_id) {
            self.set_pending(deck_id, true); // taken on air meanwhile
            return Ok(());
        }
        let Some(st) = self.lock().staged.remove(deck_id) else {
            return Ok(());
        };
        let mut failure = None;
        match self.deps.replace(deck_id, &st.imported, force) {
            Ok(false) => {
                // Taken on air during the copy: it waits, unless a newer save is already waiting.
                let mut inner = self.lock();
                if inner.staged.contains_key(deck_id) {
                    let _ = fs::remove_dir_all(&st.tmp);
                } else {
                    inner.staged.insert(deck_id.to_string(), st);
                }
                drop(inner);
                self.set_pending(deck_id, true);
                return Ok(());
            }
            Ok(true) => {}
            Err(err) => {
                eprintln!("[editor] replace failed: {err}");
                failure = Some(st.failure);
            }
        }
        let _ = fs::remove_dir_all(&st.tmp);
        // `pending: false` also tells the windows that the deck's files changed (images, clicks).
        let was_pending = self.lock().pending.contains(deck_id);
        self.set_pending(deck_id, false);
        if !was_pending {
            self.deps.on_pending(deck_id, false);
        }
        match failure {
            Some(message) => Err(message.to_string()),
            None => {
                if !self.lock().watches.contains_key(deck_id) {
                    self.deps.discard_edit(deck_id);
                }
                self.deps.applied(deck_id);
                Ok(())
            }
        }
    }

    fn drop_staged(&self, deck_id: &str) {
        if let Some(st) = self.lock().staged.remove(deck_id) {
            let _ = fs::remove_dir_all(&st.tmp);
        }
    }

    fn set_pending(&self, deck_id: &str, pending: bool) {
        let changed = {
            let mut inner = self.lock();
            if inner.pending.contains(deck_id) == pending {
                false
            } else {
                if pending {
                    inner.pending.insert(deck_id.to_string());
                } else {
                    inner.pending.remove(deck_id);
                }
                true
            }
        };
        if changed {
            self.deps.on_pending(deck_id, pending);
        }
    }
}

#[cfg(test)]
mod tests;
