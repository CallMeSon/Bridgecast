//! Sound decoded in parts while it plays: a few seconds ahead, dropping what was played.
//!
//! symphonia runs forward only, so sample positions are the same as in a whole-file decode. A
//! short sound stays in memory whole. A long one keeps a window around the play position and its
//! first seconds, so a loop or a restart goes on without a gap.

use std::collections::VecDeque;
use std::io::Cursor;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};

use deckcraft_media::Bytes;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{CODEC_TYPE_NULL, Decoder, DecoderOptions};
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::{FormatOptions, FormatReader};
use symphonia::core::io::{MediaSourceStream, MediaSourceStreamOptions};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

/// Seconds decoded past the last requested one.
const AHEAD: f64 = 5.0;
/// Seconds kept behind the last request.
const BEHIND: f64 = 1.0;
/// Up to this many samples (12 MB) a sound is kept whole.
const KEEP_WHOLE: usize = 3 << 20;

#[derive(Default)]
pub(crate) struct Window {
    pub rate: u32,
    pub channels: usize,
    /// Frame index of `samples[0]`.
    first: usize,
    samples: VecDeque<f32>,
    /// The sound from the trim start on, once the window starts dropping.
    head: Vec<f32>,
    head_first: usize,
    /// Frames in the whole sound, once the decoder reached its end.
    total: Option<usize>,
    /// Requested range in seconds.
    want: (f64, f64),
    closed: bool,
}

impl Window {
    /// Sample `frame` of channel `ch`, `None` when it is not decoded (yet).
    pub fn at(&self, frame: usize, ch: usize) -> Option<f32> {
        let c = self.channels;
        if c == 0 {
            return None;
        }
        let ch = ch.min(c - 1);
        if let Some(i) = frame.checked_sub(self.first)
            && let Some(s) = self.samples.get(i * c + ch)
        {
            return Some(*s);
        }
        let i = frame.checked_sub(self.head_first)?;
        self.head.get(i * c + ch).copied()
    }

    fn end(&self) -> usize {
        self.first + self.samples.len() / self.channels.max(1)
    }

    fn bytes(&self) -> usize {
        (self.samples.capacity() + self.head.capacity()) * size_of::<f32>()
    }
}

type Shared = Arc<(Mutex<Window>, Condvar)>;

pub(crate) struct AudioStream(Shared);

impl AudioStream {
    /// Starts decoding `bytes` in the background; returns at once. `from` is the trim start.
    pub fn start(bytes: Bytes, from: f64) -> Self {
        let shared: Shared = Arc::default();
        lock(&shared).want = (from, from);
        let worker = Arc::clone(&shared);
        let _ = std::thread::Builder::new().name("ppt-player-audio-decode".into()).spawn(move || {
            // symphonia's demuxers can panic on damaged files.
            let run = std::panic::AssertUnwindSafe(|| {
                if decode_in_parts(&bytes, from, &worker).is_none() {
                    decode_whole(&bytes, &worker);
                }
            });
            let _ = std::panic::catch_unwind(run);
            let mut w = lock(&worker);
            if w.total.is_none() {
                w.total = Some(w.end());
            }
        });
        Self(shared)
    }

    /// Asks for the seconds `[from, to)` and gives the window to read them from.
    pub fn window(&self, from: f64, to: f64) -> MutexGuard<'_, Window> {
        let mut w = lock(&self.0);
        w.want = (from, to);
        self.0.1.notify_one();
        w
    }

    /// Length in seconds, once known.
    pub fn duration(&self) -> Option<f64> {
        let w = lock(&self.0);
        Some(w.total? as f64 / w.rate.max(1) as f64)
    }

    pub fn memory_bytes(&self) -> usize {
        lock(&self.0).bytes()
    }
}

impl Drop for AudioStream {
    fn drop(&mut self) {
        lock(&self.0).closed = true;
        self.0.1.notify_one();
    }
}

fn lock(s: &Shared) -> MutexGuard<'_, Window> {
    s.0.lock().unwrap_or_else(|e| e.into_inner())
}

struct Source(Bytes);

impl AsRef<[u8]> for Source {
    fn as_ref(&self) -> &[u8] {
        &self.0
    }
}

fn open(bytes: &Bytes) -> Option<(Box<dyn FormatReader>, u32, Box<dyn Decoder>)> {
    let source = Box::new(Cursor::new(Source(bytes.clone())));
    let mss = MediaSourceStream::new(source, MediaSourceStreamOptions::default());
    let opts = FormatOptions { enable_gapless: true, ..Default::default() };
    let format = symphonia::default::get_probe().format(&Hint::new(), mss, &opts, &MetadataOptions::default()).ok()?.format;
    let codecs = symphonia::default::get_codecs();
    // The track DeckCraft's whole-file decode picks: the first one that can be decoded.
    let (id, decoder) = format
        .tracks()
        .iter()
        .filter(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .find_map(|t| codecs.make(&t.codec_params, &DecoderOptions::default()).ok().map(|d| (t.id, d)))?;
    Some((format, id, decoder))
}

/// Keeps the window filled until the stream is dropped. `None` when symphonia cannot decode this.
fn decode_in_parts(bytes: &Bytes, from: f64, shared: &Shared) -> Option<()> {
    let (mut format, mut track, mut decoder) = open(bytes)?;
    let mut buf: Option<SampleBuffer<f32>> = None;
    let mut errors = 0u32;
    let mut done = false;
    loop {
        let mut w = lock(shared);
        loop {
            if w.closed {
                return Some(());
            }
            let rate = w.rate.max(1) as f64;
            let (lo, hi) = w.want;
            let lo = (lo.max(0.0) * rate) as usize;
            // Behind the window, and not in the head or the head ends soon: decode again from
            // the start.
            let head_end = w.head_first + w.head.len() / w.channels.max(1);
            let in_head = lo >= w.head_first && lo + ((AHEAD * rate) as usize) < head_end;
            if lo < w.first && !in_head {
                (format, track, decoder) = open(bytes)?;
                w.samples.clear();
                w.first = 0;
                done = false;
            }
            if !done && (w.rate == 0 || w.end() < ((hi + AHEAD) * rate) as usize) {
                break;
            }
            w = shared.1.wait(w).unwrap_or_else(|e| e.into_inner());
        }
        drop(w);

        let decoded = match format.next_packet() {
            Ok(p) if p.track_id() != track => continue,
            Ok(p) => decoder.decode(&p),
            Err(e) => Err(e),
        };
        let decoded = match decoded {
            Ok(d) => d,
            Err(SymError::DecodeError(_)) if errors < 64 => {
                errors += 1;
                continue;
            }
            // End of the sound, or damaged past use.
            Err(_) => {
                let mut w = lock(shared);
                if w.rate == 0 {
                    return None;
                }
                w.total = Some(w.end());
                done = true;
                continue;
            }
        };
        errors = 0;
        let spec = *decoded.spec();
        let channels = spec.channels.count();
        let need = (decoded.capacity() * channels) as u64;
        if buf.as_ref().is_none_or(|b| (b.capacity() as u64) < need) {
            buf = Some(SampleBuffer::new(decoded.capacity() as u64, spec));
        }
        let b = buf.as_mut()?;
        b.copy_interleaved_ref(decoded);

        let mut w = lock(shared);
        if w.rate == 0 {
            w.rate = spec.rate;
            w.channels = channels;
        }
        if channels != w.channels {
            continue;
        }
        w.samples.extend(b.samples());
        if w.samples.len() + w.head.len() > KEEP_WHOLE {
            drop_played(&mut w, from);
        }
    }
}

fn drop_played(w: &mut Window, from: f64) {
    let (rate, c) = (w.rate as f64, w.channels);
    let start = (from.max(0.0) * rate) as usize;
    let len = (2.0 * AHEAD * rate) as usize;
    if w.head.is_empty() && w.first <= start && w.end() >= start + len {
        w.head_first = start;
        let skip = (start - w.first) * c;
        w.head = w.samples.range(skip..skip + len * c).copied().collect();
    }
    let mut keep_from = ((w.want.0 - BEHIND).max(0.0) * rate) as usize;
    if w.head.is_empty() {
        keep_from = keep_from.min(start);
    }
    let frames = keep_from.saturating_sub(w.first).min(w.samples.len() / c);
    w.samples.drain(..frames * c);
    w.first += frames;
}

/// What symphonia cannot decode (Opus) goes through DeckCraft, whole.
// shortcut: DeckCraft cuts off at 64 Mi samples (about 12 minutes); the report warns about such a
// sound. Decode Opus in parts if a deck ever carries one that long.
fn decode_whole(bytes: &Bytes, shared: &Shared) {
    let Ok(pcm) = deckcraft_media::audio::decode(bytes) else { return };
    let mut w = lock(shared);
    w.rate = pcm.rate;
    w.channels = pcm.channels.max(1) as usize;
    w.total = Some(pcm.frames());
    w.first = 0;
    w.samples = pcm.samples.into();
}
