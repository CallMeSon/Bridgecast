//! Target 2: Frame pacing & multi-window picture delivery.
//!
//! Mirrors the hot paths of `tauri/src-tauri/src/net/clock.rs` (absolute due times, latest-wins
//! `FrameClock`, `MAX_LATE_FRAMES = 2`) and `tauri/src-tauri/src/slideshow/frames.rs`
//! (3-place triple buffer shared in memory, `PostWebMessageAsString` per viewer,
//! `MIN_FRAME_GAP = 16.667 ms`, `ANSWER_LIMIT = 250 ms`, `free_place`).
//!
//! Simulated clock: virtual time advances by one frame period per tick; the real per-tick work
//! (source fill, shared-memory copy, viewer notification encoding, atomic acknowledgement) is
//! executed on this machine and timed with `Instant`. No WGC or WebView2 calls are made.

use serde::Serialize;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;
use std::time::Instant;

use crate::stats::{Stats, black_box_u64, hash_utf16};

const MIN_FRAME_GAP_US: u128 = 16_667;
const ANSWER_LIMIT_US: u128 = 250_000;
const PLACES: usize = 3;
const MAX_LATE_FRAMES: u128 = 2;
const SIM_SECONDS: u128 = 10;
/// A new WGC picture every 2nd tick; the other ticks repeat the last frame (static slide path).
const CAPTURE_EVERY: u64 = 2;
/// A slow viewer acknowledges two ticks late, exercising triple-buffer back-pressure.
const SLOW_VIEWER_ACK_TICKS: u64 = 2;

#[derive(Clone, Debug)]
pub struct BaselineFrame {
    pub width: u32,
    pub height: u32,
    pub data: Arc<Vec<u8>>,
}

/// Literal mirror of `net::clock::FrameClock` (including both `Arc` clones per tick).
pub struct BaselineFrameClock {
    period_us: u128,
    slot: Option<BaselineFrame>,
    last: Option<BaselineFrame>,
    due: Option<u128>,
    sent: u64,
    dropped: u64,
}

impl BaselineFrameClock {
    fn new(fps: u32) -> Self {
        Self {
            period_us: 1_000_000 / fps.max(1) as u128,
            slot: None,
            last: None,
            due: None,
            sent: 0,
            dropped: 0,
        }
    }

    fn start(&mut self, now: u128) {
        if self.due.is_none() {
            self.due = Some(now + self.period_us);
        }
    }

    fn push(&mut self, f: BaselineFrame) {
        if self.slot.is_some() {
            self.dropped += 1;
        }
        self.slot = Some(f);
    }

    fn run_due(&mut self, now: u128, send: &mut dyn FnMut(&BaselineFrame)) {
        let Some(due) = self.due else { return };
        if now < due {
            return;
        }
        let f = self.slot.take().or_else(|| self.last.clone());
        if let Some(f) = f {
            self.last = Some(f.clone());
            self.sent += 1;
            send(&f);
        }
        let Some(mut due) = self.due else { return };
        due += self.period_us;
        if now.saturating_sub(due) > self.period_us * MAX_LATE_FRAMES {
            due = now + self.period_us;
        }
        self.due = Some(due);
    }
}

/// Prototype clock: move the slot into `last` and borrow it on static repeats (no Arc clone).
pub struct ProtoFrameClock {
    period_us: u128,
    slot: Option<Arc<Vec<u8>>>,
    last: Option<Arc<Vec<u8>>>,
    due: Option<u128>,
    sent: u64,
    dropped: u64,
}

impl ProtoFrameClock {
    fn new(fps: u32) -> Self {
        Self {
            period_us: 1_000_000 / fps.max(1) as u128,
            slot: None,
            last: None,
            due: None,
            sent: 0,
            dropped: 0,
        }
    }

    fn start(&mut self, now: u128) {
        if self.due.is_none() {
            self.due = Some(now + self.period_us);
        }
    }

    fn push(&mut self, data: Arc<Vec<u8>>) {
        if self.slot.is_some() {
            self.dropped += 1;
        }
        self.slot = Some(data);
    }

    fn run_due(&mut self, now: u128, send: &mut dyn FnMut(&[u8], bool)) {
        let Some(due) = self.due else { return };
        if now < due {
            return;
        }
        if let Some(data) = self.slot.take() {
            self.last = Some(Arc::clone(&data));
            self.sent += 1;
            send(&data, true);
        } else if let Some(data) = self.last.as_ref() {
            // Static repeat: borrow `last`, zero Arc/Vec clones.
            self.sent += 1;
            send(data, false);
        }
        let Some(mut due) = self.due else { return };
        due += self.period_us;
        if now.saturating_sub(due) > self.period_us * MAX_LATE_FRAMES {
            due = now + self.period_us;
        }
        self.due = Some(due);
    }
}

struct Sent {
    number: u32,
    picture: u32,
    place: usize,
    at_us: u128,
}

struct Viewer {
    stream: String,
    stream_utf16: Vec<u16>,
    answer: Arc<AtomicU32>,
    sent: Option<Sent>,
    ack_lag_ticks: u64,
    sent_at_tick: u64,
}

impl Viewer {
    fn open_picture(&self) -> Option<&Sent> {
        let answer = self.answer.load(Ordering::Acquire);
        self.sent.as_ref().filter(|s| answer != s.number)
    }

    fn in_time(&self, now_us: u128) -> Option<&Sent> {
        self.open_picture()
            .filter(|s| now_us.saturating_sub(s.at_us) < ANSWER_LIMIT_US)
    }
}

struct Pictures {
    memory_id: u32,
    newest: usize,
    number: u32,
}

fn next_number(counter: &mut u32) -> u32 {
    *counter = counter.wrapping_add(1);
    *counter
}

/// Literal mirror of `FrameHub::put` + `Deck::deliver` with per-viewer message allocation.
struct BaselineHub {
    numbers: u32,
    pictures: Option<Pictures>,
    viewers: Vec<Viewer>,
    shared: Vec<u8>,
    frame_bytes: usize,
    sink: u64,
    notifications: u64,
    notification_bytes: u64,
    copies: u64,
    skipped_no_room: u64,
}

impl BaselineHub {
    fn new(viewers: usize, width: u32, height: u32) -> Self {
        let frame_bytes = width as usize * height as usize * 4;
        let viewers = (0..viewers)
            .map(|i| Viewer {
                stream: format!("deck/live/{i}"),
                stream_utf16: Vec::new(),
                answer: Arc::new(AtomicU32::new(0)),
                sent: None,
                ack_lag_ticks: if i == 0 {
                    SLOW_VIEWER_ACK_TICKS
                } else {
                    1
                },
                sent_at_tick: 0,
            })
            .collect();
        Self {
            numbers: 0,
            pictures: None,
            viewers,
            shared: vec![0u8; frame_bytes * PLACES],
            frame_bytes,
            sink: 0,
            notifications: 0,
            notification_bytes: 0,
            copies: 0,
            skipped_no_room: 0,
        }
    }

    fn free_place(&self, now_us: u128) -> Option<usize> {
        let newest = self.pictures.as_ref().map(|p| p.newest);
        let read = |place| {
            self.viewers
                .iter()
                .filter_map(|v| v.in_time(now_us))
                .any(|s| s.place == place)
        };
        (0..PLACES).find(|&place| Some(place) != newest && !read(place))
    }

    fn deliver(&mut self, now_us: u128, tick: u64) {
        let Some(p) = &self.pictures else { return };
        let (memory_id, newest, number) = (p.memory_id, p.newest, p.number);
        for v in &mut self.viewers {
            if v.sent.as_ref().is_some_and(|s| s.picture == number) {
                continue;
            }
            if v.open_picture().is_some() {
                continue;
            }
            let msg_number = next_number(&mut self.numbers);
            let message = format!("{} {} {} {msg_number}", v.stream, memory_id, newest);
            let utf16: Vec<u16> = message.encode_utf16().collect();
            self.sink ^= hash_utf16(&utf16);
            self.notifications += 1;
            self.notification_bytes += message.len() as u64;
            v.sent = Some(Sent {
                number: msg_number,
                picture: number,
                place: newest,
                at_us: now_us,
            });
            v.sent_at_tick = tick;
        }
    }

    fn put(&mut self, src: &[u8], now_us: u128, tick: u64) -> bool {
        let place = self.free_place(now_us);
        let Some(place) = place else {
            self.skipped_no_room += 1;
            return false;
        };
        let start = place * self.frame_bytes;
        self.shared[start..start + self.frame_bytes].copy_from_slice(src);
        self.copies += 1;
        let p = self.pictures.get_or_insert(Pictures {
            memory_id: next_number(&mut self.numbers),
            newest: place,
            number: 0,
        });
        p.newest = place;
        p.number = next_number(&mut self.numbers);
        self.deliver(now_us, tick);
        true
    }

    fn answer_viewers(&mut self, tick: u64, now_us: u128) {
        for v in &mut self.viewers {
            if let Some(s) = &v.sent
                && v.answer.load(Ordering::Acquire) != s.number
                && tick.saturating_sub(v.sent_at_tick) >= v.ack_lag_ticks
            {
                // Simulates the WebView2 layer reading one pixel from its place, then answering.
                let pixel_offset = s.place * self.frame_bytes + self.frame_bytes / 2;
                black_box_u64(self.shared[pixel_offset] as u64);
                v.answer.store(s.number, Ordering::Release);
            }
        }
        // Re-deliver to viewers that caught up, like the capture loop does.
        self.deliver(now_us, tick);
    }
}

/// Prototype: cached UTF-16 notification scratch shared across viewers + O(1) 2-slot fast path.
struct ProtoHub {
    numbers: u32,
    pictures: Option<Pictures>,
    viewers: Vec<Viewer>,
    shared: Vec<u8>,
    frame_bytes: usize,
    message_scratch: Vec<u16>,
    sink: u64,
    notifications: u64,
    notification_bytes: u64,
    copies: u64,
    skipped_no_room: u64,
    fast_path_hits: u64,
}

impl ProtoHub {
    fn new(viewers: usize, width: u32, height: u32) -> Self {
        let frame_bytes = width as usize * height as usize * 4;
        let viewers = (0..viewers)
            .map(|i| {
                let stream = format!("deck/live/{i}");
                Viewer {
                    stream_utf16: stream.encode_utf16().collect(),
                    stream,
                    answer: Arc::new(AtomicU32::new(0)),
                    sent: None,
                    ack_lag_ticks: if i == 0 {
                        SLOW_VIEWER_ACK_TICKS
                    } else {
                        1
                    },
                    sent_at_tick: 0,
                }
            })
            .collect();
        Self {
            numbers: 0,
            pictures: None,
            viewers,
            shared: vec![0u8; frame_bytes * PLACES],
            frame_bytes,
            message_scratch: Vec::with_capacity(128),
            sink: 0,
            notifications: 0,
            notification_bytes: 0,
            copies: 0,
            skipped_no_room: 0,
            fast_path_hits: 0,
        }
    }

    fn free_place(&mut self, now_us: u128) -> Option<usize> {
        let newest = self.pictures.as_ref().map(|p| p.newest);
        if self.viewers.iter().all(|v| v.open_picture().is_none()) {
            self.fast_path_hits += 1;
            // 2-slot fast path: no viewer is reading an older place.
            return Some(match newest {
                Some(n) => (n + 1) % 2,
                None => 0,
            });
        }
        let read = |place| {
            self.viewers
                .iter()
                .filter_map(|v| v.in_time(now_us))
                .any(|s| s.place == place)
        };
        (0..PLACES).find(|&place| Some(place) != newest && !read(place))
    }

    fn deliver(&mut self, now_us: u128, tick: u64) {
        let Some(p) = &self.pictures else { return };
        let (memory_id, newest, number) = (p.memory_id, p.newest, p.number);
        // One reusable UTF-16 message buffer for the whole viewer batch (zero allocations).
        for idx in 0..self.viewers.len() {
            let already_sent = self.viewers[idx]
                .sent
                .as_ref()
                .is_some_and(|s| s.picture == number);
            if already_sent || self.viewers[idx].open_picture().is_some() {
                continue;
            }
            let msg_number = next_number(&mut self.numbers);
            let v = &mut self.viewers[idx];
            let scratch = &mut self.message_scratch;
            scratch.clear();
            scratch.extend_from_slice(&v.stream_utf16);
            push_ascii(scratch, b' ');
            push_u16_decimal(scratch, memory_id as u64);
            push_ascii(scratch, b' ');
            push_u16_decimal(scratch, newest as u64);
            push_ascii(scratch, b' ');
            push_u16_decimal(scratch, msg_number as u64);
            self.sink ^= hash_utf16(scratch);
            self.notifications += 1;
            self.notification_bytes += scratch.len() as u64;
            v.sent = Some(Sent {
                number: msg_number,
                picture: number,
                place: newest,
                at_us: now_us,
            });
            v.sent_at_tick = tick;
        }
    }

    fn put(&mut self, src: &[u8], now_us: u128, tick: u64) -> bool {
        let place = self.free_place(now_us);
        let Some(place) = place else {
            self.skipped_no_room += 1;
            return false;
        };
        let start = place * self.frame_bytes;
        self.shared[start..start + self.frame_bytes].copy_from_slice(src);
        self.copies += 1;
        let p = self.pictures.get_or_insert(Pictures {
            memory_id: next_number(&mut self.numbers),
            newest: place,
            number: 0,
        });
        p.newest = place;
        p.number = next_number(&mut self.numbers);
        self.deliver(now_us, tick);
        true
    }

    fn answer_viewers(&mut self, tick: u64, now_us: u128) {
        for v in &mut self.viewers {
            if let Some(s) = &v.sent
                && v.answer.load(Ordering::Acquire) != s.number
                && tick.saturating_sub(v.sent_at_tick) >= v.ack_lag_ticks
            {
                let pixel_offset = s.place * self.frame_bytes + self.frame_bytes / 2;
                black_box_u64(self.shared[pixel_offset] as u64);
                v.answer.store(s.number, Ordering::Release);
            }
        }
        self.deliver(now_us, tick);
    }
}

#[inline]
fn push_ascii(buf: &mut Vec<u16>, b: u8) {
    buf.push(b as u16);
}

#[inline]
fn push_u16_decimal(buf: &mut Vec<u16>, mut n: u64) {
    let mut digits = [0u16; 20];
    let mut len = 0;
    loop {
        digits[len] = b'0' as u16 + (n % 10) as u16;
        len += 1;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    for &d in digits[..len].iter().rev() {
        buf.push(d);
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct FramesVariantStats {
    pub tick_latency_us: Stats,
    pub wall_ms: Stats,
    pub achieved_fps: Stats,
    pub simulated_frames: u64,
    pub simulated_delivered_fps: f64,
    pub dropped_frames: f64,
    pub notifications: u64,
    pub bytes_copied_per_s: f64,
    pub notification_bytes_per_s: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct FramesCase {
    pub resolution: String,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub viewers: usize,
    pub simulated_seconds: u128,
    pub baseline: FramesVariantStats,
    pub prototype: FramesVariantStats,
}

/// Measures both variants with per-tick latency samples over a 10 s simulated timeline.
fn measure_variant(
    width: u32,
    height: u32,
    fps: u32,
    viewers: usize,
    prototype: bool,
    warmup: usize,
    iterations: usize,
) -> FramesVariantStats {
    let frame_bytes = width as usize * height as usize * 4;
    let ticks = fps as u64 * SIM_SECONDS as u64;
    let period_us = 1_000_000 / fps as u128;

    // Warmup runs the identical instrumented code path, unmeasured.
    for _ in 0..warmup {
        let _ = measure_variant(width, height, fps, viewers, prototype, 0, 1);
    }

    let mut wall_samples = Vec::with_capacity(iterations);
    let mut tick_samples = Vec::with_capacity(iterations * ticks as usize);
    let mut achieved = Vec::with_capacity(iterations);
    let mut last_counters = (0u64, 0u64, 0u64, 0.0);

    for _ in 0..iterations {
        let mut hub_b = (!prototype).then(|| BaselineHub::new(viewers, width, height));
        let mut hub_p = prototype.then(|| ProtoHub::new(viewers, width, height));
        let mut clock_b = (!prototype).then(|| BaselineFrameClock::new(fps));
        let mut clock_p = prototype.then(|| ProtoFrameClock::new(fps));
        if let Some(c) = &mut clock_b {
            c.start(0);
        }
        if let Some(c) = &mut clock_p {
            c.start(0);
        }
        let mut src = vec![0u8; frame_bytes];
        let mut last_deliver_us: Option<u128> = None;
        let mut sink = 0u64;
        let mut copies = 0u64;
        let mut notifications = 0u64;
        let mut notification_bytes = 0u64;
        let mut skipped = 0u64;

        let start = Instant::now();
        for tick in 0..ticks {
            let tick_start = Instant::now();
            let now_us = tick as u128 * period_us;
            let capture_due =
                last_deliver_us.is_none_or(|last| now_us.saturating_sub(last) >= MIN_FRAME_GAP_US);
            if capture_due {
                if tick % CAPTURE_EVERY == 0 {
                    src.fill((tick % 251) as u8);
                    // Reusable WGC staging buffer; the clock's Arc holds a small frame descriptor
                    // so Arc-clone behaviour is measured without 33 MB per-frame heap churn.
                    let shared_data = Arc::new(vec![(tick % 251) as u8; 64]);
                    if let (Some(c), Some(data)) = (&mut clock_b, Some(Arc::clone(&shared_data))) {
                        c.push(BaselineFrame {
                            width,
                            height,
                            data,
                        });
                    }
                    if let Some(c) = &mut clock_p {
                        c.push(shared_data);
                    }
                }
                last_deliver_us = Some(now_us);
            }
            if let Some(c) = &mut clock_b {
                c.run_due(now_us, &mut |f| sink ^= f.data[0] as u64);
            }
            if let Some(c) = &mut clock_p {
                c.run_due(now_us, &mut |data, is_new| {
                    sink ^= data[0] as u64;
                    black_box_u64(is_new as u64);
                });
            }
            if capture_due && tick % CAPTURE_EVERY == 0 {
                if let Some(h) = &mut hub_b {
                    h.put(&src, now_us, tick);
                }
                if let Some(h) = &mut hub_p {
                    h.put(&src, now_us, tick);
                }
            }
            if let Some(h) = &mut hub_b {
                h.answer_viewers(tick, now_us);
            }
            if let Some(h) = &mut hub_p {
                h.answer_viewers(tick, now_us);
            }
            tick_samples.push(tick_start.elapsed().as_secs_f64() * 1e6);
        }
        let elapsed = start.elapsed().as_secs_f64();
        black_box_u64(sink);
        if let Some(h) = &hub_b {
            copies = h.copies;
            notifications = h.notifications;
            notification_bytes = h.notification_bytes;
            skipped = h.skipped_no_room;
            sink ^= h.sink;
        }
        if let Some(h) = &hub_p {
            copies = h.copies;
            notifications = h.notifications;
            notification_bytes = h.notification_bytes;
            skipped = h.skipped_no_room;
            sink ^= h.sink;
        }
        black_box_u64(sink);
        wall_samples.push(elapsed * 1000.0);
        achieved.push(ticks as f64 / elapsed);
        last_counters = (copies, notifications, notification_bytes, skipped as f64);
    }

    let wall = Stats::from_samples(wall_samples);
    let tick_latency_us = Stats::from_samples(tick_samples);
    let wall_sec = wall.mean / 1000.0;
    FramesVariantStats {
        tick_latency_us,
        wall_ms: wall,
        achieved_fps: Stats::from_samples(achieved),
        simulated_frames: ticks,
        simulated_delivered_fps: (ticks - last_counters.3 as u64) as f64 / SIM_SECONDS as f64,
        dropped_frames: last_counters.3,
        notifications: last_counters.1,
        bytes_copied_per_s: frame_bytes as f64 * last_counters.0 as f64 / wall_sec,
        notification_bytes_per_s: last_counters.2 as f64 / wall_sec,
    }
}

pub fn benchmark(warmup: usize, iterations: usize) -> Vec<FramesCase> {
    let mut cases = Vec::new();
    for &(label, width, height, fps) in &[
        ("1080p30", 1920, 1080, 30),
        ("1080p60", 1920, 1080, 60),
        ("4K30", 3840, 2160, 30),
    ] {
        for &viewers in &[2, 4] {
            let baseline = measure_variant(width, height, fps, viewers, false, warmup, iterations);
            let prototype = measure_variant(width, height, fps, viewers, true, warmup, iterations);
            eprintln!(
                "frames {label} viewers={viewers}: base {:.1} ms / p95 {:.2} us vs proto {:.1} ms / p95 {:.2} us, copied {:.0} -> {:.0} MB/s",
                baseline.wall_ms.median,
                baseline.tick_latency_us.p95,
                prototype.wall_ms.median,
                prototype.tick_latency_us.p95,
                baseline.bytes_copied_per_s / 1e6,
                prototype.bytes_copied_per_s / 1e6
            );
            cases.push(FramesCase {
                resolution: label.into(),
                width,
                height,
                fps,
                viewers,
                simulated_seconds: SIM_SECONDS,
                baseline,
                prototype,
            });
        }
    }
    cases
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clock_mirror_repeats_last_and_does_not_burst() {
        let mut c = BaselineFrameClock::new(30);
        c.start(0);
        c.push(BaselineFrame {
            width: 1,
            height: 1,
            data: Arc::new(vec![7; 4]),
        });
        let mut got = Vec::new();
        c.run_due(40_000, &mut |f| got.push(f.data[0]));
        c.run_due(70_000, &mut |f| got.push(f.data[0]));
        assert_eq!(got, vec![7, 7]);
        assert_eq!(c.stats(), (2, 0));
        let mut n = 0;
        c.run_due(5_000_000, &mut |_| n += 1);
        assert_eq!(n, 1);
        assert!(c.due.unwrap() > 5_000_000);
    }

    #[test]
    fn proto_clock_repeats_last_without_clone() {
        let mut c = ProtoFrameClock::new(30);
        c.start(0);
        c.push(Arc::new(vec![9; 4]));
        let mut got = Vec::new();
        c.run_due(40_000, &mut |d, is_new| {
            got.push((d[0], is_new));
        });
        c.run_due(70_000, &mut |d, is_new| {
            got.push((d[0], is_new));
        });
        assert_eq!(got, vec![(9, true), (9, false)]);
        assert_eq!(c.sent, 2);
    }

    #[test]
    fn fast_path_and_triple_buffer_preserve_pixels() {
        let mut h = ProtoHub::new(2, 4, 4);
        let src = vec![42u8; 4 * 4 * 4];
        assert!(h.put(&src, 0, 0));
        assert_eq!(h.fast_path_hits, 1);
        let place = h.pictures.as_ref().unwrap().newest;
        assert_eq!(&h.shared[place * 64..place * 64 + 64], &src[..]);
        assert_eq!(h.notifications, 2);
        h.answer_viewers(1, 33_333);
        assert!(h.put(&src, 33_333, 1));
    }

    #[test]
    fn decimal_encoding_matches_to_string() {
        let mut buf = Vec::new();
        push_u16_decimal(&mut buf, 123_456);
        assert_eq!(String::from_utf16(&buf).unwrap(), "123456");
    }
}

#[cfg(test)]
impl BaselineFrameClock {
    fn stats(&self) -> (u64, u64) {
        (self.sent, self.dropped)
    }
}
