//! Threaded slide media playback using DeckCraft's `VideoFeed` and sound decoded in parts.
//!
//! Starting, pausing, resuming and leaving a slide never block waiting for a decoder. Until the
//! first decoded video frame arrives, callers receive `None` so the slide's poster image stays on
//! screen (never an unauthored black frame).
//!
//! The player and its `Sound` share the clips of a slide behind one lock, taken only for a moment:
//! the sound is mixed while a picture is drawn.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};

use deckcraft_anim::EffectTiming;
use deckcraft_media::{ClipParams, Frame, VideoFeed};
use deckcraft_model::{MediaClip, Presentation, ShapeId, ShapeKind};

use crate::audio_stream::AudioStream;

enum PlayClock {
    Playing { started_at: f64, base_media_t: f64 },
    Paused { media_t: f64 },
}

struct ActiveMedia {
    clip: MediaClip,
    duration: f64,
    clock: PlayClock,
    video: Option<VideoFeed>,
    /// Last `(media_t, frame)` returned so `render_frame_uncached` at the same timestamp sees the
    /// exact same decoded frame (or `None` poster state) without racing the decoder worker.
    last_video: Option<(f64, Option<Arc<Frame>>)>,
    audio: Option<AudioStream>,
    /// Started by a press whose first picture is not out yet: silent until then.
    waiting: bool,
    /// A press that is not handled yet ends its sound.
    ending: bool,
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
        self.audio.as_ref().and_then(AudioStream::duration).unwrap_or(0.0)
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
}

/// A media effect of the running step that did not start yet.
struct Cue {
    /// Seconds on the slide clock.
    at: f64,
    shape: ShapeId,
    effect: String,
}

/// A press, as the operator sends it.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Press {
    Next,
    Back,
    /// A jump, or the end of the show.
    Leave,
}

pub struct SlideMedia {
    pres: Arc<Presentation>,
    slide: usize,
    active: HashMap<ShapeId, ActiveMedia>,
    /// In the order they start.
    cues: Vec<Cue>,
    /// From a press until its first picture is out.
    holding: bool,
    /// Presses that are not handled yet.
    presses: u32,
    /// The clips whose sound the next press ends, `None` when it leaves the slide.
    pub next_ends: Option<Vec<ShapeId>>,
    /// Whether Back does anything. It always starts the sound again.
    pub back_ends: bool,
}

/// A panic under the lock ends the deck, as one in a picture does.
pub fn lock(media: &Mutex<SlideMedia>) -> MutexGuard<'_, SlideMedia> {
    media.lock().expect("the slide media stopped")
}

/// The sound of the current slide, for the thread that plays it.
#[derive(Clone)]
pub struct Sound(pub(crate) Arc<Mutex<SlideMedia>>);

impl Sound {
    /// Mixes stereo f32 samples for `duration_secs` from `start_secs` of the slide clock on, and
    /// starts the media effects due by then. `None` when nothing plays.
    pub fn mix(&self, start_secs: f64, duration_secs: f64, rate: u32) -> Option<Vec<f32>> {
        let mut media = self.0.lock().ok()?;
        if !media.holding {
            media.fire_cues(start_secs + duration_secs);
        }
        media.has_playing_audio_at(start_secs).then(|| media.mix_window(start_secs, duration_secs, rate))
    }

    /// Ends the sound that `press` ends, before the player gets to the press: it may still be
    /// drawing a picture.
    pub fn press(&self, press: Press) {
        let Ok(mut media) = self.0.lock() else { return };
        let SlideMedia { active, presses, next_ends, back_ends, .. } = &mut *media;
        *presses += 1;
        for (id, m) in active {
            m.ending |= match press {
                Press::Next => next_ends.as_ref().is_none_or(|ends| ends.contains(id)),
                Press::Back => *back_ends,
                Press::Leave => true,
            };
        }
    }

    /// The player has handled a `press`.
    pub fn press_handled(&self) {
        let mut media = lock(&self.0);
        media.presses = media.presses.saturating_sub(1);
        if media.presses == 0 {
            media.active.values_mut().for_each(|m| m.ending = false);
        }
    }
}

impl SlideMedia {
    pub fn new(pres: Arc<Presentation>) -> Self {
        Self {
            pres,
            slide: 0,
            active: HashMap::new(),
            cues: Vec::new(),
            holding: false,
            presses: 0,
            next_ends: None,
            back_ends: false,
        }
    }

    pub fn stop_all(&mut self) {
        self.active.clear();
        self.cues.clear();
    }

    /// Clips that start from now on stay silent until `release`. `unheard`: the slide clock did
    /// not start yet, so the clips that are there wait as well.
    pub fn hold(&mut self, unheard: bool) {
        self.holding = true;
        self.active.values_mut().for_each(|m| m.waiting |= unheard);
    }

    /// The first picture after a press is out, `late` seconds after it on the slide clock. What
    /// the press started begins now, or `delay` seconds later behind the sound already sent.
    pub fn release(&mut self, late: f64, delay: f64) {
        self.holding = false;
        for m in self.active.values_mut() {
            if std::mem::take(&mut m.waiting)
                && let PlayClock::Playing { started_at, .. } = &mut m.clock
            {
                *started_at += late + delay;
            }
        }
        self.cues.iter_mut().for_each(|c| c.at += late);
    }

    /// The media effects of the step that starts at `origin` on the slide clock.
    pub fn set_cues(&mut self, cues: &[EffectTiming], origin: f64) {
        let animations = self.pres.slides.get(self.slide).map(|s| &s.animations);
        self.cues = cues
            .iter()
            .filter_map(|c| {
                let effect = animations?.get(c.anim)?.effect.clone();
                Some(Cue { at: origin + c.start, shape: c.shape, effect })
            })
            .collect();
    }

    /// Starts the media effects due at `up_to` on the slide clock.
    pub fn fire_cues(&mut self, up_to: f64) {
        let due = self.cues.partition_point(|c| c.at <= up_to);
        for cue in self.cues.drain(..due).collect::<Vec<_>>() {
            self.apply_cue(cue.shape, &cue.effect, cue.at);
        }
    }

    pub fn enter_slide(&mut self, slide_idx: usize, at_time: f64) {
        self.stop_all();
        self.slide = slide_idx;
        let Some(slide) = self.pres.slides.get(slide_idx) else { return };
        let mut clips = Vec::new();
        deckcraft_model::walk(&slide.shapes, &mut |s, _| {
            if let ShapeKind::Media(clip) = &s.kind
                && clip.autoplay
            {
                clips.push((s.id, clip.clone()));
            }
        });
        for (id, clip) in clips {
            self.start_clip(id, &clip, at_time, None);
        }
    }

    pub fn has_media_on_slide(&self, id: ShapeId) -> bool {
        self.find_clip(id).is_some()
    }

    pub fn apply_cue(&mut self, id: ShapeId, effect: &str, at_time: f64) {
        let Some(clip) = self.find_clip(id) else { return };
        match effect {
            "pause" => {
                if let Some(m) = self.active.get_mut(&id) {
                    let cur = m.media_time_at(at_time);
                    m.clock = match m.clock {
                        PlayClock::Playing { .. } => PlayClock::Paused { media_t: cur },
                        PlayClock::Paused { media_t } => {
                            m.waiting = self.holding;
                            PlayClock::Playing { started_at: at_time, base_media_t: media_t }
                        }
                    };
                } else {
                    self.start_clip(id, &clip, at_time, None);
                }
            }
            "stop" => {
                self.active.remove(&id);
            }
            _ => {
                if let Some(m) = self.active.get(&id)
                    && matches!(m.clock, PlayClock::Playing { .. })
                {
                    return;
                }
                self.start_clip(id, &clip, at_time, Some(0.0));
            }
        }
    }

    fn start_clip(
        &mut self,
        id: ShapeId,
        clip: &MediaClip,
        at_time: f64,
        from: Option<f64>,
    ) {
        let Some(item) = self.pres.media(clip.media) else { return };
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
        let mut video = if clip.video { VideoFeed::new(item.data.clone()).ok() } else { None };
        if let Some(feed) = video.as_mut()
            && start > 0.0
        {
            feed.seek(start);
        }

        let audio = (clip.volume > 0.0)
            .then(|| AudioStream::start(item.data.clone(), params.range(duration).0));

        self.active.insert(
            id,
            ActiveMedia {
                clip: clip.clone(),
                duration,
                clock: PlayClock::Playing {
                    started_at: at_time,
                    base_media_t: start,
                },
                video,
                last_video: None,
                audio,
                waiting: self.holding,
                ending: false,
            },
        );
    }

    /// Non-blocking query for the decoded video frame due at `step_t`. Returns `None` while the
    /// worker thread has not produced the first frame yet (caller keeps the poster on screen).
    /// When `reuse_last` is true (uncached cache-equivalence check), repeats the exact `Option`
    /// observed at `media_t` so async decoder arrival cannot cause a spurious diff.
    pub fn video_frame_at(
        &mut self,
        id: ShapeId,
        step_t: f64,
        reuse_last: bool,
    ) -> Option<(Arc<Frame>, [f64; 4])> {
        let m = self.active.get_mut(&id)?;
        let media_t = m.media_time_at(step_t);
        let crop = m.clip.crop;
        if reuse_last
            && let Some((last_t, frame)) = &m.last_video
            && (*last_t - media_t).abs() < 1e-9
        {
            return frame.as_ref().map(|f| (Arc::clone(f), crop));
        }
        let frame = m.video.as_mut()?.frame_at(media_t);
        m.last_video = Some((media_t, frame.clone()));
        frame.map(|f| (f, crop))
    }

    /// Bytes of decoded sound held.
    pub fn audio_memory_bytes(&self) -> usize {
        self.active.values().filter_map(|m| m.audio.as_ref()).map(AudioStream::memory_bytes).sum()
    }

    fn sounds(m: &ActiveMedia) -> bool {
        m.clip.volume > 0.0 && !m.waiting && !m.ending
    }

    fn clip_active_at(m: &ActiveMedia, slide_t: f64) -> bool {
        let PlayClock::Playing { started_at, base_media_t } = m.clock else {
            return false;
        };
        let dur = m.effective_duration();
        let (_, trim_end) = m.params().range(dur);
        if m.clip.loop_play || !trim_end.is_finite() || trim_end <= 0.0 {
            return true;
        }
        base_media_t + (slide_t - started_at).max(0.0) < trim_end
    }

    pub fn has_playing_video_at(&self, slide_t: f64) -> bool {
        self.active.values().any(|m| m.video.is_some() && Self::clip_active_at(m, slide_t))
    }

    pub fn has_playing_audio_at(&self, slide_t: f64) -> bool {
        self.active
            .values()
            .any(|m| m.audio.is_some() && Self::sounds(m) && Self::clip_active_at(m, slide_t))
    }

    /// Mixes stereo interleaved f32 samples for `[start_secs, start_secs + duration_secs)`.
    pub fn mix_window(&mut self, start_secs: f64, duration_secs: f64, rate: u32) -> Vec<f32> {
        let frames = (duration_secs * rate as f64).round().max(0.0) as usize;
        let mut out = vec![0.0f32; frames * 2];
        if frames == 0 {
            return out;
        }
        let dt = 1.0 / rate as f64;
        for m in self.active.values() {
            let PlayClock::Playing { started_at, base_media_t } = m.clock else {
                continue;
            };
            if !Self::sounds(m) {
                continue;
            }
            let Some(audio) = m.audio.as_ref() else { continue };
            let dur = m.effective_duration();
            let params = m.params();
            let (trim_start, trim_end) = params.range(dur);
            // The part of the sound this call reads, in one piece unless it wraps around.
            let from = base_media_t + (start_secs - started_at).max(0.0);
            let from = if m.clip.loop_play && trim_end > trim_start + 1e-3 && from >= trim_end {
                trim_start + ((from - trim_start) % (trim_end - trim_start))
            } else {
                from
            };
            let pcm = audio.window(from, from + duration_secs);
            let src_ch = pcm.channels.max(1);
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
                let frac = (x - k as f64) as f32;
                for c in 0..2 {
                    let sc = if src_ch == 1 { 0 } else { c.min(src_ch - 1) };
                    let Some(a) = pcm.at(k, sc) else { continue };
                    let b = pcm.at(k + 1, sc).unwrap_or(a);
                    out[f * 2 + c] += (a + (b - a) * frac) * gain;
                }
            }
        }
        for s in &mut out {
            *s = s.clamp(-1.0, 1.0);
        }
        out
    }

    fn find_clip(&self, id: ShapeId) -> Option<MediaClip> {
        match &self.pres.slides.get(self.slide)?.shape(id)?.kind {
            ShapeKind::Media(clip) => Some(clip.clone()),
            _ => None,
        }
    }
}
