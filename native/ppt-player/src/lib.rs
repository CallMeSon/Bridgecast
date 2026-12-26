//! Headless PowerPoint (`.pptx`) playback engine for Bridgecast.
//!
//! Wraps DeckCraft's pure-Rust import, model, animation, font, text, media and render crates into
//! a minimal playback interface: open a file, list unsupported items before a show, step through
//! slides and clicks, render a frame at any timestamp and size, and pull synchronized PCM audio.

mod inspect;
mod media;
mod render;

use std::path::Path;
use std::sync::Arc;

use deckcraft_anim::{ShowAction, ShowState, Timeline};
use deckcraft_fonts::FontDb;
use deckcraft_model::{AnimClass, Presentation, ShapeId, resolve};

pub use inspect::{DeckReport, FontUsage, SlideSummary, UnsupportedItem};
pub use render::FrameImage;

#[derive(Debug)]
pub enum PlayerError {
    Io(std::io::Error),
    Encrypted,
    Import(String),
}

impl std::fmt::Display for PlayerError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            PlayerError::Io(e) => write!(f, "failed to read file: {e}"),
            PlayerError::Encrypted => write!(f, "presentation is password-protected"),
            PlayerError::Import(msg) => write!(f, "failed to import PPTX: {msg}"),
        }
    }
}

impl std::error::Error for PlayerError {}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Position {
    /// 0-based slide index in `presentation.slides`.
    pub slide: usize,
    /// Current click step index on this slide (auto-start step excluded).
    pub step: usize,
    /// Number of manual click steps on this slide (animations starting by themselves need 0).
    pub steps: usize,
    pub playing_step: bool,
    pub ended: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StepOutcome {
    None,
    PlayStep(usize),
    FinishStep(usize),
    StepBack(usize),
    Slide(usize),
    End,
    Exit,
}

impl From<ShowAction> for StepOutcome {
    fn from(a: ShowAction) -> Self {
        match a {
            ShowAction::None => StepOutcome::None,
            ShowAction::PlayStep(n) => StepOutcome::PlayStep(n),
            ShowAction::FinishStep(n) => StepOutcome::FinishStep(n),
            ShowAction::StepBack(n) => StepOutcome::StepBack(n),
            ShowAction::Slide(n) => StepOutcome::Slide(n),
            ShowAction::End => StepOutcome::End,
            ShowAction::Exit => StepOutcome::Exit,
        }
    }
}

#[derive(Clone, Debug)]
pub struct AudioSlice {
    pub sample_rate: u32,
    pub channels: u16,
    /// Interleaved f32 samples in `[-1.0, 1.0]`.
    pub samples: Vec<f32>,
}

pub struct Player {
    pres: Arc<Presentation>,
    show: ShowState,
    timeline: Timeline,
    media: media::SlideMedia,
    cache: render::SlideCache,
    /// Monotonic slide clock (seconds since slide entry) at the start of the current step.
    step_clock_origin: f64,
    /// Largest `step_t` observed in the current step, so advancing steps keeps media running.
    last_step_t: f64,
    unsupported: Vec<UnsupportedItem>,
    lost_slides: Vec<String>,
    import_warnings: Vec<String>,
}

impl Player {
    pub fn open(path: &Path) -> Result<Self, PlayerError> {
        let bytes = std::fs::read(path).map_err(PlayerError::Io)?;
        Self::from_bytes(&bytes)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, PlayerError> {
        if deckcraft_pptx::is_encrypted(bytes) {
            return Err(PlayerError::Encrypted);
        }
        let (mut pres, lost_slides, import_warnings) =
            deckcraft_pptx::import_report(bytes).map_err(|e| PlayerError::Import(e.to_string()))?;

        load_embedded_fonts(&pres);

        let raw_scan = inspect::scan_raw_pptx(bytes);
        inspect::strip_model3d_fallback_animations(&mut pres, &raw_scan);
        let unsupported = inspect::find_unsupported(&pres, &raw_scan, &lost_slides, &import_warnings);

        let pres = Arc::new(pres);
        let show = ShowState::new(&pres);
        let timeline = build_timeline(&pres, show.slide);

        let mut player = Self {
            pres,
            show,
            timeline,
            media: media::SlideMedia::default(),
            cache: render::SlideCache::default(),
            step_clock_origin: 0.0,
            last_step_t: 0.0,
            unsupported,
            lost_slides,
            import_warnings,
        };
        player.enter_current_slide(0.0);
        Ok(player)
    }

    pub fn unsupported(&self) -> &[UnsupportedItem] {
        &self.unsupported
    }

    pub fn report(&self) -> DeckReport {
        inspect::build_report(
            &self.pres,
            &self.unsupported,
            &self.lost_slides,
            &self.import_warnings,
        )
    }

    pub fn slide_count(&self) -> usize {
        self.pres.slides.len()
    }

    pub fn slide_size(&self) -> (f64, f64) {
        (self.pres.slide_size.width, self.pres.slide_size.height)
    }

    pub fn position(&self) -> Position {
        let auto_offset = usize::from(self.timeline.step_is_auto(0));
        Position {
            slide: self.show.slide,
            step: self.show.step.saturating_sub(auto_offset),
            steps: self.timeline.steps().saturating_sub(auto_offset),
            playing_step: self.show.playing,
            ended: self.show.ended,
        }
    }

    pub fn next(&mut self) -> StepOutcome {
        let prev_slide = self.show.slide;
        if self.show.playing {
            // Complete an active step (auto-start or click-started) so Next never requires an
            // extra press to acknowledge an animation that already started.
            self.show.step_done(&self.pres);
        }
        let action = self.show.next(&self.pres);
        self.after_nav(prev_slide, action);
        action.into()
    }

    pub fn back(&mut self) -> StepOutcome {
        let prev_slide = self.show.slide;
        let action = self.show.prev(&self.pres);
        self.after_nav(prev_slide, action);
        action.into()
    }

    pub fn goto(&mut self, slide: usize) -> StepOutcome {
        let prev_slide = self.show.slide;
        let action = self.show.goto(&self.pres, slide);
        self.after_nav(prev_slide, action);
        action.into()
    }

    /// Triggers an interactive click on `shape_id` at `at_time` seconds on the current step clock
    /// (e.g. `togglePause` on a video). Never blocks waiting for the decoder.
    pub fn click_shape(&mut self, shape_id: u32, at_time: f64) -> bool {
        let slide_t = self.slide_time(at_time);
        let id = ShapeId(shape_id);
        let Some(slide) = self.pres.slides.get(self.show.slide) else {
            return false;
        };
        let triggered_media: Vec<String> = slide
            .animations
            .iter()
            .filter(|a| a.trigger == Some(id) && a.class == AnimClass::Media && a.shape == id)
            .map(|a| a.effect.clone())
            .collect();
        if !triggered_media.is_empty() {
            for eff in triggered_media {
                self.media.apply_cue(&self.pres, self.show.slide, id, &eff, slide_t);
            }
            return true;
        }
        if self.media.has_media_on_slide(&self.pres, self.show.slide, id) {
            self.media.apply_cue(&self.pres, self.show.slide, id, "pause", slide_t);
            return true;
        }
        false
    }

    /// Renders the current slide at `time_secs` (seconds since the current step began) into an
    /// RGBA8 image of `width` x `height` pixels, using the backdrop/band cache and prefetching
    /// the next slide's backdrop in the background.
    pub fn render_frame(&mut self, time_secs: f64, width: u32, height: u32) -> FrameImage {
        let t = if time_secs.is_finite() { time_secs.max(0.0) } else { 0.0 };
        let media_t = self.slide_time(t);
        self.fire_step_media_cues(t);
        let next_slide = self.show.peek_next(&self.pres);
        render::render_current(
            &self.pres,
            &self.show,
            &self.timeline,
            &mut self.media,
            Some(&mut self.cache),
            next_slide,
            t,
            media_t,
            width,
            height,
        )
    }

    /// Renders the exact same frame without reading or writing the cache, for cache equivalence
    /// verification.
    pub fn render_frame_uncached(&mut self, time_secs: f64, width: u32, height: u32) -> FrameImage {
        let t = if time_secs.is_finite() { time_secs.max(0.0) } else { 0.0 };
        let media_t = self.slide_time(t);
        self.fire_step_media_cues(t);
        render::render_current(
            &self.pres,
            &self.show,
            &self.timeline,
            &mut self.media,
            None,
            None,
            t,
            media_t,
            width,
            height,
        )
    }

    /// Mixes stereo interleaved f32 PCM for `[start_secs, start_secs + duration_secs)` relative to
    /// the current step clock, keeping media on its continuous slide clock across steps.
    pub fn audio_at(&mut self, start_secs: f64, duration_secs: f64, sample_rate: u32) -> AudioSlice {
        let start = if start_secs.is_finite() { start_secs.max(0.0) } else { 0.0 };
        let dur = if duration_secs.is_finite() { duration_secs.max(0.0) } else { 0.0 };
        self.fire_step_media_cues(start + dur);
        let slide_start = self.step_clock_origin + start;
        let samples = self.media.mix_window(slide_start, dur, sample_rate.max(1));
        AudioSlice { sample_rate: sample_rate.max(1), channels: 2, samples }
    }

    fn slide_time(&mut self, step_t: f64) -> f64 {
        let t = if step_t.is_finite() { step_t.max(0.0) } else { 0.0 };
        self.last_step_t = self.last_step_t.max(t);
        self.step_clock_origin + t
    }

    fn after_nav(&mut self, prev_slide: usize, action: ShowAction) {
        if self.show.ended {
            self.step_clock_origin = 0.0;
            self.last_step_t = 0.0;
            self.media.stop_all();
            self.cache.clear_current();
            return;
        }
        match action {
            ShowAction::Slide(_) => {
                if self.show.slide != prev_slide || self.show.step == 0 {
                    self.step_clock_origin = 0.0;
                    self.last_step_t = 0.0;
                    self.timeline = build_timeline(&self.pres, self.show.slide);
                    self.cache.on_slide_change(&self.pres, self.show.slide, self.show.peek_next(&self.pres));
                    self.enter_current_slide(0.0);
                }
            }
            ShowAction::PlayStep(step) => {
                self.step_clock_origin += self.last_step_t;
                self.last_step_t = 0.0;
                let cues = self.timeline.media_cues(step, f64::NEG_INFINITY, 0.0);
                self.run_cues(&cues, self.step_clock_origin);
            }
            ShowAction::FinishStep(step) => {
                let cues = self.timeline.media_cues(step, f64::NEG_INFINITY, f64::INFINITY);
                self.run_cues(&cues, self.step_clock_origin);
            }
            ShowAction::StepBack(_) => {
                self.step_clock_origin = 0.0;
                self.last_step_t = 0.0;
                self.media.stop_all();
                self.enter_current_slide(0.0);
            }
            ShowAction::End | ShowAction::Exit => {
                self.step_clock_origin = 0.0;
                self.last_step_t = 0.0;
                self.media.stop_all();
                self.cache.clear_current();
            }
            ShowAction::None => {}
        }
    }

    fn enter_current_slide(&mut self, at_time: f64) {
        self.media.enter_slide(&self.pres, self.show.slide, at_time);
        if self.show.playing {
            let cues = self.timeline.media_cues(self.show.step, f64::NEG_INFINITY, 0.0);
            self.run_cues(&cues, at_time);
        }
    }

    fn fire_step_media_cues(&mut self, up_to_time: f64) {
        if !self.show.playing {
            return;
        }
        let cues = self.timeline.media_cues(self.show.step, f64::NEG_INFINITY, up_to_time);
        self.run_cues(&cues, self.step_clock_origin);
    }

    fn run_cues(&mut self, cues: &[deckcraft_anim::EffectTiming], step_origin: f64) {
        let Some(slide) = self.pres.slides.get(self.show.slide) else {
            return;
        };
        for cue in cues {
            let Some(anim) = slide.animations.get(cue.anim) else { continue };
            let cue_time = step_origin + cue.start;
            self.media.apply_cue_once(
                &self.pres,
                self.show.slide,
                cue.anim,
                cue.shape,
                &anim.effect,
                cue_time,
            );
        }
    }
}

fn load_embedded_fonts(pres: &Presentation) {
    let db = FontDb::global();
    for ef in &pres.embedded_fonts {
        for media_id in ef.faces().into_iter().flatten() {
            if let Some(item) = pres.media(media_id)
                && let Some(sfnt) = deckcraft_fonts::embedded_sfnt(&item.data)
            {
                db.add_font(sfnt.to_vec());
            }
        }
    }
}

pub(crate) fn build_timeline(pres: &Presentation, slide_idx: usize) -> Timeline {
    let Some(slide) = pres.slides.get(slide_idx) else {
        return Timeline::default();
    };
    let rctx = resolve::Ctx::for_slide(pres, slide);
    let scheme = rctx.as_ref().map(|c| &c.scheme);
    Timeline::with(
        slide,
        pres.slide_size.width,
        pres.slide_size.height,
        scheme,
        &|id| {
            let ctx = rctx.as_ref()?;
            let sh = slide.shape(id)?;
            Some(resolve::xfrm(ctx, sh))
        },
    )
}
