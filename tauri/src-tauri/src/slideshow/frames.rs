//! The picture of a native slide show for the output windows: the show's parked mirror window is
//! captured (Windows Graphics Capture, no mouse pointer) into JPEG frames, and a small local server
//! hands them to every output window as one MJPEG stream per deck.
//!
//! Never black, never desktop: a deck with no frame yet has no stream URL, so the output layer
//! keeps showing the slide's picture; once frames came, a stalled capture holds the last frame.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// Frames per second at most: a static slide sends nothing, an animation is smooth enough.
const MIN_FRAME_GAP: Duration = Duration::from_millis(33);

/// A still slide sends its frame again this often: a browser shows a multipart image only while
/// parts keep coming.
const KEEP_ALIVE: Duration = Duration::from_millis(250);

#[derive(Default)]
struct Latest {
    seq: u64,
    jpeg: Option<Arc<Vec<u8>>>,
}

struct Slot {
    hwnd: isize,
    stop: Arc<AtomicBool>,
    latest: Arc<Mutex<Latest>>,
    clients: Arc<AtomicUsize>,
    last_active: Arc<Mutex<Instant>>,
}

struct ClientGuard {
    clients: Arc<AtomicUsize>,
    last_active: Arc<Mutex<Instant>>,
}

impl ClientGuard {
    fn acquire(clients: Arc<AtomicUsize>, last_active: Arc<Mutex<Instant>>) -> Self {
        clients.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut t) = last_active.lock() {
            *t = Instant::now();
        }
        Self {
            clients,
            last_active,
        }
    }
}

impl Drop for ClientGuard {
    fn drop(&mut self) {
        if let Ok(mut t) = self.last_active.lock() {
            *t = Instant::now();
        }
        self.clients.fetch_sub(1, Ordering::SeqCst);
    }
}

pub struct FrameHub {
    token: String,
    port: u16,
    slots: Mutex<HashMap<String, Slot>>,
}

fn safe_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

struct SlotHandles {
    latest: Arc<Mutex<Latest>>,
    stop: Arc<AtomicBool>,
    clients: Arc<AtomicUsize>,
    last_active: Arc<Mutex<Instant>>,
}

impl FrameHub {
    /// Starts the local server on a free port of 127.0.0.1. The URL carries a random token, so a
    /// page from the web cannot guess it.
    pub fn start() -> Result<Arc<Self>, String> {
        let listener =
            TcpListener::bind("127.0.0.1:0").map_err(|e| format!("frame server: {e}"))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let hub = Arc::new(Self {
            token: uuid::Uuid::new_v4().simple().to_string(),
            port,
            slots: Mutex::new(HashMap::new()),
        });
        let accept_hub = Arc::clone(&hub);
        thread::Builder::new()
            .name("ppt-frame-server".into())
            .spawn(move || {
                for stream in listener.incoming().flatten() {
                    let hub = Arc::clone(&accept_hub);
                    let _ = thread::Builder::new()
                        .name("ppt-frame-client".into())
                        .spawn(move || hub.serve(stream));
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(hub)
    }

    pub fn url(&self, deck_id: &str) -> String {
        format!(
            "http://127.0.0.1:{}/frames/{}/{deck_id}",
            self.port, self.token
        )
    }

    /// Captures `hwnd` for this deck (a second call for the same window refreshes activity).
    pub fn ensure(&self, deck_id: &str, hwnd: isize) {
        if !safe_id(deck_id) {
            return;
        }
        let Ok(mut slots) = self.slots.lock() else {
            return;
        };
        if let Some(existing) = slots.get(deck_id)
            && existing.hwnd == hwnd
        {
            if let Ok(mut t) = existing.last_active.lock() {
                *t = Instant::now();
            }
            return;
        }
        if let Some(old) = slots.remove(deck_id) {
            old.stop.store(true, Ordering::SeqCst);
        }
        let slot = Slot {
            hwnd,
            stop: Arc::new(AtomicBool::new(false)),
            latest: Arc::new(Mutex::new(Latest::default())),
            clients: Arc::new(AtomicUsize::new(0)),
            last_active: Arc::new(Mutex::new(Instant::now())),
        };
        spawn_capture(hwnd, Arc::clone(&slot.stop), Arc::clone(&slot.latest));
        slots.insert(deck_id.to_string(), slot);
    }

    /// Releases every capture slot that has no connected stream client and has been idle for at
    /// least `idle_for`. Returns how many slots were released.
    pub fn release_idle(&self, idle_for: Duration) -> usize {
        let Ok(mut slots) = self.slots.lock() else {
            return 0;
        };
        let expired: Vec<String> = slots
            .iter()
            .filter_map(|(id, s)| {
                if s.clients.load(Ordering::SeqCst) > 0 {
                    return None;
                }
                let elapsed = s
                    .last_active
                    .lock()
                    .map(|t| t.elapsed())
                    .unwrap_or(Duration::ZERO);
                (elapsed >= idle_for).then(|| id.clone())
            })
            .collect();
        let count = expired.len();
        for id in expired {
            if let Some(old) = slots.remove(&id) {
                old.stop.store(true, Ordering::SeqCst);
            }
        }
        count
    }

    /// Periodically releases idle captures while this hub is alive.
    pub fn start_idle_reaper(self: &Arc<Self>, idle_for: Duration, poll: Duration) {
        let weak = Arc::downgrade(self);
        let _ = thread::Builder::new()
            .name("frame-idle-reaper".into())
            .spawn(move || {
                loop {
                    thread::sleep(poll);
                    let Some(hub) = weak.upgrade() else {
                        return;
                    };
                    hub.release_idle(idle_for);
                }
            });
    }

    /// A capture of this deck runs (an output asked for it).
    pub fn captures(&self, deck_id: &str) -> bool {
        self.slots.lock().is_ok_and(|s| s.contains_key(deck_id))
    }

    /// Waits until the deck has a frame; false when none came in time.
    pub fn wait_frame(&self, deck_id: &str, timeout: Duration) -> bool {
        let end = Instant::now() + timeout;
        loop {
            if self.has_frame(deck_id) {
                return true;
            }
            if Instant::now() >= end {
                return false;
            }
            thread::sleep(Duration::from_millis(25));
        }
    }

    pub fn has_frame(&self, deck_id: &str) -> bool {
        self.latest_of(deck_id)
            .is_some_and(|l| l.lock().is_ok_and(|l| l.jpeg.is_some()))
    }

    /// Stops the capture of this deck (its show closed).
    pub fn release(&self, deck_id: &str) {
        if let Ok(mut slots) = self.slots.lock()
            && let Some(old) = slots.remove(deck_id)
        {
            old.stop.store(true, Ordering::SeqCst);
        }
    }

    pub fn release_all(&self) {
        if let Ok(mut slots) = self.slots.lock() {
            for (_, s) in slots.drain() {
                s.stop.store(true, Ordering::SeqCst);
            }
        }
    }

    fn latest_of(&self, deck_id: &str) -> Option<Arc<Mutex<Latest>>> {
        self.slots
            .lock()
            .ok()
            .and_then(|s| s.get(deck_id).map(|s| Arc::clone(&s.latest)))
    }

    fn slot_handles(&self, deck_id: &str) -> Option<SlotHandles> {
        self.slots.lock().ok().and_then(|s| {
            s.get(deck_id).map(|s| SlotHandles {
                latest: Arc::clone(&s.latest),
                stop: Arc::clone(&s.stop),
                clients: Arc::clone(&s.clients),
                last_active: Arc::clone(&s.last_active),
            })
        })
    }

    fn serve(&self, mut stream: TcpStream) {
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let mut buf = [0u8; 1024];
        let Ok(n) = stream.read(&mut buf) else { return };
        let head = String::from_utf8_lossy(&buf[..n]);
        let path = head
            .lines()
            .next()
            .and_then(|l| l.strip_prefix("GET "))
            .and_then(|l| l.split(' ').next())
            .unwrap_or("");
        // `?n=...` only makes the browser load a fresh stream (a page that came back).
        let path = path.split('?').next().unwrap_or("");
        let mut parts = path.trim_start_matches('/').split('/');
        let (Some("frames"), Some(token), Some(deck), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
            return;
        };
        let Some(SlotHandles {
            latest,
            stop,
            clients,
            last_active,
        }) = self.slot_handles(deck)
        else {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
            return;
        };
        if token != self.token {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
            return;
        }
        let _client = ClientGuard::acquire(clients, last_active);
        let hdr = "HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=frame\r\nCache-Control: no-cache\r\n\r\n";
        // The boundary follows each part at once (a browser shows a part only when the next boundary
        // arrives, and a still slide sends no further frame).
        if stream.write_all(hdr.as_bytes()).is_err() || stream.write_all(b"--frame\r\n").is_err() {
            return;
        }
        let mut sent = 0;
        let mut last_write = Instant::now();
        while !stop.load(Ordering::SeqCst) {
            let stale = last_write.elapsed() >= KEEP_ALIVE;
            let next = latest
                .lock()
                .ok()
                .and_then(|l| (l.seq != sent || stale).then(|| (l.seq, l.jpeg.clone())));
            if let Some((seq, Some(jpg))) = next {
                sent = seq;
                last_write = Instant::now();
                let part = format!(
                    "Content-Type: image/jpeg\r\nContent-Length: {}\r\n\r\n",
                    jpg.len()
                );
                if stream.write_all(part.as_bytes()).is_err()
                    || stream.write_all(&jpg).is_err()
                    || stream.write_all(b"\r\n--frame\r\n").is_err()
                    || stream.flush().is_err()
                {
                    return;
                }
            }
            thread::sleep(Duration::from_millis(16));
        }
    }

    #[cfg(test)]
    fn publish(&self, deck_id: &str, jpeg: Vec<u8>) {
        if let Some(l) = self.latest_of(deck_id)
            && let Ok(mut l) = l.lock()
        {
            l.seq += 1;
            l.jpeg = Some(Arc::new(jpeg));
        }
    }
}

#[cfg(windows)]
fn spawn_capture(hwnd: isize, stop: Arc<AtomicBool>, latest: Arc<Mutex<Latest>>) {
    use crate::capture::win::{WgcSession, encode_bgra_jpeg};
    let _ = thread::Builder::new()
        .name("ppt-capture".into())
        .spawn(move || {
            while !stop.load(Ordering::SeqCst) {
                let mut cap = match WgcSession::start(hwnd) {
                    Ok(c) => c,
                    Err(e) => {
                        eprintln!("[slideshow] capture of window {hwnd}: {e}");
                        thread::sleep(Duration::from_millis(500));
                        continue;
                    }
                };
                let mut last = Instant::now() - MIN_FRAME_GAP;
                while !stop.load(Ordering::SeqCst) {
                    match cap.next_frame(Duration::from_millis(100)) {
                        Ok(Some((w, h, bgra, _))) => {
                            let gap = last.elapsed();
                            if gap < MIN_FRAME_GAP {
                                thread::sleep(MIN_FRAME_GAP - gap);
                            }
                            last = Instant::now();
                            if let Some(jpg) = encode_bgra_jpeg(&bgra, w as u32, h as u32)
                                && let Ok(mut l) = latest.lock()
                            {
                                l.seq += 1;
                                l.jpeg = Some(Arc::new(jpg));
                            }
                        }
                        Ok(None) => {}
                        Err(e) => {
                            eprintln!("[slideshow] capture: {e}");
                            break;
                        }
                    }
                }
            }
        });
}

#[cfg(not(windows))]
fn spawn_capture(_hwnd: isize, _stop: Arc<AtomicBool>, _latest: Arc<Mutex<Latest>>) {}

#[cfg(test)]
mod tests {
    use super::*;

    fn get(url: &str) -> TcpStream {
        let rest = url.strip_prefix("http://").unwrap();
        let (host, path) = rest.split_once('/').unwrap();
        let mut s = TcpStream::connect(host).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        write!(s, "GET /{path} HTTP/1.1\r\nHost: {host}\r\n\r\n").unwrap();
        s
    }

    fn read_some(s: &mut TcpStream, want: usize) -> Vec<u8> {
        let mut out = Vec::new();
        let mut buf = [0u8; 512];
        while out.len() < want {
            match s.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => out.extend_from_slice(&buf[..n]),
            }
        }
        out
    }

    #[test]
    fn serves_the_latest_frame_as_mjpeg_and_ends_on_release() {
        let hub = FrameHub::start().unwrap();
        // A window handle that does not exist: the capture never produces a frame on its own.
        hub.ensure("deck-1", 1);
        assert!(
            !hub.has_frame("deck-1"),
            "no frame, no picture: the layer keeps the poster"
        );
        hub.publish("deck-1", vec![0xff, 0xd8, 1, 2, 3]);
        assert!(hub.wait_frame("deck-1", Duration::from_secs(1)));
        let mut s = get(&hub.url("deck-1"));
        let got = read_some(&mut s, 200);
        let text = String::from_utf8_lossy(&got);
        assert!(text.starts_with("HTTP/1.1 200 OK"));
        assert!(text.contains("multipart/x-mixed-replace"));
        assert!(text.contains("Content-Length: 5"));
        assert!(got.windows(5).any(|w| w == [0xff, 0xd8, 1, 2, 3]));
        hub.release("deck-1");
        assert!(!hub.has_frame("deck-1"));
    }

    #[test]
    fn a_query_string_does_not_change_the_stream() {
        let hub = FrameHub::start().unwrap();
        hub.ensure("deck-1", 1);
        hub.publish("deck-1", vec![0xff, 0xd8, 1]);
        let mut s = get(&format!("{}?n=1", hub.url("deck-1")));
        let got = String::from_utf8_lossy(&read_some(&mut s, 12)).into_owned();
        assert!(got.starts_with("HTTP/1.1 200"), "{got}");
        hub.release("deck-1");
    }

    #[test]
    fn a_wrong_token_or_unknown_deck_is_not_served() {
        let hub = FrameHub::start().unwrap();
        hub.ensure("deck-1", 1);
        for url in [
            format!("http://127.0.0.1:{}/frames/nope/deck-1", hub.port),
            format!("http://127.0.0.1:{}/frames/{}/other", hub.port, hub.token),
        ] {
            let mut s = get(&url);
            let got = String::from_utf8_lossy(&read_some(&mut s, 12)).into_owned();
            assert!(got.starts_with("HTTP/1.1 404"), "{url}: {got}");
        }
    }

    #[test]
    fn ids_with_a_path_in_them_are_refused() {
        assert!(safe_id("1b9d-AA"));
        assert!(!safe_id("../x"));
        assert!(!safe_id(""));
    }

    #[test]
    fn idle_capture_is_released_when_unused_and_kept_while_a_client_streams() {
        let hub = FrameHub::start().unwrap();
        hub.ensure("deck-1", 1);
        hub.publish("deck-1", vec![0xff, 0xd8, 1, 2, 3]);
        // Not idle yet.
        assert_eq!(hub.release_idle(Duration::from_secs(60)), 0);
        assert!(hub.captures("deck-1"));

        // While a client is connected, even a zero idle threshold keeps the capture alive.
        let mut s = get(&hub.url("deck-1"));
        let _ = read_some(&mut s, 64);
        assert_eq!(hub.release_idle(Duration::ZERO), 0);
        assert!(hub.captures("deck-1"));

        // After the client disconnects and the idle window passes, the capture is released.
        drop(s);
        let end = Instant::now() + Duration::from_secs(2);
        while Instant::now() < end {
            if hub.release_idle(Duration::from_millis(20)) == 1 {
                break;
            }
            thread::sleep(Duration::from_millis(20));
        }
        assert!(!hub.captures("deck-1"));

        // Re-ensuring restarts capture cleanly.
        hub.ensure("deck-1", 1);
        assert!(hub.captures("deck-1"));
        hub.release("deck-1");
    }

    /// PowerPoint and web pages both reach the output windows as this stream.
    #[cfg(windows)]
    #[test]
    fn the_stream_ends_on_the_newest_picture() {
        use crate::capture::test_window::TestWindow;
        for (name, window) in [
            ("PowerPoint mirror", TestWindow::powerpoint_mirror()),
            ("web page", TestWindow::web_page()),
        ] {
            let hub = FrameHub::start().unwrap();
            hub.ensure("deck-1", window.hwnd);
            let mut stream = get(&hub.url("deck-1"));
            let seen = Arc::new(Mutex::new(None));
            let sink = Arc::clone(&seen);
            let reader = thread::spawn(move || {
                let mut got = Vec::new();
                let mut buf = [0u8; 8192];
                while let Ok(n @ 1..) = stream.read(&mut buf) {
                    got.extend_from_slice(&buf[..n]);
                    // A browser shows a part once it has the header of the next one.
                    while let Some(end) = find(&got, b"\r\n--frame\r\n")
                        && find(&got[end + 2..], b"\r\n\r\n").is_some()
                    {
                        // The first boundary has no picture before it.
                        if let Some(start) = find(&got[..end], &[0xff, 0xd8]) {
                            let jpg = image::load_from_memory(&got[start..end]).unwrap().to_rgb8();
                            let centre = jpg.get_pixel(jpg.width() / 2, jpg.height() / 2).0[0];
                            *sink.lock().unwrap() = Some(centre);
                        }
                        got.drain(..end + 2);
                    }
                }
            });
            window.assert_newest_picture_wins(name, || *seen.lock().unwrap());
            hub.release("deck-1");
            reader.join().unwrap();
        }
    }

    #[cfg(windows)]
    fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
        haystack.windows(needle.len()).position(|w| w == needle)
    }
}
