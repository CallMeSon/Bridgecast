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

const RENDERER_KEYS: [&str; 13] = [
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

/// Builds a one-time `initialization_script` that copies saved layouts and UI preferences from an
/// existing Electron `<data_root>/Local Storage/leveldb` into WebView2's `localStorage` without
/// overwriting keys Tauri already saved. Returns `None` when nothing needs migration.
pub fn migration_init_script(data_root: &Path) -> Option<String> {
    let marker = data_root.join("tauri-ls-migrated");
    if marker.exists() {
        return None;
    }
    let leveldb_dir = data_root.join("Local Storage").join("leveldb");
    if !leveldb_dir.is_dir() {
        return None;
    }
    let entries = read_electron_leveldb(&leveldb_dir);
    let _ = fs::write(&marker, "");
    if entries.is_empty() {
        return None;
    }
    let payload = serde_json::to_string(&entries).ok()?;
    Some(format!(
        "(function(){{try{{var d={payload};for(var k in d){{if(localStorage.getItem(k)===null)localStorage.setItem(k,d[k]);}}}}catch(_e){{}}}})();"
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
}
