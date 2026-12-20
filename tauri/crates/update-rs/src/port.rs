//! The Rust port of `src/shared/update.ts`.

#![forbid(unsafe_code)]

use crate::js;
use regex::Regex;
use serde_json::{Value, json};
use std::sync::OnceLock;

const MAX_SAFE_INT: u64 = 9_007_199_254_740_991;

fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{000B}' | '\u{000C}' | '\r' | ' ' | '\u{00A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}

fn js_truthy(v: Option<&Value>) -> bool {
    let Some(v) = v else {
        return false;
    };
    if js::is_undefined(v) {
        return false;
    }
    if let Some(n) = js::as_number(v) {
        return n != 0.0 && !n.is_nan();
    }
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

struct ParsedVersion {
    numbers: [u64; 3],
    prerelease: Option<Vec<String>>,
}

fn parse_version(input: &str) -> Option<ParsedVersion> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(
            r"(?-u)^v?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$",
        )
        .ok()
    });
    let caps = re.as_ref()?.captures(input)?;
    let mut numbers = [0u64; 3];
    for (i, slot) in numbers.iter_mut().enumerate() {
        let n: u64 = caps.get(i + 1)?.as_str().parse().ok()?;
        if n > MAX_SAFE_INT {
            return None;
        }
        *slot = n;
    }
    let prerelease = caps.get(4).map(|m| {
        m.as_str()
            .split('.')
            .map(ToString::to_string)
            .collect::<Vec<_>>()
    });
    if let Some(parts) = &prerelease
        && parts
            .iter()
            .any(|p| p.len() > 1 && p.starts_with('0') && p.bytes().all(|b| b.is_ascii_digit()))
    {
        return None;
    }
    Some(ParsedVersion {
        numbers,
        prerelease,
    })
}

fn compare_prerelease(a: Option<&[String]>, b: Option<&[String]>) -> i32 {
    let (a, b) = match (a, b) {
        (None, None) => return 0,
        (None, Some(_)) => return 1,
        (Some(_), None) => return -1,
        (Some(a), Some(b)) => (a, b),
    };
    let len = a.len().max(b.len());
    for i in 0..len {
        let (Some(pa), Some(pb)) = (a.get(i), b.get(i)) else {
            return if a.get(i).is_none() { -1 } else { 1 };
        };
        if pa == pb {
            continue;
        }
        let a_num = !pa.is_empty() && pa.bytes().all(|x| x.is_ascii_digit());
        let b_num = !pb.is_empty() && pb.bytes().all(|x| x.is_ascii_digit());
        if a_num && b_num {
            let na: f64 = pa.parse().unwrap_or(f64::INFINITY);
            let nb: f64 = pb.parse().unwrap_or(f64::INFINITY);
            return if na < nb {
                -1
            } else if na > nb {
                1
            } else {
                0
            };
        }
        if a_num != b_num {
            return if a_num { -1 } else { 1 };
        }
        return if pa < pb { -1 } else { 1 };
    }
    0
}

fn is_newer_str(candidate: &str, current: &str) -> bool {
    let (Some(next), Some(installed)) = (parse_version(candidate), parse_version(current)) else {
        return false;
    };
    for i in 0..3 {
        if next.numbers[i] != installed.numbers[i] {
            return next.numbers[i] > installed.numbers[i];
        }
    }
    compare_prerelease(next.prerelease.as_deref(), installed.prerelease.as_deref()) > 0
}

/// Port of `updateNotes` (`src/shared/update.ts:18`).
pub fn update_notes(status: Value) -> Result<String, String> {
    if !status.is_object() || js::is_undefined(&status) || js::as_number(&status).is_some() {
        let repr = if status.is_null() {
            "null".to_string()
        } else if js::is_undefined(&status) {
            "undefined".to_string()
        } else if let Some(n) = js::as_number(&status) {
            js::number_to_string(n)
        } else if let Some(b) = status.as_bool() {
            b.to_string()
        } else if let Some(s) = status.as_str() {
            s.to_string()
        } else {
            status.to_string()
        };
        if !status.is_array() {
            return Err(format!(
                "TypeError: Cannot use 'in' operator to search for 'notes' in {repr}"
            ));
        }
    }
    let Some(obj) = status.as_object() else {
        return Ok(String::new());
    };
    let Some(val) = obj.get("notes") else {
        return Ok(String::new());
    };
    if val.is_null() || js::is_undefined(val) {
        return Ok(String::new());
    }
    Ok(val.as_str().map(ToString::to_string).unwrap_or_else(|| {
        if let Some(n) = js::as_number(val) {
            js::number_to_string(n)
        } else if let Some(b) = val.as_bool() {
            b.to_string()
        } else {
            val.to_string()
        }
    }))
}

/// Port of `isUpdateSupported` (`src/shared/update.ts:22`).
pub fn is_update_supported(status: Value) -> Result<bool, String> {
    if status.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'kind')".into());
    }
    if js::is_undefined(&status) {
        return Err("TypeError: Cannot read properties of undefined (reading 'kind')".into());
    }
    Ok(status.get("kind").and_then(Value::as_str) != Some("unsupported"))
}

/// Port of `isNewerVersion` (`src/shared/update.ts:65`).
pub fn is_newer_version(candidate: String, current: String) -> Result<bool, String> {
    Ok(is_newer_str(&candidate, &current))
}

/// Port of `isPrerelease` (`src/shared/update.ts:76`).
pub fn is_prerelease(version: String) -> Result<bool, String> {
    Ok(parse_version(&version).is_some_and(|p| p.prerelease.is_some()))
}

fn collapse_js_ws(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_ws = false;
    for c in s.chars() {
        if is_js_space(c) {
            if !in_ws {
                out.push(' ');
                in_ws = true;
            }
        } else {
            out.push(c);
            in_ws = false;
        }
    }
    js_trim(&out).to_string()
}

/// Port of `releaseNotesText` (`src/shared/update.ts:94`).
pub fn release_notes_text(notes: String) -> Result<String, String> {
    static HAS_TAG: OnceLock<Regex> = OnceLock::new();
    static RE_CRLF: OnceLock<Regex> = OnceLock::new();
    static RE_H: OnceLock<Regex> = OnceLock::new();
    static RE_LI: OnceLock<Regex> = OnceLock::new();
    static RE_BLOCK: OnceLock<Regex> = OnceLock::new();
    static RE_TAG: OnceLock<Regex> = OnceLock::new();
    static RE_ENT: OnceLock<Regex> = OnceLock::new();

    let has_tag = HAS_TAG.get_or_init(|| Regex::new(r"<[A-Za-z][^>]*>").unwrap());
    if !has_tag.is_match(&notes) {
        return Ok(notes);
    }
    let s = RE_CRLF
        .get_or_init(|| Regex::new(r"\r?\n").unwrap())
        .replace_all(&notes, " ");
    let s = RE_H
        .get_or_init(|| Regex::new(r"<[Hh][1-6][^>]*>").unwrap())
        .replace_all(&s, "\n### ");
    let s = RE_LI
        .get_or_init(|| Regex::new(r"<[Ll][Ii][^>]*>").unwrap())
        .replace_all(&s, "\n- ");
    let s = RE_BLOCK
        .get_or_init(|| Regex::new(r"</(?:[Hh][1-6]|[Pp]|[Ll][Ii]|[Uu][Ll]|[Oo][Ll]|[Dd][Ii][Vv])>|<[Bb][Rr]\s*/?>|<[Pp][^>]*>").unwrap())
        .replace_all(&s, "\n");
    let s = RE_TAG
        .get_or_init(|| Regex::new(r"<[^>]+>").unwrap())
        .replace_all(&s, "");
    let s = RE_ENT
        .get_or_init(|| Regex::new(r"&(?:amp|lt|gt|quot|#39|nbsp);").unwrap())
        .replace_all(&s, |caps: &regex::Captures| -> String {
            match &caps[0] {
                "&amp;" => "&",
                "&lt;" => "<",
                "&gt;" => ">",
                "&quot;" => "\"",
                "&#39;" => "'",
                "&nbsp;" => " ",
                other => other,
            }
            .to_string()
        });
    let lines: Vec<String> = s
        .split('\n')
        .map(collapse_js_ws)
        .filter(|l| !l.is_empty())
        .collect();
    Ok(lines.join("\n"))
}

fn plain_text(text: &str) -> String {
    let cleaned = text.replace("**", "").replace('`', "");
    js_trim(&cleaned).to_string()
}

/// Port of `releaseNotesLines` (`src/shared/update.ts:115`).
pub fn release_notes_lines(markdown: String) -> Result<Vec<Value>, String> {
    let mut lines: Vec<(&'static str, String)> = Vec::new();
    for raw in markdown
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
    {
        if js_trim(raw).is_empty() {
            continue;
        }
        let after_ws = raw.trim_start_matches(is_js_space);
        let leading_ws = raw.len() != after_ws.len();
        if let Some(rest) = after_ws.strip_prefix('#') {
            let after_hashes = rest.trim_start_matches('#');
            let after_space = after_hashes.trim_start_matches(is_js_space);
            if after_space.len() < after_hashes.len() {
                lines.push(("heading", plain_text(after_space)));
                continue;
            }
        }
        if let Some(first) = after_ws.chars().next()
            && (first == '-' || first == '*')
        {
            let rest = &after_ws[1..];
            let after_space = rest.trim_start_matches(is_js_space);
            if after_space.len() < rest.len() {
                lines.push(("bullet", plain_text(after_space)));
                continue;
            }
        }
        if leading_ws
            && let Some(last) = lines.last_mut()
            && last.0 == "bullet"
        {
            let joined = format!("{} {}", last.1, js_trim(raw));
            last.1 = plain_text(&joined);
            continue;
        }
        lines.push(("paragraph", plain_text(raw)));
    }
    Ok(lines
        .into_iter()
        .map(|(k, t)| json!({ "kind": k, "text": t }))
        .collect())
}

/// Port of `canInstallNow` (`src/shared/update.ts:139`).
pub fn can_install_now(state: Value) -> Result<bool, String> {
    if state.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'shown')".into());
    }
    if js::is_undefined(&state) {
        return Err("TypeError: Cannot read properties of undefined (reading 'shown')".into());
    }
    let shown_null = matches!(state.get("shown"), Some(Value::Null));
    Ok(shown_null && !js_truthy(state.get("kv")))
}

/// Port of `sanitizeUpdates` (`src/shared/update.ts:143`).
pub fn sanitize_updates(raw: Value) -> Result<Value, String> {
    let skipped = if raw.is_object() && !js::is_undefined(&raw) && js::as_number(&raw).is_none() {
        raw.get("skippedVersion")
            .and_then(Value::as_str)
            .map(|s| Value::String(s.to_string()))
            .unwrap_or(Value::Null)
    } else {
        Value::Null
    };
    Ok(json!({ "skippedVersion": skipped }))
}

/// Port of `newestReleaseFor` (`src/shared/update.ts:176`).
pub fn newest_release_for(releases: Vec<Value>, platform: String) -> Result<Option<Value>, String> {
    let feed = match platform.as_str() {
        "win" => Some("latest.yml"),
        "linux" => Some("latest-linux.yml"),
        _ => None,
    };
    let mut best: Option<(String, Value)> = None;
    for release in releases {
        if release.is_null() {
            return Err("TypeError: Cannot read properties of null (reading 'draft')".into());
        }
        if js::is_undefined(&release) {
            return Err("TypeError: Cannot read properties of undefined (reading 'draft')".into());
        }
        if js_truthy(release.get("draft")) || js_truthy(release.get("prerelease")) {
            continue;
        }
        let tag_str = release.get("tag").and_then(Value::as_str).unwrap_or("");
        if parse_version(tag_str).is_some_and(|p| p.prerelease.is_some()) {
            continue;
        }
        let assets = match release.get("assets") {
            None => {
                return Err(
                    "TypeError: Cannot read properties of undefined (reading 'includes')".into(),
                );
            }
            Some(v) if js::is_undefined(v) => {
                return Err(
                    "TypeError: Cannot read properties of undefined (reading 'includes')".into(),
                );
            }
            Some(Value::Null) => {
                return Err(
                    "TypeError: Cannot read properties of null (reading 'includes')".into(),
                );
            }
            Some(v) => v,
        };
        let has_feed = match (assets.as_array(), feed) {
            (Some(arr), Some(f)) => arr.iter().any(|a| a.as_str() == Some(f)),
            (Some(arr), None) => arr.iter().any(js::is_undefined),
            (None, _) => {
                return Err("TypeError: release.assets.includes is not a function".into());
            }
        };
        if !has_feed {
            continue;
        }
        if parse_version(tag_str).is_none() {
            continue;
        }
        let take = match &best {
            None => true,
            Some((best_tag, _)) => is_newer_str(tag_str, best_tag),
        };
        if take {
            best = Some((tag_str.to_string(), release));
        }
    }
    Ok(best.map(|(_, v)| v))
}
