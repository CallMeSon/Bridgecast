use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};
use uuid::Uuid;

const DECK: &str = "deck-1";

#[derive(Default)]
struct S {
    live: bool,
    go_live_on_suspend: bool,
    edit_blocked: Option<&'static str>,
    not_powerpoint: bool,
    changed: bool,
    export_fail: bool,
    replace_fail: bool,
    open_fail: bool,
    revert_fail: bool,
    /// What the snapshot held when exported, in order.
    exports: Vec<(PathBuf, String)>,
    /// What each replace installed (`source.*` of the new version).
    replaced: Vec<String>,
    pending: Vec<bool>,
    errors: Vec<String>,
    applied: usize,
    suspended: usize,
    resumed: usize,
    begun: usize,
    discards: usize,
    opened: Vec<PathBuf>,
    watchers: Vec<Arc<dyn Fn() + Send + Sync>>,
    stopped: usize,
    fresh: bool,
    temps: Vec<PathBuf>,
}

struct Fake {
    dir: PathBuf,
    s: Arc<Mutex<S>>,
    debounce: Duration,
    seq: AtomicUsize,
}

impl Fake {
    fn new() -> Arc<Self> {
        let dir = std::env::temp_dir().join(format!("bc-editor-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("source.pptx"), "v1").unwrap();
        fs::write(dir.join("original.pptx"), "v1").unwrap();
        Arc::new(Self {
            dir,
            s: Arc::new(Mutex::new(S {
                changed: true,
                fresh: true,
                ..S::default()
            })),
            debounce: Duration::from_millis(40),
            seq: AtomicUsize::new(0),
        })
    }
    fn st(&self) -> MutexGuard<'_, S> {
        self.s.lock().unwrap()
    }
    fn edit_file(&self) -> PathBuf {
        self.dir.join("edit.pptx")
    }
    /// PowerPoint saves the working copy: every watcher hears about it.
    fn save(&self, text: &str) {
        fs::write(self.edit_file(), text).unwrap();
        let watchers: Vec<_> = self.st().watchers.clone();
        for w in watchers {
            w();
        }
    }
    fn source(&self) -> String {
        fs::read_to_string(self.dir.join("source.pptx")).unwrap()
    }
}

impl EditorDeps for Fake {
    fn edit_blocked(&self) -> Option<&'static str> {
        self.st().edit_blocked
    }
    fn can_edit(&self, _: &str) -> bool {
        !self.st().not_powerpoint
    }
    fn begin_edit(&self, _: &str) -> Result<(PathBuf, bool), String> {
        let mut s = self.st();
        s.begun += 1;
        let fresh = s.fresh;
        s.fresh = false;
        fs::write(self.edit_file(), self.source()).unwrap();
        Ok((self.edit_file(), fresh))
    }
    fn edit_changed(&self, _: &str) -> bool {
        self.st().changed
    }
    fn discard_edit(&self, _: &str) {
        self.st().discards += 1;
        let _ = fs::remove_file(self.edit_file());
    }
    fn revert_deck(&self, _: &str) -> Result<PathBuf, String> {
        if self.st().revert_fail {
            return Err("This deck has not been edited, so there is nothing to undo.".into());
        }
        Ok(self.dir.join("original.pptx"))
    }
    fn export_deck(&self, _: &str, file: &Path, _: &Path) -> Result<ImportedDeck, String> {
        let text = fs::read_to_string(file).unwrap();
        let mut s = self.st();
        s.exports.push((file.to_path_buf(), text));
        if s.export_fail {
            return Err("PowerPoint failed".into());
        }
        Ok(ImportedDeck {
            width: 1,
            height: 1,
            slides: vec![],
            pdf_path: None,
            is_static: false,
            source_path: file.to_path_buf(),
        })
    }
    fn replace(&self, _: &str, imported: &ImportedDeck, force: bool) -> Result<bool, String> {
        let mut s = self.st();
        if s.replace_fail {
            return Err("disk full".into());
        }
        if s.live && !force {
            return Ok(false);
        }
        let text = fs::read_to_string(&imported.source_path).unwrap();
        fs::write(self.dir.join("source.pptx"), &text).unwrap();
        s.replaced.push(text);
        Ok(true)
    }
    fn open_in_powerpoint(&self, file: &Path) -> Result<(), String> {
        let mut s = self.st();
        if s.open_fail {
            return Err("PowerPoint was not found.".into());
        }
        s.opened.push(file.to_path_buf());
        Ok(())
    }
    fn is_live(&self, _: &str) -> bool {
        self.st().live
    }
    fn suspend(&self, _: &str) {
        let mut s = self.st();
        s.suspended += 1;
        if s.go_live_on_suspend {
            s.live = true;
        }
    }
    fn resume(&self, _: &str) {
        self.st().resumed += 1;
    }
    fn applied(&self, _: &str) {
        self.st().applied += 1;
    }
    fn on_pending(&self, _: &str, pending: bool) {
        self.st().pending.push(pending);
    }
    fn on_error(&self, _: &str, message: &str) {
        self.st().errors.push(message.to_string());
    }
    fn watch(&self, _: &Path, changed: Arc<dyn Fn() + Send + Sync>) -> Result<StopWatch, String> {
        self.st().watchers.push(changed);
        let s = Arc::clone(&self.s);
        Ok(Box::new(move || {
            let mut s = s.lock().unwrap();
            s.stopped += 1;
            s.watchers.pop();
        }))
    }
    fn temp_dir(&self) -> Result<PathBuf, String> {
        let n = self.seq.fetch_add(1, Ordering::SeqCst);
        let t = self.dir.join(format!("tmp-{n}"));
        fs::create_dir_all(&t).unwrap();
        self.st().temps.push(t.clone());
        Ok(t)
    }
    fn debounce(&self) -> Duration {
        self.debounce
    }
}

fn setup() -> (Arc<Fake>, DeckEditor) {
    let fake = Fake::new();
    let editor = DeckEditor::new(fake.clone());
    (fake, editor)
}

fn until(what: &str, cond: impl Fn() -> bool) {
    let end = Instant::now() + Duration::from_secs(5);
    while Instant::now() < end {
        if cond() {
            return;
        }
        thread::sleep(Duration::from_millis(5));
    }
    panic!("timed out: {what}");
}

/// Waits long enough for a debounce that must NOT fire to have fired.
fn settle() {
    thread::sleep(Duration::from_millis(250));
}

#[test]
fn edit_copies_source_opens_it_and_starts_watching() {
    let (f, ed) = setup();
    ed.edit(DECK).unwrap();
    assert_eq!(fs::read_to_string(f.edit_file()).unwrap(), "v1");
    assert_eq!(f.st().opened, vec![f.edit_file()]);
    assert_eq!(f.st().watchers.len(), 1);
    ed.dispose();
}

/// A watcher left behind keeps the deleted folder open and exports a later save into nothing.
#[test]
fn deleting_an_event_stops_the_edits_of_its_decks_only() {
    let (f, ed) = setup();
    let ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
    let root = f.dir.join("data");
    for id in ids {
        let folder = root.join("decks").join(id);
        fs::create_dir_all(&folder).unwrap();
        let deck = format!(r#"{{"id":"{id}","name":"D","source":"pptx","slides":[]}}"#);
        fs::write(folder.join("deck.json"), deck).unwrap();
    }
    let events = format!(
        r#"[{{"id":"e1","name":"1","deckIds":["{}"]}},{{"id":"e2","name":"2","deckIds":["{}"]}}]"#,
        ids[0], ids[1]
    );
    fs::write(root.join("events.json"), events).unwrap();
    let ed = Arc::new(ed);
    let mut st = crate::state::AppState::new(root, String::new()).unwrap();
    st.editor = Some(Arc::clone(&ed));
    for id in ids {
        ed.edit(id).unwrap();
    }
    st.remove_event("e1").unwrap();
    assert_eq!(f.st().stopped, 1, "the edit of the deleted event's deck");
    st.remove_event("e2").unwrap();
    assert_eq!(f.st().stopped, 2);
    ed.dispose();
}

#[test]
fn a_deck_that_is_not_a_powerpoint_deck_cannot_be_edited() {
    let (f, ed) = setup();
    f.st().not_powerpoint = true;
    assert!(
        ed.edit(DECK)
            .unwrap_err()
            .contains("Only a PowerPoint deck")
    );
    assert_eq!(f.st().begun, 0);
    assert!(f.st().opened.is_empty());
    ed.dispose();
}

#[test]
fn a_save_while_the_deck_is_off_air_replaces_the_files_after_the_debounce() {
    let (f, ed) = setup();
    ed.edit(DECK).unwrap();
    f.save("v2");
    assert!(
        f.st().exports.is_empty(),
        "nothing is exported before the debounce"
    );
    until("replaced", || f.st().replaced == vec!["v2"]);
    until("slide show may open again", || f.st().resumed == 1);
    assert_eq!(f.source(), "v2");
    let s = f.st();
    assert_eq!((s.suspended, s.resumed, s.applied), (1, 1, 1));
    drop(s);
    assert!(!ed.pending(DECK));
    ed.dispose();
}

#[test]
fn several_saves_inside_the_debounce_export_once_the_last_one() {
    let (f, ed) = setup();
    ed.edit(DECK).unwrap();
    for text in ["a", "b", "c"] {
        f.save(text);
        thread::sleep(Duration::from_millis(10));
    }
    until("replaced", || !f.st().replaced.is_empty());
    settle();
    assert_eq!(f.st().replaced, vec!["c"]);
    assert_eq!(f.st().exports.len(), 1);
    ed.dispose();
}

#[test]
fn the_export_reads_a_snapshot_not_the_file_powerpoint_holds_open() {
    let (f, ed) = setup();
    ed.edit(DECK).unwrap();
    f.save("v2");
    until("exported", || !f.st().exports.is_empty());
    let (snapshot, text) = f.st().exports[0].clone();
    assert_ne!(snapshot, f.edit_file());
    assert_eq!(text, "v2");
    ed.dispose();
}

#[test]
fn a_save_with_no_change_to_the_file_exports_nothing() {
    let (f, ed) = setup();
    ed.edit(DECK).unwrap();
    f.st().changed = false;
    f.save("v1");
    settle();
    assert!(f.st().exports.is_empty());
    assert!(f.st().replaced.is_empty());
    ed.dispose();
}

#[test]
fn a_save_while_the_deck_is_live_becomes_pending_and_nothing_is_replaced() {
    let (f, ed) = setup();
    f.st().live = true;
    ed.edit(DECK).unwrap();
    f.save("v2");
    until("pending", || ed.pending(DECK));
    assert_eq!(f.st().pending, vec![true]);
    assert!(f.st().replaced.is_empty());
    assert_eq!(f.source(), "v1");
    ed.dispose();
}

#[test]
fn a_pending_edit_is_applied_when_the_deck_leaves_air() {
    let (f, ed) = setup();
    f.st().live = true;
    ed.edit(DECK).unwrap();
    f.save("v2");
    until("pending", || ed.pending(DECK));
    ed.left_air();
    settle();
    assert!(ed.pending(DECK), "still on air: it keeps waiting");
    f.st().live = false;
    ed.left_air();
    until("replaced", || f.st().replaced == vec!["v2"]);
    until("applied", || f.st().applied == 1);
    assert_eq!(f.st().pending, vec![true, false]);
    assert_eq!(f.st().applied, 1);
    ed.dispose();
}

#[test]
fn a_later_save_while_pending_replaces_the_pending_version() {
    let (f, ed) = setup();
    f.st().live = true;
    ed.edit(DECK).unwrap();
    f.save("v2");
    until("first export", || f.st().exports.len() == 1);
    until("pending", || ed.pending(DECK));
    f.save("v3");
    until("second export", || f.st().exports.len() == 2);
    // the first snapshot's folder is gone, only the newest waits
    until("old temp removed", || !f.st().temps[0].exists());
    f.st().live = false;
    ed.left_air();
    until("replaced", || !f.st().replaced.is_empty());
    assert_eq!(f.st().replaced, vec!["v3"]);
    ed.dispose();
}

#[test]
fn apply_now_replaces_the_files_even_while_the_deck_is_live() {
    let (f, ed) = setup();
    f.st().live = true;
    ed.edit(DECK).unwrap();
    f.save("v2");
    until("pending", || ed.pending(DECK));
    ed.apply_now(DECK).unwrap();
    assert_eq!(f.st().replaced, vec!["v2"]);
    assert!(!ed.pending(DECK));
    ed.dispose();
}

#[test]
fn apply_now_without_a_pending_edit_says_so() {
    let (_f, ed) = setup();
    assert_eq!(
        ed.apply_now(DECK).unwrap_err(),
        "There are no saved changes to apply. Save the file in PowerPoint first."
    );
    ed.dispose();
}

#[test]
fn a_deck_taken_on_air_while_its_slide_show_closes_stays_pending() {
    let (f, ed) = setup();
    ed.edit(DECK).unwrap();
    f.st().go_live_on_suspend = true;
    f.save("v2");
    until("pending", || ed.pending(DECK));
    assert!(f.st().replaced.is_empty());
    assert_eq!(f.st().resumed, 1, "the slide show may open again");
    f.st().live = false;
    f.st().go_live_on_suspend = false;
    ed.left_air();
    until("replaced", || f.st().replaced == vec!["v2"]);
    ed.dispose();
}

#[test]
fn a_failing_export_keeps_the_old_files_and_reports_the_copy() {
    let (f, ed) = setup();
    ed.edit(DECK).unwrap();
    f.st().export_fail = true;
    f.save("v2");
    until("error", || !f.st().errors.is_empty());
    assert_eq!(f.st().errors, vec![EDIT_FAILED.to_string()]);
    assert!(f.st().replaced.is_empty());
    assert_eq!(f.source(), "v1");
    assert!(!f.st().temps[0].exists(), "the temporary files are removed");
    ed.dispose();
}

#[test]
fn a_failing_export_while_pending_keeps_the_pending_version() {
    let (f, ed) = setup();
    f.st().live = true;
    ed.edit(DECK).unwrap();
    f.save("v2");
    until("pending", || ed.pending(DECK));
    f.st().export_fail = true;
    f.save("v3");
    until("error", || !f.st().errors.is_empty());
    assert!(ed.pending(DECK));
    f.st().export_fail = false;
    f.st().live = false;
    ed.left_air();
    until("replaced", || !f.st().replaced.is_empty());
    assert_eq!(f.st().replaced, vec!["v2"]);
    ed.dispose();
}

#[test]
fn a_failing_replace_keeps_the_old_files_and_reports_the_copy() {
    let (f, ed) = setup();
    ed.edit(DECK).unwrap();
    f.st().replace_fail = true;
    f.save("v2");
    until("error", || !f.st().errors.is_empty());
    assert_eq!(f.st().errors, vec![EDIT_FAILED.to_string()]);
    assert_eq!(f.source(), "v1");
    assert_eq!(f.st().resumed, 1, "the slide show may open again");
    assert!(!ed.pending(DECK));
    ed.dispose();
}

#[test]
fn done_stops_watching_exports_at_once_and_returns_the_copy_when_it_fails() {
    let (f, ed) = setup();
    ed.edit(DECK).unwrap();
    fs::write(f.edit_file(), "v2").unwrap();
    ed.done(DECK).unwrap();
    assert_eq!(f.st().replaced, vec!["v2"]);
    assert_eq!(f.st().stopped, 1);
    assert!(
        f.st().discards >= 1,
        "the working copy is removed once it is applied"
    );
    // again, with a failing export
    f.st().fresh = true;
    ed.edit(DECK).unwrap();
    f.st().export_fail = true;
    assert_eq!(ed.done(DECK).unwrap_err(), EDIT_FAILED);
    ed.dispose();
}

#[test]
fn done_with_the_deck_live_leaves_the_edit_pending_and_keeps_the_working_copy() {
    let (f, ed) = setup();
    f.st().live = true;
    ed.edit(DECK).unwrap();
    fs::write(f.edit_file(), "v2").unwrap();
    ed.done(DECK).unwrap();
    assert!(ed.pending(DECK));
    assert_eq!(f.st().discards, 0);
    assert!(f.edit_file().exists());
    ed.dispose();
}

#[test]
fn a_save_after_done_is_ignored() {
    let (f, ed) = setup();
    ed.edit(DECK).unwrap();
    let late = f.st().watchers[0].clone();
    ed.done(DECK).unwrap();
    f.st().changed = true;
    let before = f.st().exports.len();
    late();
    settle();
    assert_eq!(f.st().exports.len(), before);
    ed.dispose();
}

#[test]
fn edit_again_while_already_editing_opens_the_same_working_copy_with_one_watcher() {
    let (f, ed) = setup();
    ed.edit(DECK).unwrap();
    ed.edit(DECK).unwrap();
    assert_eq!(f.st().begun, 1);
    assert_eq!(f.st().watchers.len(), 1);
    assert_eq!(f.st().opened.len(), 2);
    ed.dispose();
}

#[test]
fn a_powerpoint_that_cannot_open_the_copy_ends_the_edit_session() {
    let (f, ed) = setup();
    f.st().open_fail = true;
    assert_eq!(ed.edit(DECK).unwrap_err(), "PowerPoint was not found.");
    assert_eq!(f.st().stopped, 1);
    assert_eq!(
        f.st().discards,
        1,
        "a copy made for this session is removed again"
    );
    ed.dispose();
}

#[test]
fn a_working_copy_from_an_earlier_session_is_kept_when_powerpoint_cannot_open_it() {
    let (f, ed) = setup();
    f.st().fresh = false;
    f.st().open_fail = true;
    assert!(ed.edit(DECK).is_err());
    assert_eq!(f.st().discards, 0);
    ed.dispose();
}

#[test]
fn forget_and_dispose_stop_watching_and_drop_pending_versions() {
    let (f, ed) = setup();
    f.st().live = true;
    ed.edit(DECK).unwrap();
    f.save("v2");
    until("pending", || ed.pending(DECK));
    ed.forget(DECK);
    assert!(!ed.pending(DECK));
    assert_eq!(f.st().stopped, 1);
    assert!(!f.st().temps[0].exists());
    ed.dispose();
}

#[test]
fn dispose_removes_the_temporary_files_of_a_pending_version() {
    let (f, ed) = setup();
    f.st().live = true;
    ed.edit(DECK).unwrap();
    f.save("v2");
    until("pending", || ed.pending(DECK));
    assert!(f.st().temps[0].exists());
    ed.dispose();
    assert!(!f.st().temps[0].exists());
    assert_eq!(f.st().stopped, 1);
}

#[test]
fn a_deck_that_was_never_edited_cannot_be_reverted() {
    let (f, ed) = setup();
    f.st().revert_fail = true;
    assert!(ed.revert(DECK).unwrap_err().contains("not been edited"));
    assert!(f.st().exports.is_empty());
    ed.dispose();
}

#[test]
fn revert_puts_the_imported_file_back_and_ends_the_edit_session() {
    let (f, ed) = setup();
    ed.edit(DECK).unwrap();
    fs::write(f.dir.join("source.pptx"), "v2").unwrap();
    ed.revert(DECK).unwrap();
    assert_eq!(f.st().replaced, vec!["v1"]);
    assert_eq!(f.source(), "v1");
    assert_eq!(f.st().stopped, 1);
    assert!(f.st().discards >= 1);
    // a save of the old window afterwards does not undo the revert
    f.st().changed = true;
    settle();
    assert_eq!(f.st().replaced, vec!["v1"]);
    ed.dispose();
}

#[test]
fn revert_while_live_is_pending_and_applies_when_the_deck_leaves_air() {
    let (f, ed) = setup();
    f.st().live = true;
    ed.revert(DECK).unwrap();
    assert!(ed.pending(DECK));
    assert!(f.st().replaced.is_empty());
    f.st().live = false;
    ed.left_air();
    until("replaced", || f.st().replaced == vec!["v1"]);
    ed.dispose();
}

#[test]
fn a_failing_export_during_revert_keeps_the_edited_version_and_the_session() {
    let (f, ed) = setup();
    ed.edit(DECK).unwrap();
    f.st().export_fail = true;
    assert_eq!(
        ed.revert(DECK).unwrap_err(),
        "The imported file could not be restored. The previous version is still used. Try Revert again."
    );
    assert!(f.st().replaced.is_empty());
    assert_eq!(f.st().stopped, 0, "the edit session goes on");
    ed.dispose();
}

#[test]
fn edit_returns_at_once_when_blocked_without_copying_or_watching() {
    let (f, ed) = setup();
    f.st().edit_blocked = Some(EDIT_NEEDS_POWERPOINT);
    assert_eq!(ed.edit(DECK).unwrap_err(), EDIT_NEEDS_POWERPOINT);
    assert_eq!(f.st().begun, 0);
    assert!(f.st().watchers.is_empty());
    assert!(f.st().opened.is_empty());
    assert!(!f.edit_file().exists());
    ed.dispose();
}
