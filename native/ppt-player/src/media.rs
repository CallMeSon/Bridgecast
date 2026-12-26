//! Deterministic media playback state for one slide: video frame decoding and PCM audio mixing.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use deckcraft_media::{ClipParams, Frame, Pcm, VideoDecoder};
use deckcraft_model::{MediaClip, Presentation, ShapeId, ShapeKind};

/// Jump larger than this (seconds) resets and seeks instead of decoding intermediate frames.
const SEEK_THRESHOLD_SECS: f64 = 1.5;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum MediaPlayState {
    Stopped,
    Playing { media_t: f64 },
    Paused { media_t: f64 },
}

enum PlayClock {
    Playing { started_at: f64, base_media_t: f64 },
    Paused { media_t: f64 },
}

struct ActiveMedia {
    clip: MediaClip,
    bytes: Arc<Vec<u8>>,
    duration: f64,
    clock: PlayClock,
    video: Option<VideoCache>,
    audio: Option<Result<Arc<Pcm>, String>>,
}

struct VideoCache {
    decoder: VideoDecoder,
    current: Option<Arc<Frame>>,
    next: Option<Arc<Frame>>,
    eof: bool,
}

impl VideoCache {
    fn open(bytes: Arc<Vec<u8>>) -> Option<Self> {
        let decoder = VideoDecoder::open(bytes).ok()?;
        Some(Self { decoder, current: None, next: None, eof: false })
    }

    fn frame_at(&mut self, t: f64) -> Option<Arc<Frame>> {
        let t = t.max(0.0);
        let need_seek = match (&self.current, &self.next) {
            (Some(c), _) if t + 0.01 < c.time => true,
            (_, Some(n)) if t > n.time + SEEK_THRESHOLD_SECS => true,
            (Some(c), None) if t > c.time + SEEK_THRESHOLD_SECS => true,
            (None, None) if t > SEEK_THRESHOLD_SECS => true,
            _ => false,
        };
        if need_seek {
            self.decoder.seek(t);
            self.current = None;
            self.next = None;
            self.eof = false;
        }
        loop {
            if self.next.is_none() && !self.eof {
                match self.decoder.next_frame() {
                    Ok(Some(f)) => self.next = Some(Arc::new(f)),
                    Ok(None) | Err(_) => self.eof = true,
                }
            }
            match &self.next {
                Some(n) if n.time <= t + 1e-3 || self.current.is_none() => {
                    self.current = self.next.take();
                }
                _ => break,
            }
        }
        self.current.clone()
    }
}

impl ActiveMedia {
    fn params(&self) -> ClipParams {
        ClipParams::from_ms(
            self.clip.trim_start_ms,
            self.clip.trim_end_ms,
            self.clip.fade_in_ms,
            self.clip.fade_out_ms,
            self.clip.volume,
        )
    }

    fn effective_duration(&self) -> f64 {
        if self.duration > 0.0 {
            return self.duration;
        }
        if let Some(Ok(pcm)) = &self.audio {
            return pcm.duration();
        }
        0.0
    }

    fn media_time_at(&self, step_t: f64) -> f64 {
        let dur = self.effective_duration();
        let (start, end) = self.params().range(dur);
        let raw = match self.clock {
            PlayClock::Paused { media_t } => media_t,
            PlayClock::Playing { started_at, base_media_t } => {
                base_media_t + (step_t - started_at).max(0.0)
            }
        };
        if !end.is_finite() || end <= start {
            return raw.max(start);
        }
        if raw >= end {
            if self.clip.loop_play {
                start + ((raw - start) % (end - start))
            } else {
                end
            }
        } else {
            raw.max(start)
        }
    }

    fn ensure_audio(&mut self) -> Option<Arc<Pcm>> {
        if self.audio.is_none() {
            self.audio = Some(
                deckcraft_media::audio::decode(&self.bytes)
                    .map(Arc::new)
                    .map_err(|e| e.to_string()),
            );
        }
        self.audio.as_ref().and_then(|r| r.as_ref().ok()).cloned()
    }
}

#[derive(Default)]
pub struct SlideMedia {
    active: HashMap<ShapeId, ActiveMedia>,
    fired_cues: HashSet<usize>,
}

impl SlideMedia {
    pub fn stop_all(&mut self) {
        self.active.clear();
        self.fired_cues.clear();
    }

    pub fn enter_slide(&mut self, pres: &Presentation, slide_idx: usize, at_time: f64) {
        self.active.clear();
        self.fired_cues.clear();
        let Some(slide) = pres.slides.get(slide_idx) else { return };
        let mut clips = Vec::new();
        deckcraft_model::walk(&slide.shapes, &mut |s, _| {
            if let ShapeKind::Media(clip) = &s.kind
                && clip.autoplay
            {
                clips.push((s.id, clip.clone()));
            }
        });
        for (id, clip) in clips {
            self.start_clip(pres, id, &clip, at_time, None);
        }
    }

    pub fn has_media_on_slide(&self, pres: &Presentation, slide_idx: usize, id: ShapeId) -> bool {
        find_clip(pres, slide_idx, id).is_some()
    }

    pub fn apply_cue_once(
        &mut self,
        pres: &Presentation,
        slide_idx: usize,
        anim_index: usize,
        id: ShapeId,
        effect: &str,
        at_time: f64,
    ) {
        if !self.fired_cues.insert(anim_index) {
            return;
        }
        self.apply_cue(pres, slide_idx, id, effect, at_time);
    }

    pub fn apply_cue(
        &mut self,
        pres: &Presentation,
        slide_idx: usize,
        id: ShapeId,
        effect: &str,
        at_time: f64,
    ) {
        let Some(clip) = find_clip(pres, slide_idx, id) else { return };
        match effect {
            "pause" => {
                if let Some(m) = self.active.get_mut(&id) {
                    let cur = m.media_time_at(at_time);
                    m.clock = match m.clock {
                        PlayClock::Playing { .. } => PlayClock::Paused { media_t: cur },
                        PlayClock::Paused { media_t } => PlayClock::Playing {
                            started_at: at_time,
                            base_media_t: media_t,
                        },
                    };
                } else {
                    self.start_clip(pres, id, &clip, at_time, None);
                }
            }
            "stop" => {
                self.active.remove(&id);
            }
            _ => {
                // "play": start from trimmed start if not already playing.
                if let Some(m) = self.active.get(&id)
                    && matches!(m.clock, PlayClock::Playing { .. })
                {
                    return;
                }
                self.start_clip(pres, id, &clip, at_time, Some(0.0));
            }
        }
    }

    fn start_clip(
        &mut self,
        pres: &Presentation,
        id: ShapeId,
        clip: &MediaClip,
        at_time: f64,
        from: Option<f64>,
    ) {
        let Some(item) = pres.media(clip.media) else { return };
        if item.data.is_empty() {
            return;
        }
        let duration = if clip.duration_ms > 0 {
            clip.duration_ms as f64 / 1000.0
        } else {
            deckcraft_media::probe(&item.data).map(|i| i.duration()).unwrap_or(0.0)
        };
        let params = ClipParams::from_ms(
            clip.trim_start_ms,
            clip.trim_end_ms,
            clip.fade_in_ms,
            clip.fade_out_ms,
            clip.volume,
        );
        let start = from.unwrap_or_else(|| params.range(duration).0);
        let video = if clip.video { VideoCache::open(item.data.clone()) } else { None };
        self.active.insert(
            id,
            ActiveMedia {
                clip: clip.clone(),
                bytes: item.data.clone(),
                duration,
                clock: PlayClock::Playing {
                    started_at: at_time,
                    base_media_t: start,
                },
                video,
                audio: None,
            },
        );
    }

    pub fn state_of(&self, id: ShapeId) -> Option<MediaPlayState> {
        let m = self.active.get(&id)?;
        Some(match m.clock {
            PlayClock::Playing { base_media_t, .. } => MediaPlayState::Playing { media_t: base_media_t },
            PlayClock::Paused { media_t } => MediaPlayState::Paused { media_t },
        })
    }

    /// Returns the decoded video frame and crop for `id` at `step_t`, if this media shape is
    /// active (playing or paused).
    pub fn video_frame_at(&mut self, id: ShapeId, step_t: f64) -> Option<(Arc<Frame>, [f64; 4])> {
        let m = self.active.get_mut(&id)?;
        let media_t = m.media_time_at(step_t);
        let crop = m.clip.crop;
        let frame = m.video.as_mut()?.frame_at(media_t)?;
        Some((frame, crop))
    }

    /// Mixes stereo interleaved f32 samples for `[start_secs, start_secs + duration_secs)`.
    pub fn mix_window(&mut self, start_secs: f64, duration_secs: f64, rate: u32) -> Vec<f32> {
        let frames = (duration_secs * rate as f64).round().max(0.0) as usize;
        let mut out = vec![0.0f32; frames * 2];
        if frames == 0 {
            return out;
        }
        let dt = 1.0 / rate as f64;
        for m in self.active.values_mut() {
            let PlayClock::Playing { started_at, base_media_t } = m.clock else {
                continue;
            };
            if m.clip.volume <= 0.0 {
                continue;
            }
            let Some(pcm) = m.ensure_audio() else { continue };
            let dur = m.effective_duration();
            let params = m.params();
            let (trim_start, trim_end) = params.range(dur);
            let src_ch = pcm.channels.max(1) as usize;
            let n_src = pcm.frames();
            for f in 0..frames {
                let step_t = start_secs + f as f64 * dt;
                if step_t < started_at {
                    continue;
                }
                let mut t = base_media_t + (step_t - started_at);
                if trim_end.is_finite() && t >= trim_end {
                    if m.clip.loop_play && trim_end > trim_start + 1e-3 {
                        t = trim_start + ((t - trim_start) % (trim_end - trim_start));
                    } else {
                        break;
                    }
                }
                if t < trim_start {
                    continue;
                }
                let gain = params.gain(t, dur);
                if gain <= 0.0 {
                    continue;
                }
                let x = t * pcm.rate as f64;
                let k = x as usize;
                if k >= n_src {
                    continue;
                }
                let frac = (x - k as f64) as f32;
                for c in 0..2 {
                    let sc = if src_ch == 1 { 0 } else { c.min(src_ch - 1) };
                    let a = pcm.at(k, sc);
                    let b = if k + 1 < n_src { pcm.at(k + 1, sc) } else { a };
                    out[f * 2 + c] += (a + (b - a) * frac) * gain;
                }
            }
        }
        for s in &mut out {
            *s = s.clamp(-1.0, 1.0);
        }
        out
    }
}

fn find_clip(pres: &Presentation, slide_idx: usize, id: ShapeId) -> Option<MediaClip> {
    let slide = pres.slides.get(slide_idx)?;
    let shape = slide.shape(id)?;
    match &shape.kind {
        ShapeKind::Media(clip) => Some(clip.clone()),
        _ => None,
    }
}
