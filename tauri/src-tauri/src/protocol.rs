//! Custom `slide://` URI scheme handler (`http://slide.localhost/...` on Windows WebView2).
//! Serves deck slides, thumbnails, KV images, PDFs and MP4 videos with HTTP byte-range support.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use tauri::http::{HeaderValue, Request, Response, StatusCode, header};

fn mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("pdf") => "application/pdf",
        Some("mp4") | Some("m4v") | Some("mov") => "video/mp4",
        Some("webm") | Some("mkv") => "video/webm",
        Some("ogv") => "video/ogg",
        Some("html") => "text/html; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn safe_join(root: &Path, rel: &str) -> Option<PathBuf> {
    let mut out = root.to_path_buf();
    for seg in rel.trim_start_matches('/').split('/') {
        if seg.is_empty() {
            continue;
        }
        let p = Path::new(seg);
        let mut comps = p.components();
        match (comps.next(), comps.next()) {
            (Some(Component::Normal(c)), None) => out.push(c),
            _ => return None,
        }
    }
    Some(out)
}

fn parse_range(raw: &str, total: u64) -> Option<(u64, u64)> {
    let spec = raw.strip_prefix("bytes=")?;
    let first = spec.split(',').next()?.trim();
    let (s, e) = first.split_once('-')?;
    if total == 0 {
        return None;
    }
    if s.is_empty() {
        let suffix: u64 = e.parse().ok()?;
        let start = total.saturating_sub(suffix);
        return Some((start, total - 1));
    }
    let start: u64 = s.parse().ok()?;
    let end: u64 = if e.is_empty() {
        (start + 2 * 1024 * 1024 - 1).min(total - 1)
    } else {
        e.parse::<u64>().ok()?.min(total - 1)
    };
    if start > end || start >= total {
        return None;
    }
    Some((start, end))
}

fn error_response(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(msg.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn handle_slide_request(media_root: &Path, req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let path_str = req.uri().path();
    let decoded = path_str.replace("%20", " ");
    let trimmed = decoded.trim_start_matches('/');
    let target = if let Some(rest) = trimmed.strip_prefix("kv/") {
        safe_join(&media_root.join("kv"), rest)
    } else {
        safe_join(&media_root.join("decks"), trimmed)
    };
    let Some(file_path) = target else {
        return error_response(StatusCode::FORBIDDEN, "invalid path");
    };
    let Ok(mut file) = File::open(&file_path) else {
        return error_response(StatusCode::NOT_FOUND, "not found");
    };
    let Ok(meta) = file.metadata() else {
        return error_response(StatusCode::INTERNAL_SERVER_ERROR, "metadata error");
    };
    let total = meta.len();
    let mime = mime_for(&file_path);

    if let Some(range_hdr) = req
        .headers()
        .get(header::RANGE)
        .and_then(|h| h.to_str().ok())
    {
        if let Some((start, end)) = parse_range(range_hdr, total) {
            let len = (end - start + 1) as usize;
            if file.seek(SeekFrom::Start(start)).is_err() {
                return error_response(StatusCode::INTERNAL_SERVER_ERROR, "seek failed");
            }
            let mut buf = vec![0u8; len];
            if file.read_exact(&mut buf).is_err() {
                return error_response(StatusCode::INTERNAL_SERVER_ERROR, "read failed");
            }
            let content_range = format!("bytes {start}-{end}/{total}");
            return Response::builder()
                .status(StatusCode::PARTIAL_CONTENT)
                .header(header::CONTENT_TYPE, mime)
                .header(header::ACCEPT_RANGES, "bytes")
                .header(header::CONTENT_RANGE, content_range)
                .header(header::CONTENT_LENGTH, len.to_string())
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .header(
                    header::ACCESS_CONTROL_EXPOSE_HEADERS,
                    HeaderValue::from_static("Content-Range, Accept-Ranges, Content-Length"),
                )
                .body(buf)
                .unwrap_or_else(|_| Response::new(Vec::new()));
        }
        return Response::builder()
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(header::CONTENT_RANGE, format!("bytes */{total}"))
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    let mut buf = Vec::with_capacity(total as usize);
    if file.read_to_end(&mut buf).is_err() {
        return error_response(StatusCode::INTERNAL_SERVER_ERROR, "read failed");
    }
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, buf.len().to_string())
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(buf)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}
