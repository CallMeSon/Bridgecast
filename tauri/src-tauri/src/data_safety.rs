//! Data-folder isolation, one-time read-only import from Electron Bridgecast, and single-writer
//! OS file locking so Tauri and Electron never write into the same folder at the same time.

use crate::legacy_storage;
use serde::Serialize;
use serde_json::Value;
use std::fs::{self, File, OpenOptions};
use std::path::{Path, PathBuf};

/// Filename of the shared exclusive lock held while Bridgecast is open on a data folder.
/// Matches Chromium/Electron's `ProcessSingleton` lockfile on Windows so Electron and Tauri
/// mutually exclude each other without changing Electron's behaviour.
pub const LOCK_FILE_NAME: &str = "lockfile";

/// Name of the JSON file written inside a Tauri data folder by the explicit one-time copy from
/// Electron, holding the renderer `localStorage` keys extracted read-only from Chromium's LevelDB.
pub const IMPORTED_STORAGE_FILE: &str = "tauri-imported-storage.json";

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct CliOptions {
    pub data_dir: Option<PathBuf>,
    pub copy_from_electron: bool,
    pub electron_dir: Option<PathBuf>,
}

/// Parses Bridgecast Tauri command-line flags (`--data-dir`, `--copy-from-electron`,
/// `--electron-dir`). Unknown flags are ignored so WebView2 / Tauri runtime flags still work.
pub fn parse_cli_args<I, S>(args: I) -> CliOptions
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut opts = CliOptions::default();
    let mut it = args.into_iter().skip(1);
    while let Some(arg) = it.next() {
        let a = arg.as_ref();
        if a == "--copy-from-electron" {
            opts.copy_from_electron = true;
        } else if let Some(val) = a.strip_prefix("--data-dir=") {
            if !val.is_empty() {
                opts.data_dir = Some(PathBuf::from(val));
            }
        } else if a == "--data-dir" {
            if let Some(val) = it.next()
                && !val.as_ref().is_empty()
            {
                opts.data_dir = Some(PathBuf::from(val.as_ref()));
            }
        } else if let Some(val) = a.strip_prefix("--electron-dir=") {
            if !val.is_empty() {
                opts.electron_dir = Some(PathBuf::from(val));
            }
        } else if a == "--electron-dir"
            && let Some(val) = it.next()
            && !val.as_ref().is_empty()
        {
            opts.electron_dir = Some(PathBuf::from(val.as_ref()));
        }
    }
    opts
}

/// Resolves the Tauri data folder.
///
/// By default, Tauri uses its own separate `%APPDATA%\bridgecast-tauri` folder so a dev or test
/// run never touches the installed Electron `%APPDATA%\bridgecast` data. Pointing at another
/// folder requires an explicit CLI flag (`--data-dir`) or environment variable
/// (`BRIDGECAST_TAURI_DATA` / `PPT_SHARE_USER_DATA`).
pub fn resolve_data_root_with<F>(cli: &CliOptions, env_get: F) -> PathBuf
where
    F: Fn(&str) -> Option<String>,
{
    if let Some(dir) = &cli.data_dir
        && !dir.as_os_str().is_empty()
    {
        return dir.clone();
    }
    if let Some(dir) = env_get("BRIDGECAST_TAURI_DATA")
        && !dir.is_empty()
    {
        return PathBuf::from(dir);
    }
    if let Some(dir) = env_get("PPT_SHARE_USER_DATA")
        && !dir.is_empty()
    {
        return PathBuf::from(dir);
    }
    if let Some(appdata) = env_get("APPDATA")
        && !appdata.is_empty()
    {
        return PathBuf::from(appdata).join("bridgecast-tauri");
    }
    std::env::temp_dir().join("bridgecast-tauri-data")
}

pub fn resolve_data_root(cli: &CliOptions) -> PathBuf {
    resolve_data_root_with(cli, |k| std::env::var(k).ok())
}

pub fn default_electron_data_dir_with<F>(env_get: F) -> Option<PathBuf>
where
    F: Fn(&str) -> Option<String>,
{
    let appdata = env_get("APPDATA")?;
    if appdata.is_empty() {
        return None;
    }
    Some(PathBuf::from(appdata).join("bridgecast"))
}

pub fn default_electron_data_dir() -> Option<PathBuf> {
    default_electron_data_dir_with(|k| std::env::var(k).ok())
}

/// Returns true if an existing file is currently held open by another process in a way that
/// blocks exclusive read access. Strictly opens read-only (never creates, writes, or deletes).
fn is_existing_file_locked_readonly(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        match OpenOptions::new().read(true).share_mode(0).open(path) {
            Ok(_f) => false,
            Err(e) => e.raw_os_error() == Some(32) || e.kind() == std::io::ErrorKind::PermissionDenied,
        }
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        false
    }
}

/// Returns true if another Bridgecast process (Electron or Tauri) currently holds an OS lock on
/// `dir`. Never creates or modifies any file in `dir`.
pub fn is_folder_in_use(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    let lockfile = dir.join(LOCK_FILE_NAME);
    if is_existing_file_locked_readonly(&lockfile) {
        return true;
    }
    let leveldb_lock = dir.join("Local Storage").join("leveldb").join("LOCK");
    is_existing_file_locked_readonly(&leveldb_lock)
}

/// Exclusive OS lock guarding a Bridgecast data folder against concurrent writers.
///
/// On Windows, opens `<data_root>/lockfile` with `FILE_SHARE_NONE` and `FILE_FLAG_DELETE_ON_CLOSE`:
/// - If Electron or another Tauri instance already holds `lockfile`, `acquire` fails immediately
///   with a clear error without touching the existing lockfile.
/// - While Tauri holds `lockfile`, another Tauri instance refuses to open the folder AND Electron's
///   own `app.requestSingleInstanceLock()` sees the lock and exits without writing.
/// - On normal exit or crash, the OS releases the handle and deletes `lockfile` automatically.
pub struct DataDirLock {
    _file: File,
    pub path: PathBuf,
}

impl DataDirLock {
    pub fn acquire(data_root: &Path) -> Result<Self, String> {
        let busy_msg = || {
            format!(
                "Cannot open data folder \"{}\": another Bridgecast process is already using it. \
                 Close the other Bridgecast window first, or use a separate folder.",
                data_root.display()
            )
        };

        // Check existing locks read-only before creating anything in `data_root`.
        if is_folder_in_use(data_root) {
            return Err(busy_msg());
        }

        fs::create_dir_all(data_root).map_err(|e| {
            format!(
                "Cannot create data folder \"{}\": {e}",
                data_root.display()
            )
        })?;

        let lock_path = data_root.join(LOCK_FILE_NAME);

        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            const FILE_FLAG_DELETE_ON_CLOSE: u32 = 0x0400_0000;
            match OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .share_mode(0)
                .custom_flags(FILE_FLAG_DELETE_ON_CLOSE)
                .open(&lock_path)
            {
                Ok(file) => Ok(Self {
                    _file: file,
                    path: lock_path,
                }),
                Err(e)
                    if e.raw_os_error() == Some(32)
                        || e.kind() == std::io::ErrorKind::PermissionDenied =>
                {
                    Err(busy_msg())
                }
                Err(e) => Err(format!(
                    "Cannot lock data folder \"{}\": {e}",
                    data_root.display()
                )),
            }
        }

        #[cfg(not(windows))]
        {
            let file = OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(&lock_path)
                .map_err(|e| format!("Cannot lock data folder \"{}\": {e}", data_root.display()))?;
            Ok(Self {
                _file: file,
                path: lock_path,
            })
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ElectronCopyReport {
    pub source: String,
    pub destination: String,
    pub copied_files: usize,
    pub copied_bytes: u64,
    pub imported_storage_keys: usize,
}

fn same_directory(a: &Path, b: &Path) -> bool {
    let ca = fs::canonicalize(a).unwrap_or_else(|_| a.to_path_buf());
    let cb = fs::canonicalize(b).unwrap_or_else(|_| b.to_path_buf());
    #[cfg(windows)]
    {
        ca.to_string_lossy()
            .eq_ignore_ascii_case(&cb.to_string_lossy())
    }
    #[cfg(not(windows))]
    {
        ca == cb
    }
}

/// Events only: a copy writes `events.json` last, so deck folders without it are one that stopped.
/// A list that cannot be read is data too: it can often be repaired by hand.
fn dir_has_bridgecast_data(dir: &Path) -> bool {
    match fs::read_to_string(dir.join("events.json")) {
        Ok(text) => !serde_json::from_str::<Vec<Value>>(&text).is_ok_and(|a| a.is_empty()),
        Err(e) => e.kind() != std::io::ErrorKind::NotFound,
    }
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(usize, u64), String> {
    fs::create_dir_all(dst)
        .map_err(|e| format!("failed to create \"{}\": {e}", dst.display()))?;
    let mut files = 0usize;
    let mut bytes = 0u64;
    let entries = fs::read_dir(src)
        .map_err(|e| format!("failed to read \"{}\": {e}", src.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("failed to read entry in \"{}\": {e}", src.display()))?;
        let from = entry.path();
        let to = dst.join(entry.file_name());
        let ft = entry
            .file_type()
            .map_err(|e| format!("failed to stat \"{}\": {e}", from.display()))?;
        if ft.is_dir() {
            let (sub_f, sub_b) = copy_dir_recursive(&from, &to)?;
            files += sub_f;
            bytes += sub_b;
        } else if ft.is_file() {
            let n = fs::copy(&from, &to)
                .map_err(|e| format!("failed to copy \"{}\" -> \"{}\": {e}", from.display(), to.display()))?;
            files += 1;
            bytes += n;
        }
    }
    Ok((files, bytes))
}

/// Copies Bridgecast events, decks, KV images, settings, and read-only Electron UI storage keys
/// from `src` into an empty, already-locked `dst` folder. Never writes to `src`.
pub fn copy_from_electron_into_locked(src: &Path, dst: &Path) -> Result<ElectronCopyReport, String> {
    if !src.is_dir() {
        return Err(format!(
            "Electron Bridgecast data folder not found at \"{}\".",
            src.display()
        ));
    }
    if same_directory(src, dst) {
        return Err(
            "Source and destination folders are the same; choose a separate Tauri data folder."
                .into(),
        );
    }
    if is_folder_in_use(src) {
        return Err(format!(
            "Cannot copy from \"{}\": Electron Bridgecast is currently running on that folder. \
             Close Electron Bridgecast first so the copy is consistent.",
            src.display()
        ));
    }

    let has_any_source = src.join("events.json").is_file()
        || src.join("settings.json").is_file()
        || src.join("decks").is_dir()
        || src.join("kv").is_dir()
        || src.join("Local Storage").join("leveldb").is_dir();
    if !has_any_source {
        return Err(format!(
            "No Bridgecast data found in \"{}\".",
            src.display()
        ));
    }

    if dir_has_bridgecast_data(dst) {
        return Err(format!(
            "Destination folder \"{}\" already contains Bridgecast events or decks, or an \
             events.json that cannot be read. One-time import only runs into an empty Tauri folder so existing data is never overwritten.",
            dst.display()
        ));
    }

    // The app's own start-up rule: a list it would not start on is not copied. Its text is not
    // shown, it tells the reader to delete the file.
    if crate::library::Library::load_events(src).is_err() {
        return Err(format!(
            "The event list in \"{}\" is damaged and cannot be read. Nothing was copied. Restore \
             events.json from a backup, then copy again.",
            src.display()
        ));
    }

    fs::create_dir_all(dst)
        .map_err(|e| format!("failed to create destination \"{}\": {e}", dst.display()))?;

    let mut copied_files = 0usize;
    let mut copied_bytes = 0u64;

    for dir_name in ["decks", "kv"] {
        let from = src.join(dir_name);
        if from.is_dir() {
            let (f, b) = copy_dir_recursive(&from, &dst.join(dir_name))?;
            copied_files += f;
            copied_bytes += b;
        }
    }

    // Read Electron's Chromium Local Storage strictly read-only (via temp copy) and persist the
    // 13 UI keys as plain JSON inside the Tauri folder so WebView2 applies them once on startup.
    let mut storage_entries = legacy_storage::read_electron_storage(src);
    let imported_storage_keys = storage_entries.len();
    if !storage_entries.is_empty() {
        storage_entries.insert(
            legacy_storage::COPY_ID_KEY.into(),
            uuid::Uuid::new_v4().to_string(),
        );
        let out_path = dst.join(IMPORTED_STORAGE_FILE);
        let text = serde_json::to_string_pretty(&storage_entries)
            .map_err(|e| format!("failed to serialize imported storage: {e}"))?;
        fs::write(&out_path, text)
            .map_err(|e| format!("failed to write {}: {e}", IMPORTED_STORAGE_FILE))?;
    }

    // The events come last and in one step: until then the folder has no events, so a copy that
    // stopped half way (full disk, killed process) leaves nothing broken and can be run again.
    for file_name in ["settings.json", "events.json"] {
        let from = src.join(file_name);
        if from.is_file() {
            let part = dst.join(format!("{file_name}.part"));
            let n = fs::copy(&from, &part)
                .and_then(|n| fs::rename(&part, dst.join(file_name)).map(|()| n))
                .map_err(|e| format!("failed to copy {file_name}: {e}"))?;
            copied_files += 1;
            copied_bytes += n;
        }
    }

    Ok(ElectronCopyReport {
        source: src.display().to_string(),
        destination: dst.display().to_string(),
        copied_files,
        copied_bytes,
        imported_storage_keys,
    })
}

/// Acquires the exclusive lock on `dst` and performs a one-time read-only copy from `src`.
pub fn copy_from_electron(src: &Path, dst: &Path) -> Result<ElectronCopyReport, String> {
    if !src.is_dir() {
        return Err(format!(
            "Electron Bridgecast data folder not found at \"{}\".",
            src.display()
        ));
    }
    if same_directory(src, dst) {
        return Err(
            "Source and destination folders are the same; choose a separate Tauri data folder."
                .into(),
        );
    }
    let _lock = DataDirLock::acquire(dst)?;
    copy_from_electron_into_locked(src, dst)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use uuid::Uuid;

    fn tmp_dir(prefix: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("{prefix}-{}", Uuid::new_v4()));
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn default_folder_is_separate_from_electron() {
        let cli = CliOptions::default();
        let env: HashMap<&str, &str> = HashMap::from([("APPDATA", "C:\\Users\\Test\\AppData\\Roaming")]);
        let resolved = resolve_data_root_with(&cli, |k| env.get(k).map(|s| (*s).to_string()));
        assert_eq!(
            resolved,
            PathBuf::from("C:\\Users\\Test\\AppData\\Roaming").join("bridgecast-tauri")
        );
        let electron = default_electron_data_dir_with(|k| env.get(k).map(|s| (*s).to_string())).unwrap();
        assert_ne!(resolved, electron);
        assert_eq!(
            electron,
            PathBuf::from("C:\\Users\\Test\\AppData\\Roaming").join("bridgecast")
        );
    }

    #[test]
    fn explicit_cli_and_env_override_default_folder() {
        let env: HashMap<&str, &str> = HashMap::from([
            ("APPDATA", "C:\\Users\\Test\\AppData\\Roaming"),
            ("PPT_SHARE_USER_DATA", "D:\\tmp\\e2e-data"),
        ]);
        let cli = parse_cli_args(["bridgecast-tauri.exe"]);
        assert_eq!(
            resolve_data_root_with(&cli, |k| env.get(k).map(|s| (*s).to_string())),
            PathBuf::from("D:\\tmp\\e2e-data")
        );

        let cli2 = parse_cli_args([
            "bridgecast-tauri.exe",
            "--data-dir",
            "D:\\explicit\\folder",
            "--copy-from-electron",
            "--electron-dir=D:\\old\\bridgecast",
        ]);
        assert!(cli2.copy_from_electron);
        assert_eq!(cli2.electron_dir, Some(PathBuf::from("D:\\old\\bridgecast")));
        assert_eq!(
            resolve_data_root_with(&cli2, |k| env.get(k).map(|s| (*s).to_string())),
            PathBuf::from("D:\\explicit\\folder")
        );
    }

    #[test]
    fn exclusive_lock_refuses_second_writer_and_cleans_up_on_drop() {
        let dir = tmp_dir("bc-lock-unit");
        let lock1 = DataDirLock::acquire(&dir).expect("first lock succeeds");
        assert!(is_folder_in_use(&dir));
        let err = DataDirLock::acquire(&dir).err().expect("second lock must fail");
        assert!(err.contains("another Bridgecast process is already using it"));
        drop(lock1);
        assert!(!dir.join(LOCK_FILE_NAME).exists());
        assert!(!is_folder_in_use(&dir));
        let lock2 = DataDirLock::acquire(&dir).expect("re-acquire succeeds after release");
        drop(lock2);
        let _ = fs::remove_dir_all(&dir);
    }

    /// A copy that stopped half way (a full disk, a killed process) can simply be run again.
    #[cfg(windows)]
    #[test]
    fn a_copy_that_stopped_half_way_leaves_no_events_and_can_be_run_again() {
        use std::os::windows::fs::OpenOptionsExt;
        let src = tmp_dir("bc-half-src");
        let dst = tmp_dir("bc-half-dst");
        let events = r#"[{"id":"e1","name":"Show","deckIds":["d1"]}]"#;
        fs::write(src.join("events.json"), events).unwrap();
        fs::create_dir_all(src.join("decks").join("d1")).unwrap();
        let slide = src.join("decks").join("d1").join("001.png");
        fs::write(&slide, b"png").unwrap();
        // nothing else may read the slide, so the copy stops there
        let held = OpenOptions::new().read(true).share_mode(0).open(&slide).unwrap();
        assert!(copy_from_electron(&src, &dst).is_err());
        assert!(!dst.join("events.json").exists(), "no event without its decks");
        drop(held);
        copy_from_electron(&src, &dst).expect("the copy runs again");
        assert_eq!(fs::read_to_string(dst.join("events.json")).unwrap(), events);
        assert_eq!(fs::read(dst.join("decks").join("d1").join("001.png")).unwrap(), b"png");
        let _ = fs::remove_dir_all(&src);
        let _ = fs::remove_dir_all(&dst);
    }

    /// A list the app would not start on must not be copied: the half-made folder would then refuse
    /// the good copy.
    #[test]
    fn a_damaged_source_event_list_is_refused_and_nothing_is_copied() {
        let src = tmp_dir("bc-bad-src");
        fs::create_dir_all(src.join("decks").join("d1")).unwrap();
        fs::write(src.join("decks").join("d1").join("001.png"), b"png").unwrap();
        fs::write(src.join("settings.json"), "{}").unwrap();
        let dst = tmp_dir("bc-bad-dst");
        for text in [r#"[{"id":"e1","name":"Cut off"#, "", "{}"] {
            fs::write(src.join("events.json"), text).unwrap();
            let err = copy_from_electron(&src, &dst).unwrap_err();
            assert_eq!(
                err,
                format!(
                    "The event list in \"{}\" is damaged and cannot be read. Nothing was copied. \
                     Restore events.json from a backup, then copy again.",
                    src.display()
                )
            );
            assert_eq!(fs::read_dir(&dst).unwrap().count(), 0, "{text:?}");
        }
        // restored from a backup, the same folder takes the copy
        fs::write(src.join("events.json"), r#"[{"id":"e1","name":"Show"}]"#).unwrap();
        copy_from_electron(&src, &dst).expect("the good copy runs");
        let _ = fs::remove_dir_all(&src);
        let _ = fs::remove_dir_all(&dst);
    }

    /// A list the app cannot read can often be repaired by hand: the copy must not replace it.
    #[test]
    fn copy_never_replaces_an_event_list_it_cannot_read() {
        let src = tmp_dir("bc-damaged-src");
        fs::write(src.join("events.json"), r#"[{"id":"e1","name":"Electron"}]"#).unwrap();
        for text in [r#"[{"id":"mine","name":"Cut off"#, "", "{}", r#"{"events":[]}"#] {
            let dst = tmp_dir("bc-damaged-dst");
            fs::write(dst.join("events.json"), text).unwrap();
            assert!(copy_from_electron(&src, &dst).is_err(), "{text:?}");
            assert_eq!(fs::read_to_string(dst.join("events.json")).unwrap(), text);
            let _ = fs::remove_dir_all(&dst);
        }
        // a folder by that name cannot be read either
        let dst = tmp_dir("bc-damaged-dir");
        fs::create_dir_all(dst.join("events.json")).unwrap();
        assert!(copy_from_electron(&src, &dst).unwrap_err().contains("cannot be read"));
        let _ = fs::remove_dir_all(&dst);
        // an empty list is an empty folder
        let dst = tmp_dir("bc-empty-dst");
        fs::write(dst.join("events.json"), "[]").unwrap();
        copy_from_electron(&src, &dst).expect("copy into an empty list");
        let _ = fs::remove_dir_all(&dst);
        let _ = fs::remove_dir_all(&src);
    }

    #[test]
    fn one_time_copy_is_readonly_on_source_and_refuses_overwrite_or_same_dir() {
        let src = tmp_dir("bc-copy-src");
        let dst = tmp_dir("bc-copy-dst");

        let events_json = r#"[{"id":"e1","name":"Show","deckIds":["d1"],"sections":[],"createdAt":1,"lastOpened":1,"archived":false}]"#;
        let settings_json = r#"{"autoAdvance":true}"#;
        fs::write(src.join("events.json"), events_json).unwrap();
        fs::write(src.join("settings.json"), settings_json).unwrap();
        fs::create_dir_all(src.join("decks").join("d1")).unwrap();
        fs::write(src.join("decks").join("d1").join("deck.json"), r#"{"id":"d1","name":"Deck"}"#).unwrap();
        fs::write(src.join("decks").join("d1").join("001.png"), b"fake-png").unwrap();

        // Snapshot source entries before copy.
        let src_before: Vec<_> = fs::read_dir(&src).unwrap().map(|e| e.unwrap().file_name()).collect();

        // Same folder must be refused.
        let same_err = copy_from_electron(&src, &src).unwrap_err();
        assert!(same_err.contains("same"));

        // First copy succeeds.
        let report = copy_from_electron(&src, &dst).expect("copy succeeds");
        assert_eq!(report.copied_files, 4);
        assert_eq!(fs::read_to_string(dst.join("events.json")).unwrap(), events_json);
        assert_eq!(fs::read_to_string(dst.join("settings.json")).unwrap(), settings_json);
        assert_eq!(fs::read(dst.join("decks").join("d1").join("001.png")).unwrap(), b"fake-png");

        // Source untouched (no lockfile, no markers, identical file list & bytes).
        let src_after: Vec<_> = fs::read_dir(&src).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(src_before, src_after);
        assert!(!src.join(LOCK_FILE_NAME).exists());
        assert_eq!(fs::read_to_string(src.join("events.json")).unwrap(), events_json);

        // Second copy into non-empty dst must be refused.
        let again_err = copy_from_electron(&src, &dst).unwrap_err();
        assert!(again_err.contains("already contains Bridgecast events or decks"));

        // Locked source must be refused.
        let dst2 = tmp_dir("bc-copy-dst2");
        let _src_lock = DataDirLock::acquire(&src).unwrap();
        let locked_err = copy_from_electron(&src, &dst2).unwrap_err();
        assert!(locked_err.contains("currently running"));
        drop(_src_lock);

        let _ = fs::remove_dir_all(&src);
        let _ = fs::remove_dir_all(&dst);
        let _ = fs::remove_dir_all(&dst2);
    }
}
