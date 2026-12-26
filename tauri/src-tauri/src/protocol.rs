//! Custom `slide://` URI scheme handler (`http://slide.localhost/...` on Windows WebView2).
//! Serves deck slides, lazy JPEG thumbnails, KV images, PDFs and MP4 videos with strict filename
//! validation (matching `src/main/slide-protocol.ts`) and HTTP byte-range support.

use crate::library::{is_kv_file_name, is_uuid, write_thumbnail};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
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
        _ => "application/octet-stream",
    }
}

fn is_digits_3_to_6(s: &str) -> bool {
    (3..=6).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit())
}

fn is_allowed_deck_file(file: &str) -> bool {
    if file == "source.pdf" {
        return true;
    }
    let Some((stem, ext)) = file.rsplit_once('.') else {
        return false;
    };
    is_digits_3_to_6(stem)
        && matches!(
            ext,
            "png" | "mp4" | "m4v" | "mov" | "webm" | "mkv" | "ogv"
        )
}

fn is_allowed_thumb_file(file: &str) -> Option<String> {
    let stem = file.strip_suffix(".jpg")?;
    is_digits_3_to_6(stem).then(|| format!("{stem}.png"))
}

pub(crate) fn resolve_target(media_root: &Path, path_str: &str) -> Option<PathBuf> {
    let trimmed = path_str.trim_start_matches('/');
    let parts: Vec<&str> = trimmed.split('/').collect();

    // kv/<eventId>/<file>
    if parts.len() == 3 && parts[0] == "kv" {
        let (event_id, file) = (parts[1], parts[2]);
        if !is_uuid(event_id) || !is_kv_file_name(file) {
            return None;
        }
        return Some(media_root.join("kv").join(event_id.to_ascii_lowercase()).join(file));
    }

    // kv/<eventId>/thumbs/<file> (lazy JPEG thumbnail, fallback to full KV)
    if parts.len() == 4 && parts[0] == "kv" && parts[2] == "thumbs" {
        let (event_id, file) = (parts[1], parts[3]);
        if !is_uuid(event_id) || !is_kv_file_name(file) {
            return None;
        }
        let dir = media_root.join("kv").join(event_id.to_ascii_lowercase());
        let full = dir.join(file);
        if !full.is_file() {
            return None;
        }
        let thumb = dir.join("thumbs").join(format!("{file}.jpg"));
        if thumb.is_file() || write_thumbnail(&full, &thumb).is_ok() {
            return Some(thumb);
        }
        return Some(full);
    }

    // <deckId>/thumbs/<n>.jpg (lazy JPEG thumbnail, fallback to <n>.png)
    if parts.len() == 3 && parts[1] == "thumbs" {
        let deck_id = parts[0];
        if !is_uuid(deck_id) {
            return None;
        }
        let slide_file = is_allowed_thumb_file(parts[2])?;
        let dir = media_root.join("decks").join(deck_id.to_ascii_lowercase());
        let full = dir.join(&slide_file);
        if !full.is_file() {
            return None;
        }
        let thumb = dir.join("thumbs").join(parts[2]);
        if thumb.is_file() || write_thumbnail(&full, &thumb).is_ok() {
            return Some(thumb);
        }
        return Some(full);
    }

    // <deckId>/<file>
    if parts.len() == 2 {
        let (deck_id, file) = (parts[0], parts[1]);
        if !is_uuid(deck_id) || !is_allowed_deck_file(file) {
            return None;
        }
        return Some(
            media_root
                .join("decks")
                .join(deck_id.to_ascii_lowercase())
                .join(file),
        );
    }

    None
}

/// No answer to a range is longer: one very large reply can end every later answer from the app when
/// Windows is short of memory (issue #196). The readers ask again for the rest.
const MAX_RANGE: u64 = 2 * 1024 * 1024;

fn parse_range(raw: &str, total: u64) -> Option<(u64, u64)> {
    let spec = raw.strip_prefix("bytes=")?;
    let first = spec.split(',').next()?.trim();
    let (s, e) = first.split_once('-')?;
    if total == 0 {
        return None;
    }
    if s.is_empty() {
        let suffix: u64 = e.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix);
        return Some((start, (total - 1).min(start + MAX_RANGE - 1)));
    }
    let start: u64 = s.parse().ok()?;
    let end: u64 = if e.is_empty() {
        total - 1
    } else {
        e.parse::<u64>().ok()?.min(total - 1)
    };
    if start > end || start >= total {
        return None;
    }
    Some((start, end.min(start + MAX_RANGE - 1)))
}

fn error_response(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(msg.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn open_target(media_root: &Path, path_str: &str) -> Option<(PathBuf, File)> {
    let target = resolve_target(media_root, path_str)?;
    if let Ok(file) = File::open(&target) {
        return Some((target, file));
    }
    // A new page snapshot can remove the thumbnail after it was found: the full picture then.
    let picture = is_allowed_thumb_file(target.file_name()?.to_str()?)?;
    let full = target.parent()?.parent()?.join(picture);
    let file = File::open(&full).ok()?;
    Some((full, file))
}

pub fn handle_slide_request(media_root: &Path, req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let Some((file_path, mut file)) = open_target(media_root, req.uri().path()) else {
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

#[cfg(test)]
mod tests {
    use super::{handle_slide_request, resolve_target};
    use std::path::Path;
    use tauri::http::{Request, header};
    use uuid::Uuid;

    const ID: &str = "3f2b8c1a-9d4e-4f6a-b7c8-0123456789ab";

    #[test]
    fn a_slide_url_reaches_only_its_own_deck_and_listed_names() {
        let root = Path::new("m");
        assert_eq!(
            resolve_target(root, &format!("/{ID}/001.png")),
            Some(root.join("decks").join(ID).join("001.png"))
        );
        for bad in [
            format!("/{ID}/deck.json"),
            format!("/{ID}/original.pptx"),
            format!("/{ID}/../events.json"),
            format!("/{ID}/..%2Fevents.json"),
            format!("/{ID}/..\\001.png"),
            format!("/kv/{ID}/..%5C..%5Cevents.json"),
            format!("/kv/{ID}/..\\..\\events.json"),
            "/../001.png".to_string(),
            "/not-a-deck/001.png".to_string(),
            "/events.json".to_string(),
        ] {
            assert_eq!(resolve_target(root, &bad), None, "{bad}");
        }
    }

    #[test]
    fn probe_race() {
        use std::sync::Arc;
        use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
        let root = std::env::temp_dir().join(format!("bc-race-{}", Uuid::new_v4()));
        let deck = root.join("decks").join(ID);
        std::fs::create_dir_all(&deck).unwrap();
        image::RgbImage::new(1280, 720).save(deck.join("001.png")).unwrap();
        let png = std::fs::read(deck.join("001.png")).unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let replaced = Arc::new(AtomicU32::new(0));
        let writer = {
            let (stop, replaced, deck) = (stop.clone(), replaced.clone(), deck.clone());
            std::thread::spawn(move || {
                while !stop.load(Ordering::Relaxed) {
                    let tmp = deck.join("new.tmp");
                    std::fs::write(&tmp, &png).unwrap();
                    if let Err(e) = std::fs::rename(&tmp, deck.join("001.png")) {
                        println!("RENAME {e:?}");
                    }
                    let _ = std::fs::remove_file(deck.join("thumbs/001.jpg"));
                    replaced.fetch_add(1, Ordering::Relaxed);
                    std::thread::sleep(std::time::Duration::from_millis(3));
                }
            })
        };
        let end = std::time::Instant::now() + std::time::Duration::from_secs(60);
        let (mut asked, mut not_found, mut not_opened, mut new_404) = (0u32, 0u32, 0u32, 0u32);
        let url = format!("/{ID}/thumbs/001.jpg");
        let mut kinds = std::collections::BTreeMap::new();
        while std::time::Instant::now() < end {
            asked += 1;
            // As before the change: found first, opened second.
            match resolve_target(&root, &url) {
                None => not_found += 1,
                Some(p) => {
                    if let Err(e) = std::fs::File::open(&p) {
                        not_opened += 1;
                        *kinds.entry(format!("{:?} {}", e.kind(), p.ends_with("001.jpg"))).or_insert(0) += 1;
                    }
                }
            }
            if super::open_target(&root, &url).is_none() {
                new_404 += 1;
            }
        }
        stop.store(true, Ordering::Relaxed);
        writer.join().unwrap();
        println!("RACE asked {asked} replaced {} | old: not found {not_found}, not opened {not_opened} {kinds:?} | new: 404 {new_404}", replaced.load(Ordering::Relaxed));
        std::fs::remove_dir_all(&root).ok();
    }

    #[cfg(windows)]
    #[test]
    fn a_thumbnail_that_cannot_be_opened_is_answered_with_the_full_picture() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = std::env::temp_dir().join(format!("bc-thumb-gone-{}", Uuid::new_v4()));
        let deck = root.join("decks").join(ID);
        std::fs::create_dir_all(deck.join("thumbs")).unwrap();
        std::fs::write(deck.join("001.png"), b"picture").unwrap();
        std::fs::write(deck.join("thumbs/001.jpg"), b"thumbnail").unwrap();
        // Found, but nobody else may open it: the same as removed between the two steps.
        let held = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(deck.join("thumbs/001.jpg"))
            .unwrap();
        let req = Request::builder()
            .uri(format!("http://slide.localhost/{ID}/thumbs/001.jpg"))
            .body(Vec::new())
            .unwrap();
        let res = handle_slide_request(&root, req);
        assert_eq!(res.body(), b"picture");
        assert_eq!(res.headers()[header::CONTENT_TYPE], "image/png");
        drop(held);
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn no_range_of_a_large_file_is_answered_with_more_than_2_mb() {
        let root = std::env::temp_dir().join(format!("bc-pdf-ranges-{}", Uuid::new_v4()));
        let deck = root.join("decks").join(ID);
        std::fs::create_dir_all(&deck).unwrap();
        std::fs::write(deck.join("source.pdf"), vec![7u8; 5_000_000]).unwrap();
        for (asked, given, len) in [
            ("0-", "0-2097151", 2_097_152),
            ("100-4999999", "100-2097251", 2_097_152),
            ("-4000000", "1000000-3097151", 2_097_152),
            ("4194304-", "4194304-4999999", 805_696),
            ("10-19", "10-19", 10),
        ] {
            let req = Request::builder()
                .uri(format!("http://slide.localhost/{ID}/source.pdf"))
                .header(header::RANGE, format!("bytes={asked}"))
                .body(Vec::new())
                .unwrap();
            let res = handle_slide_request(&root, req);
            let range = format!("bytes {given}/5000000");
            assert_eq!(res.headers()[header::CONTENT_RANGE], range.as_str());
            assert_eq!(res.body().len(), len);
        }
        std::fs::remove_dir_all(&root).ok();
    }
}
