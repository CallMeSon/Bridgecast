//! The Rust port of `src/shared/web.ts`.

#![forbid(unsafe_code)]

use crate::js;
use serde_json::{Value, json};
use url::Url;

const WEB_URL_ERROR: &str = "Enter a web address that starts with https://.";
const WEB_HTTP_WARNING: &str = "This page is not secure (http). Use https if the site supports it.";
const SEARCH_URL: &str = "https://www.google.com/search?q=";
const PAGE_ZOOMS: [f64; 8] = [0.5, 0.75, 0.9, 1.0, 1.1, 1.25, 1.5, 2.0];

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

fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for &b in s.as_bytes() {
        let unescaped = b.is_ascii_alphanumeric()
            || matches!(
                b,
                b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')'
            );
        if unescaped {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn leading_scheme_len(s: &str) -> Option<usize> {
    let b = s.as_bytes();
    if b.is_empty() || !b[0].is_ascii_alphabetic() {
        return None;
    }
    let mut i = 1;
    while i < b.len() {
        let ch = b[i];
        if ch == b':' {
            return Some(i + 1);
        }
        if !(ch.is_ascii_alphanumeric() || matches!(ch, b'+' | b'.' | b'-')) {
            return None;
        }
        i += 1;
    }
    None
}

fn strip_ascii_scheme_slashes(s: &str) -> &str {
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() && b[i].is_ascii_alphabetic() {
        i += 1;
    }
    if i > 0 && b[i..].starts_with(b"://") {
        &s[i + 3..]
    } else {
        s
    }
}

/// Port of `sanitizeWebUrl` (`src/shared/web.ts:15`).
pub fn sanitize_web_url(input: String) -> Result<Value, String> {
    let text = input.trim_matches(is_js_space);
    if text.is_empty() {
        return Ok(json!({ "error": WEB_URL_ERROR }));
    }
    let has_scheme = match leading_scheme_len(text) {
        Some(len) => {
            let rest = &text[len..];
            rest.starts_with("//") || !rest.as_bytes().first().is_some_and(u8::is_ascii_digit)
        }
        None => false,
    };
    if !has_scheme
        && (text.chars().any(is_js_space) || !text.contains(['.', ':', '/']))
        && !text.eq_ignore_ascii_case("localhost")
    {
        return Ok(json!({ "url": format!("{SEARCH_URL}{}", encode_uri_component(text)) }));
    }
    let with_scheme = if has_scheme {
        text.to_string()
    } else {
        format!("https://{text}")
    };
    let Ok(parsed) = Url::parse(&with_scheme) else {
        return Ok(json!({ "error": WEB_URL_ERROR }));
    };
    let proto = parsed.scheme();
    if proto != "https" && proto != "http" {
        return Ok(json!({ "error": WEB_URL_ERROR }));
    }
    let host_part = strip_ascii_scheme_slashes(text)
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("");
    if parsed.host_str().unwrap_or("").is_empty() || host_part.chars().any(is_js_space) {
        return Ok(json!({ "error": WEB_URL_ERROR }));
    }
    if proto == "http" {
        return Ok(json!({ "url": parsed.as_str(), "warning": WEB_HTTP_WARNING }));
    }
    Ok(json!({ "url": parsed.as_str() }))
}

/// Port of `webDomain` (`src/shared/web.ts:46`).
pub fn web_domain(url: String) -> Result<String, String> {
    let Ok(parsed) = Url::parse(&url) else {
        return Ok(url);
    };
    let host = parsed.host_str().unwrap_or("");
    if host.len() >= 4 && host.as_bytes()[..4].eq_ignore_ascii_case(b"www.") {
        Ok(host[4..].to_string())
    } else {
        Ok(host.to_string())
    }
}

/// Port of `captureWarningText` (`src/shared/web.ts:88`).
pub fn capture_warning_text(output: String, kind: Option<String>) -> Result<String, String> {
    let where_str = if output == "hdmi" { "HDMI" } else { "OMT" };
    if kind.as_deref() == Some("slides") {
        Ok(format!(
            "The slide show cannot be shown on {where_str}. It shows still slides."
        ))
    } else {
        Ok(format!(
            "The web page cannot be shown on {where_str}. It shows the last snapshot."
        ))
    }
}

/// Port of `isPageZoom` (`src/shared/web.ts:117`).
pub fn is_page_zoom(v: Value) -> Result<bool, String> {
    let Some(n) = js::as_number(&v) else {
        return Ok(false);
    };
    Ok(PAGE_ZOOMS.contains(&n))
}
