//! Protocol-neutral sender (`src/main/net/sender-binding.ts`) and the recording fake
//! (`src/main/net/fake-binding.ts`).

use super::types::NetId;
use std::collections::BTreeSet;
use std::sync::{Arc, Mutex};

pub struct VideoFrame<'a> {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    /// BGRA, `width * height * 4` bytes.
    pub data: &'a [u8],
}

pub struct AudioBlock<'a> {
    pub sample_rate: u32,
    pub channels: u32,
    pub samples: u32,
    /// Planar: all left samples first, then all right samples.
    pub data: &'a [f32],
}

pub trait SenderBinding: Send {
    /// A handle, or an error when the sender could not be created.
    fn create(&mut self, name: &str) -> Result<u64, String>;
    fn send_video(&mut self, h: u64, f: &VideoFrame<'_>) -> Result<(), String>;
    fn send_audio(&mut self, h: u64, a: &AudioBlock<'_>) -> Result<(), String>;
    fn connections(&mut self, h: u64) -> Result<i32, String>;
    fn address(&mut self, h: u64) -> String;
    fn destroy(&mut self, h: u64);
}

/// Why a binding could not be loaded; decides the message the operator reads.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LoadError {
    OmtMissing(String),
    NdiMissing(String),
    NdiOld(String),
}

/// A soak sends tens of thousands of frames; the debug poll copies what is kept here.
pub const KEPT_FRAMES: usize = 100;
/// Audio blocks of 10 ms whose peak the fake keeps: a minute, so a test that runs late still finds
/// the sound in it.
pub const KEPT_PEAKS: usize = 6000;

#[derive(Clone, Debug, Default)]
pub struct FakeFrameInfo {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
}

/// What a recording fake saw (`FakeSenderBinding` fields).
#[derive(Debug, Default)]
pub struct FakeStats {
    pub frames: Vec<FakeFrameInfo>,
    pub count: u64,
    pub formats: BTreeSet<String>,
    /// Insertion order of `formats` like a JS Set.
    pub format_order: Vec<String>,
    pub first_px: Option<[[u8; 3]; 3]>,
    pub last_px: Option<[[u8; 3]; 3]>,
    pub black_after_content: u64,
    seen_content: bool,
    pub audio: u64,
    pub last_audio_len: usize,
    /// Peak of each of the last `KEPT_PEAKS` audio blocks (e2e: the level sent).
    pub peaks: Vec<f32>,
    pub destroyed: bool,
    pub names: Vec<String>,
}

pub struct FakeBinding {
    kind: NetId,
    fail_create: bool,
    receivers: i32,
    next: u64,
    pub stats: Arc<Mutex<FakeStats>>,
}

impl FakeBinding {
    pub fn new(kind: NetId, receivers: i32) -> Self {
        Self {
            kind,
            fail_create: false,
            receivers,
            next: 1,
            stats: Arc::new(Mutex::new(FakeStats::default())),
        }
    }
}

/// BGRA frame -> `[r, g, b]` at (10, 10), at the top centre (x = w/2, y = 300/1080 of h) and ten
/// pixels from the right edge at that height.
fn sample_px(f: &VideoFrame<'_>) -> Option<[[u8; 3]; 3]> {
    if f.data.len() < (f.width as usize) * (f.height as usize) * 4 {
        return None;
    }
    let at = |x: u32, y: u32| {
        let i = ((y as usize) * (f.width as usize) + x as usize) * 4;
        let p = f.data.get(i..i + 4)?;
        Some([p[2], p[1], p[0]])
    };
    let y2 = (u64::from(f.height) * 300 / 1080) as u32;
    let right = f.width.saturating_sub(10);
    Some([at(10, 10)?, at(f.width / 2, y2)?, at(right, y2)?])
}

impl SenderBinding for FakeBinding {
    fn create(&mut self, name: &str) -> Result<u64, String> {
        if self.fail_create {
            return Err("create failed".into());
        }
        if let Ok(mut s) = self.stats.lock() {
            s.names.push(name.to_string());
        }
        let h = self.next;
        self.next += 1;
        Ok(h)
    }

    fn send_video(&mut self, _h: u64, f: &VideoFrame<'_>) -> Result<(), String> {
        let Ok(mut s) = self.stats.lock() else {
            return Ok(());
        };
        s.frames.push(FakeFrameInfo {
            width: f.width,
            height: f.height,
            fps: f.fps,
        });
        if s.frames.len() > KEPT_FRAMES {
            s.frames.remove(0);
        }
        s.count += 1;
        let fmt = format!("{}x{}@{}", f.width, f.height, f.fps);
        if s.formats.insert(fmt.clone()) {
            s.format_order.push(fmt);
        }
        if let Some(px) = sample_px(f) {
            if s.first_px.is_none() {
                s.first_px = Some(px);
            }
            s.last_px = Some(px);
            let black = px.iter().all(|p| p.iter().copied().max().unwrap_or(0) <= 8);
            if black && s.seen_content {
                s.black_after_content += 1;
            }
            if !black {
                s.seen_content = true;
            }
        }
        Ok(())
    }

    fn send_audio(&mut self, _h: u64, a: &AudioBlock<'_>) -> Result<(), String> {
        if let Ok(mut s) = self.stats.lock() {
            s.audio += 1;
            s.last_audio_len = a.data.len();
            s.peaks
                .push(a.data.iter().fold(0.0, |peak, v| peak.max(v.abs())));
            if s.peaks.len() > KEPT_PEAKS {
                s.peaks.remove(0);
            }
        }
        Ok(())
    }

    fn connections(&mut self, _h: u64) -> Result<i32, String> {
        Ok(self.receivers)
    }

    fn address(&mut self, _h: u64) -> String {
        if self.kind == NetId::Omt {
            "omt://fake".to_string()
        } else {
            String::new()
        }
    }

    fn destroy(&mut self, _h: u64) {
        if let Ok(mut s) = self.stats.lock() {
            s.destroyed = true;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fake_counts_and_flags_black_after_content() {
        let mut b = FakeBinding::new(NetId::Omt, 1);
        let h = b.create("x").unwrap();
        let (w, hh) = (20u32, 20u32);
        let mut white = vec![255u8; (w * hh * 4) as usize];
        let black = vec![0u8; (w * hh * 4) as usize];
        for p in white.chunks_exact_mut(4) {
            p[3] = 255;
        }
        fn vf(d: &[u8], w: u32, h: u32) -> VideoFrame<'_> {
            VideoFrame {
                width: w,
                height: h,
                fps: 30,
                data: d,
            }
        }
        b.send_video(h, &vf(&black, w, hh)).unwrap();
        b.send_video(h, &vf(&white, w, hh)).unwrap();
        b.send_video(h, &vf(&black, w, hh)).unwrap();
        let s = b.stats.lock().unwrap();
        assert_eq!(s.count, 3);
        assert_eq!(s.black_after_content, 1);
        assert_eq!(s.format_order, vec!["20x20@30".to_string()]);
    }
}
