//! The Rust port of `src/shared/playback.ts`.

#![forbid(unsafe_code)]

use crate::js;
use serde_json::Value;

/// Port of `defaultPlayback` (`src/shared/playback.ts:4`).
pub fn default_playback(source: Value, is_static: bool) -> Result<String, String> {
    match source.as_str() {
        Some("pptx") => Ok(if is_static { "vector" } else { "native" }.to_string()),
        Some("pdf") => Ok("vector".to_string()),
        _ => Ok("images".to_string()),
    }
}

/// Port of `playbackOf` (`src/shared/playback.ts:11`).
pub fn playback_of(d: Value) -> Result<String, String> {
    if d.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'playback')".into());
    }
    if js::is_undefined(&d) {
        return Err("TypeError: Cannot read properties of undefined (reading 'playback')".into());
    }
    if let Some(p) = d.get("playback").and_then(Value::as_str)
        && matches!(p, "native" | "vector" | "images")
    {
        return Ok(p.to_string());
    }
    Ok("images".to_string())
}

/// Port of `canNative` (`src/shared/playback.ts:16`).
pub fn can_native(d: Value) -> Result<bool, String> {
    if d.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'source')".into());
    }
    if js::is_undefined(&d) {
        return Err("TypeError: Cannot read properties of undefined (reading 'source')".into());
    }
    Ok(d.get("source").and_then(Value::as_str) == Some("pptx"))
}

/// Port of `isPlayback` (`src/shared/playback.ts:20`).
pub fn is_playback(v: Value) -> Result<bool, String> {
    Ok(matches!(v.as_str(), Some("native" | "vector" | "images")))
}

/// Port of `engineName` (`src/shared/playback.ts:31`).
pub fn engine_name(kind: String) -> Result<String, String> {
    Ok(if kind == "libreoffice" {
        "LibreOffice"
    } else {
        "PowerPoint"
    }
    .to_string())
}
