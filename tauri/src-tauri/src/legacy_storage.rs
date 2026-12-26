//! Read-only importer for Electron's Chromium `Local Storage/leveldb` so saved dock layouts and
//! UI preferences (`dock-layouts`, `dock-working`, `theme`, `accent`, `app-tour`, ...) open
//! unchanged when the Tauri app opens an existing Electron data folder.
//!
//! Never modifies or locks Electron's LevelDB: copies the folder to a temporary directory first,
//! reads the keys for `app://bridgecast` (with `file://` fallback), cleans up the temp copy, and
//! returns a small `initialization_script` that writes them into Tauri's own WebView2
//! `localStorage` once for each copy.

use rusty_leveldb::{DB, LdbIterator, Options};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use uuid::Uuid;

/// The entry of the imported file that names the copy which wrote it. It is not a setting: it never
/// goes into the page's storage.
pub const COPY_ID_KEY: &str = "copy-id";

const RENDERER_KEYS: [&str; 16] = [
    "dock-layouts",
    "dock-working",
    "dock-layouts.bak",
    "theme",
    "accent",
    "accent-custom",
    "reduce-motion",
    "app-tour",
    "home-view",
    "home-guide",
    "prepare-view",
    "panel-layout",
    "panel-tab",
    "single-key-shortcuts",
    "panel-style",
    "decks-view",
];

fn decode_chromium_str(bytes: &[u8]) -> Option<String> {
    let (&tag, rest) = bytes.split_first()?;
    match tag {
        1 => Some(rest.iter().map(|&b| b as char).collect()),
        0 => {
            if !rest.len().is_multiple_of(2) {
                return None;
            }
            let units: Vec<u16> = rest
                .chunks_exact(2)
                .map(|c| u16::from_le_bytes([c[0], c[1]]))
                .collect();
            String::from_utf16(&units).ok()
        }
        _ => None,
    }
}

fn parse_ls_key(raw: &[u8]) -> Option<(String, String)> {
    // Chromium LevelDB LocalStorage key format: `_<origin>\0<0|1><key_bytes>`
    if raw.first() != Some(&b'_') {
        return None;
    }
    let nul = raw[1..].iter().position(|&b| b == 0)?;
    let origin = std::str::from_utf8(&raw[1..1 + nul]).ok()?.to_string();
    let key = decode_chromium_str(&raw[1 + nul + 1..])?;
    Some((origin, key))
}

fn read_electron_leveldb(leveldb_dir: &Path) -> BTreeMap<String, String> {
    let mut app_origin = BTreeMap::new();
    let mut file_origin = BTreeMap::new();
    if !leveldb_dir.is_dir() {
        return app_origin;
    }
    let tmp = std::env::temp_dir().join(format!("bridgecast-ls-import-{}", Uuid::new_v4()));
    if fs::create_dir_all(&tmp).is_err() {
        return app_origin;
    }
    let copy_ok = fs::read_dir(leveldb_dir).ok().map(|entries| {
        for entry in entries.flatten() {
            let name = entry.file_name();
            if name.to_str() == Some("LOCK") {
                continue;
            }
            let src = entry.path();
            if src.is_file() {
                let _ = fs::copy(&src, tmp.join(&name));
            }
        }
    });
    if copy_ok.is_some() {
        let mut opts = Options::default();
        opts.create_if_missing = false;
        if let Ok(mut db) = DB::open(&tmp, opts)
            && let Ok(mut iter) = db.new_iter()
        {
            let mut k = Vec::new();
            let mut v = Vec::new();
            while iter.advance() {
                if !iter.current(&mut k, &mut v) {
                    break;
                }
                if let Some((origin, key)) = parse_ls_key(&k)
                    && RENDERER_KEYS.contains(&key.as_str())
                    && let Some(val) = decode_chromium_str(&v)
                {
                    if origin == "app://bridgecast" {
                        app_origin.insert(key, val);
                    } else if origin == "file://" {
                        file_origin.insert(key, val);
                    }
                }
            }
        }
    }
    let _ = fs::remove_dir_all(&tmp);
    for (k, v) in file_origin {
        app_origin.entry(k).or_insert(v);
    }
    app_origin
}

/// Reads saved dock layouts and UI preferences from `<data_root>/Local Storage/leveldb` strictly
/// read-only (copies LevelDB files to a temp dir first, skips `LOCK`, cleans up the temp copy).
pub fn read_electron_storage(data_root: &Path) -> BTreeMap<String, String> {
    let leveldb_dir = data_root.join("Local Storage").join("leveldb");
    read_electron_leveldb(&leveldb_dir)
}

/// Builds an `initialization_script` that writes saved layouts and UI preferences over those in
/// WebView2's `localStorage`, once for each copy, without writing any marker file into `data_root`.
/// The page keeps the copy's id, so later changes made in Tauri stay.
///
/// Prefers `<data_root>/tauri-imported-storage.json` (created by `--copy-from-electron`), and
/// falls back to reading `<data_root>/Local Storage/leveldb` read-only when Tauri is explicitly
/// pointed at a copy of an Electron folder.
pub fn migration_init_script(data_root: &Path) -> Option<String> {
    let imported_file = data_root.join(crate::data_safety::IMPORTED_STORAGE_FILE);
    let mut entries: BTreeMap<String, String> = if imported_file.is_file() {
        fs::read_to_string(&imported_file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    } else {
        read_electron_storage(data_root)
    };
    // A file of an earlier build has no id, and that build's script kept `1`.
    let id = entries.remove(COPY_ID_KEY).unwrap_or_else(|| "1".into());
    if entries.is_empty() {
        return None;
    }
    let id = serde_json::to_string(&id).ok()?;
    let payload = serde_json::to_string(&entries).ok()?;
    Some(format!(
        "(function(){{try{{var m='__bridgecast_tauri_ls_migrated',id={id};if(localStorage.getItem(m)===id)return;var d={payload};for(var k in d)localStorage.setItem(k,d[k]);localStorage.setItem(m,id);}}catch(_e){{}}}})();"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_latin1_and_utf16_chromium_entries() {
        let mut raw_k = b"_app://bridgecast\x00\x01dock-working".to_vec();
        let (origin, key) = parse_ls_key(&raw_k).unwrap();
        assert_eq!(origin, "app://bridgecast");
        assert_eq!(key, "dock-working");
        assert_eq!(decode_chromium_str(b"\x01dark").as_deref(), Some("dark"));
        // UTF-16LE "hi"
        let utf16 = vec![0u8, b'h', 0, b'i', 0];
        assert_eq!(decode_chromium_str(&utf16).as_deref(), Some("hi"));
        raw_k[0] = b'x';
        assert!(parse_ls_key(&raw_k).is_none());
    }

    #[test]
    fn migration_script_reads_imported_json_without_writing_marker_file() {
        let dir = std::env::temp_dir().join(format!("bc-ls-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join(crate::data_safety::IMPORTED_STORAGE_FILE),
            r#"{"theme":"light","app-tour":"done"}"#,
        )
        .unwrap();
        let script = migration_init_script(&dir).expect("script generated");
        assert!(script.contains("__bridgecast_tauri_ls_migrated"));
        assert!(script.contains("app-tour"));
        assert!(!dir.join("tauri-ls-migrated").exists());
        let entries: Vec<_> = fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(entries.len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    const MARKER: &str = "__bridgecast_tauri_ls_migrated";

    type Page = BTreeMap<String, String>;

    fn page(entries: &[(&str, &str)]) -> Page {
        entries
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    /// Runs the start-up script on a page's storage, as each load of the console does.
    fn start(data_root: &Path, stored: &mut Page) {
        let script = migration_init_script(data_root).expect("script generated");
        let program = format!(
            "const s=new Map(Object.entries({}));globalThis.localStorage={{getItem:k=>s.has(k)?s.get(k):null,setItem:(k,v)=>s.set(k,String(v))}};{script}process.stdout.write(JSON.stringify(Object.fromEntries(s)))",
            serde_json::to_string(stored).unwrap()
        );
        let out = std::process::Command::new("node")
            .args(["-e", &program])
            .output()
            .expect("node runs");
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        *stored = serde_json::from_slice(&out.stdout).unwrap();
    }

    fn folder_with_import(text: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("bc-ls-start-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(crate::data_safety::IMPORTED_STORAGE_FILE), text).unwrap();
        dir
    }

    #[test]
    fn a_copy_made_after_the_app_was_opened_replaces_what_it_saved() {
        let root = std::env::temp_dir().join(format!("bc-ls-copy-{}", Uuid::new_v4()));
        let (src, dst) = (root.join("electron"), root.join("tauri"));
        let level = src.join("Local Storage").join("leveldb");
        fs::create_dir_all(&level).unwrap();
        let mut db = DB::open(&level, Options::default()).unwrap();
        db.put(b"_app://bridgecast\0\x01dock-working", b"\x01popped out")
            .unwrap();
        db.close().unwrap();
        drop(db);
        crate::data_safety::copy_from_electron(&src, &dst).expect("copy succeeds");
        // what the app had saved when it was opened before the copy
        let mut stored = page(&[("dock-working", "docked"), ("theme", "light")]);
        start(&dst, &mut stored);
        assert_eq!(stored["dock-working"], "popped out");
        assert_eq!(stored["theme"], "light", "a value the old app never saved stays");
        assert!(!stored.contains_key(COPY_ID_KEY), "the id is not a setting");
        let id = stored[MARKER].clone();
        assert!(Uuid::parse_str(&id).is_ok(), "{id}");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_layout_changed_after_the_copy_survives_every_restart() {
        let dir = folder_with_import(r#"{"dock-working":"old","copy-id":"first"}"#);
        let mut stored = Page::new();
        start(&dir, &mut stored);
        assert_eq!(stored, page(&[("dock-working", "old"), (MARKER, "first")]));
        stored.insert("dock-working".into(), "changed".into());
        // the same id twice more
        start(&dir, &mut stored);
        start(&dir, &mut stored);
        assert_eq!(stored["dock-working"], "changed");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_without_an_id_leaves_an_already_copied_folder_alone() {
        let dir = folder_with_import(r#"{"dock-working":"old"}"#);
        // the earlier build applied it and kept `1`
        let mut stored = page(&[("dock-working", "changed"), (MARKER, "1")]);
        start(&dir, &mut stored);
        assert_eq!(stored["dock-working"], "changed");
        // copied by the earlier build, not opened yet
        let mut fresh = Page::new();
        start(&dir, &mut fresh);
        assert_eq!(fresh, page(&[("dock-working", "old"), (MARKER, "1")]));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn copies_every_preference_the_console_keeps() {
        let dir = std::env::temp_dir().join(format!("bc-ls-db-{}", Uuid::new_v4()));
        let level = dir.join("Local Storage").join("leveldb");
        fs::create_dir_all(&level).unwrap();
        // src/renderer: home.ts, theme.ts, components/decks-view.ts
        let kept = ["single-key-shortcuts", "panel-style", "decks-view"];
        let mut db = DB::open(&level, Options::default()).unwrap();
        for key in kept {
            db.put(format!("_app://bridgecast\0\x01{key}").as_bytes(), b"\x01x")
                .unwrap();
        }
        db.close().unwrap();
        drop(db);
        let read = read_electron_storage(&dir);
        let _ = fs::remove_dir_all(&dir);
        for key in kept {
            assert_eq!(read.get(key).map(String::as_str), Some("x"), "{key}");
        }
    }
}
