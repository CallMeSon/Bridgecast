//! Read-only importer for Electron's Chromium `Local Storage/leveldb` so saved dock layouts and
//! UI preferences (`dock-layouts`, `dock-working`, `theme`, `accent`, `app-tour`, ...) open
//! unchanged when the Tauri app opens an existing Electron data folder.
//!
//! Never modifies or locks Electron's LevelDB: copies the folder to a temporary directory first,
//! reads the keys for `app://bridgecast` (with `file://` fallback), cleans up the temp copy, and
//! returns a small `initialization_script` that populates only keys not already present in Tauri's
//! own WebView2 `localStorage`.

use rusty_leveldb::{DB, LdbIterator, Options};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use uuid::Uuid;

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

/// Builds a one-time `initialization_script` that copies saved layouts and UI preferences into
/// WebView2's `localStorage` without overwriting keys Tauri already saved and without writing any
/// marker file into `data_root`.
///
/// Prefers `<data_root>/tauri-imported-storage.json` (created by `--copy-from-electron`), and
/// falls back to reading `<data_root>/Local Storage/leveldb` read-only when Tauri is explicitly
/// pointed at a copy of an Electron folder.
pub fn migration_init_script(data_root: &Path) -> Option<String> {
    let imported_file = data_root.join(crate::data_safety::IMPORTED_STORAGE_FILE);
    let entries: BTreeMap<String, String> = if imported_file.is_file() {
        fs::read_to_string(&imported_file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    } else {
        read_electron_storage(data_root)
    };
    if entries.is_empty() {
        return None;
    }
    let payload = serde_json::to_string(&entries).ok()?;
    Some(format!(
        "(function(){{try{{if(localStorage.getItem('__bridgecast_tauri_ls_migrated'))return;var d={payload};for(var k in d){{if(localStorage.getItem(k)===null)localStorage.setItem(k,d[k]);}}localStorage.setItem('__bridgecast_tauri_ls_migrated','1');}}catch(_e){{}}}})();"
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
