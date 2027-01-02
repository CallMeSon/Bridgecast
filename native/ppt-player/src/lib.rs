//! Headless PowerPoint (`.pptx`) playback engine for Bridgecast.
//!
//! Wraps DeckCraft's pure-Rust import, model, animation, font, text, media and render crates into
//! a minimal playback interface: open a file, list unsupported items before a show, step through
//! slides and clicks, render a frame at any timestamp and size, and pull synchronized PCM audio.

mod audio_stream;
mod aptos;
mod cover;
mod inspect;
mod layers;
mod media;
mod model3d;
mod morph;
mod notices;
mod render;
mod svg;
mod transition;

use std::path::Path;
use std::sync::{Arc, Mutex};

use deckcraft_anim::{ShowAction, ShowState, Timeline};
use cover::{Covers, SlideTimeline};
use deckcraft_fonts::FontDb;
use deckcraft_model::{AnimClass, Presentation, ShapeId, resolve};

pub use inspect::{DeckReport, FontUsage, OperatorNotice, SlideSummary, UnsupportedItem};
pub use media::{Press, Sound};
pub use model3d::GpuInfo;
pub use render::FrameImage;

const OLE2_MAGIC: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

fn is_legacy_ext(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("ppt") || e.eq_ignore_ascii_case("pps"))
}

#[derive(Debug)]
pub enum PlayerError {
    Io(std::io::Error),
    Encrypted,
    OldFormat,
    Import(String),
}

impl std::fmt::Display for PlayerError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            PlayerError::Io(e) => write!(f, "failed to read file: {e}"),
            PlayerError::Encrypted => write!(f, "presentation is password-protected"),
            PlayerError::OldFormat => write!(f, "old binary PowerPoint format (.ppt/.pps)"),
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

/// A slide transition that is playing.
struct Running {
    kind: String,
    option: String,
    /// The last picture shown before it.
    from: FrameImage,
    /// The new slide at step 0, drawn with the first picture of the transition.
    to: Option<FrameImage>,
    /// The latest time asked for.
    seen: f64,
    /// Set while a Morph can be drawn; without it the pictures are mixed by `kind`.
    morph: Option<morph::Morph>,
}

pub struct Player {
    pres: Arc<Presentation>,
    show: ShowState,
    timeline: SlideTimeline,
    media: Arc<Mutex<media::SlideMedia>>,
    models: model3d::Model3dHost,
    cache: render::SlideCache,
    /// Monotonic slide clock (seconds since slide entry) at the start of the current step.
    step_clock_origin: f64,
    /// Largest `step_t` observed in the current step, so advancing steps keeps media running.
    last_step_t: f64,
    unsupported: Vec<UnsupportedItem>,
    lost_slides: Vec<String>,
    import_warnings: Vec<String>,
    /// The fonts the file asks for, as they were found when it opened.
    fonts: Vec<FontUsage>,
    /// Seconds of the current step clock taken by the transition: the slide's own clock starts
    /// after them.
    lead: f64,
    running: Option<Running>,
    /// Kept only while the next slide has a transition.
    last_frame: Option<FrameImage>,
}

impl Player {
    pub fn open(path: &Path) -> Result<Self, PlayerError> {
        let bytes = std::fs::read(path).map_err(PlayerError::Io)?;
        if is_legacy_ext(path) && !deckcraft_pptx::is_encrypted(&bytes) {
            return Err(PlayerError::OldFormat);
        }
        Self::from_bytes(&bytes)
    }

    /// `open`, with the font files in `fonts` (subfolders too) available as well: fonts a deck
    /// needs that this computer does not have installed.
    pub fn open_with_font_dir(path: &Path, fonts: &Path) -> Result<Self, PlayerError> {
        let bytes = std::fs::read(path).map_err(PlayerError::Io)?;
        if is_legacy_ext(path) && !deckcraft_pptx::is_encrypted(&bytes) {
            return Err(PlayerError::OldFormat);
        }
        Self::load(&bytes, model3d::GpuMode::Auto, Some(fonts))
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, PlayerError> {
        Self::from_bytes_with_gpu(bytes, model3d::GpuMode::Auto)
    }

    fn from_bytes_with_gpu(bytes: &[u8], gpu_mode: model3d::GpuMode) -> Result<Self, PlayerError> {
        Self::load(bytes, gpu_mode, None)
    }

    fn load(bytes: &[u8], gpu_mode: model3d::GpuMode, fonts: Option<&Path>) -> Result<Self, PlayerError> {
        if deckcraft_pptx::is_encrypted(bytes) {
            return Err(PlayerError::Encrypted);
        }
        if bytes.starts_with(&OLE2_MAGIC) {
            return Err(PlayerError::OldFormat);
        }
        let repointed = svg::add_raster_refs(bytes);
        let bytes = match &repointed {
            Ok(Some(patched)) => patched.as_slice(),
            _ => bytes,
        };
        let (mut pres, lost_slides, import_warnings) =
            deckcraft_pptx::import_report(bytes).map_err(|e| PlayerError::Import(e.to_string()))?;

        load_embedded_fonts(&pres);
        if let Some(dir) = fonts {
            inspect::load_font_dir(&pres, dir).map_err(PlayerError::Io)?;
        }

        let fonts = inspect::stand_in_for_aptos(&mut pres);

        let raw_scan = inspect::scan_raw_pptx(bytes);
        inspect::strip_model3d_fallback_animations(&mut pres, &raw_scan);
        inspect::number_splits(&mut pres, &raw_scan);
        let mut models = model3d::Model3dHost::new(bytes, gpu_mode);
        let model_issues = models.take_issues();
        let svg_issues = svg::draw(&mut pres);
        let mut unsupported = inspect::find_unsupported(
            &pres,
            &raw_scan,
            &fonts,
            &models,
            &model_issues,
            &lost_slides,
            &import_warnings,
        );
        unsupported.extend(svg_issues);
        if let Err(e) = repointed {
            unsupported.push(UnsupportedItem {
                slide: 0,
                kind: "svg_picture".into(),
                detail: format!("SVG pictures without a PNG are not drawn: {e}"),
                operator: Some("Some vector pictures could not be drawn.".into()),
            });
        }

        let pres = Arc::new(pres);
        let show = ShowState::new(&pres);
        let timeline = build_timeline(&pres, show.slide);

        let mut player = Self {
            media: Arc::new(Mutex::new(media::SlideMedia::new(Arc::clone(&pres)))),
            pres,
            show,
            timeline,
            models,
            cache: render::SlideCache::default(),
            step_clock_origin: 0.0,
            last_step_t: 0.0,
            unsupported,
            lost_slides,
            import_warnings,
            fonts,
            lead: 0.0,
            running: None,
            last_frame: None,
        };
        player.enter_current_slide(0.0);
        player.set_press_ends();
        Ok(player)
    }

    pub fn unsupported(&self) -> &[UnsupportedItem] {
        &self.unsupported
    }

    pub fn gpu_info(&self) -> Option<&GpuInfo> {
        self.models.gpu_info()
    }

    pub fn gpu_memory_bytes(&self) -> u64 {
        self.models.gpu_memory_bytes()
    }

    /// Blocks until the 3D models being prepared are ready. For the probe, never during a show.
    pub fn finish_loading(&mut self) {
        self.models.finish_loading();
        self.unsupported.extend(self.models.take_issues());
    }

    pub fn report(&self) -> DeckReport {
        inspect::build_report(
            &self.pres,
            &self.fonts,
            &self.models,
            &self.unsupported,
            &self.lost_slides,
            &self.import_warnings,
        )
    }

    /// Plain-English notices for the operator describing what differs from PowerPoint.
    pub fn operator_report(&self) -> Vec<OperatorNotice> {
        inspect::operator_report(&self.unsupported)
    }

    /// Renders `slide` (0-based) in its resting state with every shape in place and no animation
    /// state, matching PowerPoint's own slide export.
    pub fn render_static_slide(&self, slide: usize, width: u32, height: u32) -> FrameImage {
        render::render_static(&self.pres, slide, width, height)
    }

    /// Speaker notes text for each slide in show order (empty string when none).
    pub fn slide_notes(&self) -> Vec<String> {
        self.pres
            .slides
            .iter()
            .map(|s| if s.notes.is_empty() { String::new() } else { s.notes.text() })
            .collect()
    }

    /// Manual on-click animation count for each slide, matching `Player::next` steps.
    pub fn slide_clicks(&self) -> Vec<usize> {
        (0..self.pres.slides.len())
            .map(|idx| {
                let tl = build_timeline(&self.pres, idx);
                tl.steps().saturating_sub(usize::from(tl.step_is_auto(0)))
            })
            .collect()
    }

    /// Hidden flag for each slide in show order.
    pub fn slide_hidden(&self) -> Vec<bool> {
        self.pres.slides.iter().map(|s| s.hidden).collect()
    }

    /// True when no slide has animations, transitions, media or 3D models.
    pub fn is_static(&self) -> bool {
        for slide in &self.pres.slides {
            if !slide.animations.is_empty() {
                return false;
            }
            if slide.transition.as_ref().is_some_and(has_transition) {
                return false;
            }
            let mut dynamic = false;
            deckcraft_model::walk(&slide.shapes, &mut |shape, _| {
                if matches!(
                    shape.kind,
                    deckcraft_model::ShapeKind::Media(_) | deckcraft_model::ShapeKind::Model3d { .. }
                ) {
                    dynamic = true;
                }
            });
            if dynamic {
                return false;
            }
        }
        true
    }

    /// The lines of each text box of a slide: paragraph, first and past-last character.
    pub fn line_breaks(&self, slide: usize) -> Vec<Vec<(usize, usize, usize)>> {
        deckcraft_render::place_slide(&self.pres, slide)
            .texts
            .iter()
            .map(|t| t.layout.lines.iter().map(|l| (l.para, l.start, l.end)).collect())
            .collect()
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

    /// Manual click index (`0..=clicks`) for `position` events, matching PowerPoint's
    /// `View.GetClickIndex()` without ever returning `-1`.
    pub fn click_index(&self) -> usize {
        let auto_offset = usize::from(self.timeline.step_is_auto(0));
        (self.show.step + usize::from(self.show.playing)).saturating_sub(auto_offset)
    }

    /// True when on the last click of the last visible slide (so `next` would end the show).
    pub fn at_last_step(&self) -> bool {
        let done = self.show.step + usize::from(self.show.playing);
        done >= self.timeline.steps() && self.show.peek_next(&self.pres).is_none()
    }

    /// True when on the first visible slide (or before it) at click index 0 (`prev` is a no-op).
    pub fn at_first_step(&self) -> bool {
        self.click_index() == 0
            && self.show.visible_step(&self.pres, self.show.slide, false, 1).is_none()
    }

    /// True while the current slide still changes visually over time after `time_secs` (a running
    /// transition, active or repeating animation, playing video, or loading/animated 3D model).
    pub fn is_moving(&self, time_secs: f64) -> bool {
        let t = if time_secs.is_finite() { time_secs.max(0.0) } else { 0.0 };
        if self.running.is_some() || t < self.busy_secs() {
            return true;
        }
        if self.show.playing && self.timeline.step_duration(self.show.step).is_infinite() {
            return true;
        }
        let slide_t = self.step_clock_origin + (t - self.lead).max(0.0);
        media::lock(&self.media).has_playing_video_at(slide_t) || self.models.is_moving(self.show.slide)
    }

    /// The sound of this player, for a thread of its own: it goes on while a picture is drawn.
    /// A press then goes `hold_step`, the press itself, its first picture, `start_step`.
    pub fn sound(&self) -> Sound {
        Sound(Arc::clone(&self.media))
    }

    /// Before a press at `time_secs`: clips that go on keep playing, clips it starts wait for
    /// `start_step`.
    pub fn hold_step(&mut self, time_secs: f64) {
        let t = (time_secs - self.lead).max(0.0);
        self.last_step_t = self.last_step_t.max(t);
        media::lock(&self.media).hold(self.step_clock_origin + t <= 0.0);
    }

    /// The first picture of a step is out, `late` seconds after the press, and sound is already
    /// sent for the next `sent` seconds. Starts the step clock and gives the slide clock: below 0
    /// until the transition is over.
    pub fn start_step(&mut self, late: f64, sent: f64) -> f64 {
        // A slide that starts has no time before its first picture.
        let late = if self.step_clock_origin > 0.0 { late } else { 0.0 };
        self.step_clock_origin += late;
        media::lock(&self.media).release(late, (sent - self.lead).max(0.0));
        self.step_clock_origin - self.lead
    }

    /// Notes which sound the next press ends, for `Sound::press`.
    fn set_press_ends(&mut self) {
        let step = self.show.step + usize::from(self.show.playing);
        let next_ends = if step < self.timeline.steps() {
            let animations = self.pres.slides.get(self.show.slide).map(|s| &s.animations);
            let cues = self.timeline.media_cues(step, f64::NEG_INFINITY, 0.0);
            let ends = cues.iter().filter(|c| {
                let anim = animations.and_then(|a| a.get(c.anim));
                anim.is_some_and(|a| matches!(a.effect.as_str(), "pause" | "stop"))
            });
            Some(ends.map(|c| c.shape).collect())
        } else if self.at_last_step() {
            Some(Vec::new())
        } else {
            None
        };
        let back_ends = !self.at_first_step();
        let mut media = media::lock(&self.media);
        media.next_ends = next_ends;
        media.back_ends = back_ends;
    }

    /// Seconds from `time_secs` until `auto_advance` can fire, or `None` when the slide waits for
    /// a press or is already on the last click of the last visible slide.
    pub fn auto_advance_wait(&self, time_secs: f64) -> Option<f64> {
        if self.at_last_step() {
            return None;
        }
        let after = self.show.advance_after(&self.pres)?;
        let t = if time_secs.is_finite() { time_secs.max(0.0) } else { 0.0 };
        let due_after = (after - self.step_clock_origin).max(0.0) + self.lead;
        let due = due_after.max(self.busy_secs());
        Some((due - t).max(0.0))
    }

    /// A press. During a transition it ends it at once and then counts as the next press.
    pub fn next(&mut self) -> StepOutcome {
        self.end_transition();
        self.advance()
    }

    /// Advances a slide whose time is up and whose animations have ended (the slide's "After"
    /// timing). Call it with every frame's `time_secs`; anything but `None` starts the step clock
    /// again, as after `next`.
    pub fn auto_advance(&mut self, time_secs: f64) -> StepOutcome {
        let Some(after) = self.show.advance_after(&self.pres) else {
            return StepOutcome::None;
        };
        let t = time_secs - self.lead;
        // NaN and the transition both wait.
        if !(t >= 0.0)
            || (self.show.playing && t < self.timeline.step_duration(self.show.step))
            || self.step_clock_origin + t < after
        {
            return StepOutcome::None;
        }
        self.running = None;
        self.last_step_t = self.last_step_t.max(t);
        self.advance()
    }

    /// The current slide's "After" time in seconds, `None` when it waits for a press.
    pub fn advance_after_secs(&self) -> Option<f64> {
        self.show.advance_after(&self.pres)
    }

    /// Seconds on the frame clock until the transition and the running animations have ended. A
    /// repeating animation never ends and does not count.
    pub fn busy_secs(&self) -> f64 {
        let step = if self.show.playing { self.timeline.step_duration(self.show.step) } else { 0.0 };
        self.lead + if step.is_finite() { step } else { 0.0 }
    }

    /// Length of the transition that is playing, 0 without one.
    pub fn transition_secs(&self) -> f64 {
        if self.running.is_some() { self.lead } else { 0.0 }
    }

    /// Shape pictures drawn for the shown frames so far. A moving or fading shape is drawn once
    /// and then placed.
    pub fn shapes_drawn(&self) -> usize {
        self.cache.drawn
    }

    /// Bytes of decoded sound held.
    pub fn audio_memory_bytes(&self) -> usize {
        media::lock(&self.media).audio_memory_bytes()
    }

    fn advance(&mut self) -> StepOutcome {
        let prev_slide = self.show.slide;
        if self.show.playing {
            // Complete an active step (auto-start or click-started) so Next never requires an
            // extra press to acknowledge an animation that already started.
            self.show.step_done(&self.pres);
        }
        let morph = self.leaving_for_morph();
        let action = self.show.next(&self.pres);
        self.after_nav(prev_slide, action);
        if let ShowAction::Slide(_) = action {
            self.start_transition(morph);
        }
        // A picture of a slide left behind must not start a later transition.
        if self.show.slide != prev_slide {
            self.last_frame = None;
        }
        action.into()
    }

    /// The current slide as it stands, when the next one comes in with Morph.
    fn leaving_for_morph(&self) -> Option<morph::Morph> {
        let next = self.pres.slides.get(self.show.peek_next(&self.pres)?)?;
        if next.transition.as_ref().is_none_or(|t| t.kind != "morph") {
            return None;
        }
        // Offsets stay in points: the frame size does not matter here.
        let state = render::shape_states(&self.show, &self.timeline, 1000.0, 0.0);
        morph::Morph::leaving(&self.pres, self.show.slide, &state)
    }

    fn start_transition(&mut self, morph: Option<morph::Morph>) {
        let Some(t) = self.pres.slides.get(self.show.slide).and_then(|s| s.transition.as_ref()) else {
            return;
        };
        if !has_transition(t) {
            return;
        }
        let Some(from) = self.last_frame.take() else {
            return;
        };
        self.lead = f64::from(t.duration_ms) / 1000.0;
        self.running = Some(Running {
            kind: t.kind.clone(),
            option: t.option.clone(),
            from,
            to: None,
            seen: 0.0,
            morph,
        });
    }

    /// Cuts a running transition short: the new slide's clock starts where it was last seen, and
    /// its finished picture is what the next transition starts from.
    fn end_transition(&mut self) {
        if let Some(run) = self.running.take() {
            self.lead = run.seen;
            self.last_frame = run.to;
        }
    }

    pub fn back(&mut self) -> StepOutcome {
        self.end_transition();
        self.last_frame = None;
        let prev_slide = self.show.slide;
        let action = self.show.prev(&self.pres);
        self.after_nav(prev_slide, action);
        action.into()
    }

    pub fn goto(&mut self, slide: usize) -> StepOutcome {
        self.end_transition();
        self.last_frame = None;
        let prev_slide = self.show.slide;
        let action = self.show.goto(&self.pres, slide);
        if matches!(action, ShowAction::Slide(_)) {
            // Match PowerPoint's GotoSlide(index, ResetSlide=msoTrue): always start the target
            // slide fresh at step 0, even if the show visited it earlier.
            self.show.step = 0;
            self.show.playing = !self.pres.show.without_animation
                && ShowState::timeline(&self.pres, slide).step_is_auto(0);
        }
        self.after_nav(prev_slide, action);
        action.into()
    }

    /// Triggers an interactive click on `shape_id` at `at_time` seconds on the current step clock
    /// (e.g. `togglePause` on a video). Never blocks waiting for the decoder.
    pub fn click_shape(&mut self, shape_id: u32, at_time: f64) -> bool {
        let slide_t = self.slide_time((at_time - self.lead).max(0.0));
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
                media::lock(&self.media).apply_cue(id, &eff, slide_t);
            }
            return true;
        }
        let mut media = media::lock(&self.media);
        let found = media.has_media_on_slide(id);
        if found {
            media.apply_cue(id, "pause", slide_t);
        }
        found
    }

    /// Renders the current slide at `time_secs` (seconds since the current step began) into an
    /// RGBA8 image of `width` x `height` pixels, using the backdrop/band cache and prefetching
    /// the next slide's backdrop in the background.
    pub fn render_frame(&mut self, time_secs: f64, width: u32, height: u32) -> FrameImage {
        let t = if time_secs.is_finite() { time_secs.max(0.0) } else { 0.0 };
        if let Some(frame) = self.transition_frame(t, width, height) {
            return frame;
        }
        let t = (t - self.lead).max(0.0);
        let frame = self.draw(t, width, height);
        let next = self.show.peek_next(&self.pres);
        if next
            .and_then(|i| self.pres.slides.get(i))
            .and_then(|s| s.transition.as_ref())
            .is_some_and(has_transition)
        {
            match &mut self.last_frame {
                Some(last) => last.clone_from(&frame),
                None => self.last_frame = Some(frame.clone()),
            }
        }
        frame
    }

    /// The picture of the running transition at `t`, `None` once it is over.
    fn transition_frame(&mut self, t: f64, width: u32, height: u32) -> Option<FrameImage> {
        let mut run = self.running.take()?;
        if t >= self.lead || run.from.width != width || run.from.height != height {
            return None;
        }
        run.seen = t;
        if run.to.is_none() {
            run.to = Some(self.draw(0.0, width, height));
        }
        let to = run.to.as_ref()?;
        let morphed = run.morph.as_ref().map(|morph| {
            if t <= 0.0 {
                return Some(run.from.image.clone());
            }
            let scale = render::fit_transform(&self.pres, width, height).0;
            let state = render::shape_states(&self.show, &self.timeline, scale, 0.0);
            morph.frame(&self.pres, self.show.slide, t / self.lead, (width, height), &state)
        });
        if matches!(morphed, Some(None)) {
            run.morph = None;
            self.unsupported.push(UnsupportedItem {
                slide: self.show.slide + 1,
                kind: "transition".into(),
                detail: "Morph could not be drawn, played as a fade".into(),
                operator: Some("Morph transition plays as a simple fade.".into()),
            });
        }
        let image = morphed.flatten().unwrap_or_else(|| {
            transition::compose(
                &run.from.image,
                &to.image,
                render::slide_area(&self.pres, width, height),
                &run.kind,
                &run.option,
                t / self.lead,
            )
        });
        let frame = FrameImage { width, height, image };
        self.running = Some(run);
        Some(frame)
    }

    /// The current slide at `t` seconds of its own step clock.
    fn draw(&mut self, t: f64, width: u32, height: u32) -> FrameImage {
        let media_t = self.step_clock_origin + t;
        self.last_step_t = self.last_step_t.max(t);
        media::lock(&self.media).fire_cues(media_t);
        let next_slide = self.show.peek_next(&self.pres);
        self.models.prepare_near(self.show.slide, next_slide);
        let frame = render::render_current(
            &self.pres,
            &self.show,
            &self.timeline,
            &self.media,
            &mut self.models,
            Some(&mut self.cache),
            next_slide,
            t,
            media_t,
            width,
            height,
        );
        // A device lost mid-show, or a model that failed to prepare.
        self.unsupported.extend(self.models.take_issues());
        frame
    }

    /// Renders the exact same frame without reading or writing the cache, for cache equivalence
    /// verification.
    pub fn render_frame_uncached(&mut self, time_secs: f64, width: u32, height: u32) -> FrameImage {
        let t = if time_secs.is_finite() { time_secs.max(0.0) } else { 0.0 };
        if let Some(frame) = self.transition_frame(t, width, height) {
            return frame;
        }
        let t = (t - self.lead).max(0.0);
        let media_t = self.slide_time(t);
        media::lock(&self.media).fire_cues(media_t);
        render::render_current(
            &self.pres,
            &self.show,
            &self.timeline,
            &self.media,
            &mut self.models,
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
        let rate = sample_rate.max(1);
        // Silent until the transition is over.
        let quiet = (self.lead - start).clamp(0.0, dur);
        let start = (start - self.lead).max(0.0);
        let mut samples = vec![0.0; (quiet * f64::from(rate)).round() as usize * 2];
        if dur > quiet {
            let slide_start = self.step_clock_origin + start;
            let mut media = media::lock(&self.media);
            media.fire_cues(slide_start + dur - quiet);
            samples.extend(media.mix_window(slide_start, dur - quiet, rate));
        }
        AudioSlice { sample_rate: rate, channels: 2, samples }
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
            self.lead = 0.0;
            media::lock(&self.media).stop_all();
            self.models.release_all();
            self.cache.clear_current();
            return;
        }
        match action {
            ShowAction::Slide(_) => {
                if self.show.slide != prev_slide || self.show.step == 0 {
                    self.step_clock_origin = 0.0;
                    self.last_step_t = 0.0;
                    self.lead = 0.0;
                    self.timeline = build_timeline(&self.pres, self.show.slide);
                    let next = self.show.peek_next(&self.pres);
                    self.cache.on_slide_change(self.show.slide);
                    self.models.prepare_near(self.show.slide, next);
                    self.enter_current_slide(0.0);
                } else {
                    self.step_clock_origin += self.last_step_t;
                    self.last_step_t = 0.0;
                    self.lead = 0.0;
                }
            }
            ShowAction::PlayStep(step) => {
                self.step_clock_origin += self.last_step_t;
                self.last_step_t = 0.0;
                self.lead = 0.0;
                self.start_cues(step);
            }
            ShowAction::FinishStep(_) => media::lock(&self.media).fire_cues(f64::INFINITY),
            ShowAction::StepBack(_) => {
                self.step_clock_origin = 0.0;
                self.last_step_t = 0.0;
                self.lead = 0.0;
                self.enter_current_slide(0.0);
            }
            ShowAction::End | ShowAction::Exit => {
                self.step_clock_origin = 0.0;
                self.last_step_t = 0.0;
                media::lock(&self.media).stop_all();
                self.models.release_all();
                self.cache.clear_current();
            }
            ShowAction::None => {}
        }
        self.set_press_ends();
    }

    fn enter_current_slide(&mut self, at_time: f64) {
        media::lock(&self.media).enter_slide(self.show.slide, at_time);
        self.models
            .prepare_near(self.show.slide, self.show.peek_next(&self.pres));
        if self.show.playing {
            self.start_cues(self.show.step);
        }
    }

    /// The media effects of `step`, which starts now.
    fn start_cues(&mut self, step: usize) {
        let cues = self.timeline.media_cues(step, f64::NEG_INFINITY, f64::INFINITY);
        let mut media = media::lock(&self.media);
        media.set_cues(&cues, self.step_clock_origin);
        media.fire_cues(self.step_clock_origin);
    }
}

/// The decoders of a slide end with the player, whoever still holds its `Sound`.
impl Drop for Player {
    fn drop(&mut self) {
        self.media.lock().unwrap_or_else(|e| e.into_inner()).stop_all();
    }
}

/// A plain Cut, or a transition without a length, shows the new slide at once.
fn has_transition(t: &deckcraft_model::anim::Transition) -> bool {
    let instant = t.kind == "cut" && t.option != "throughBlack";
    !matches!(t.kind.as_str(), "" | "none") && !instant && t.duration_ms > 0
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

pub(crate) fn build_timeline(pres: &Presentation, slide_idx: usize) -> SlideTimeline {
    let Some(slide) = pres.slides.get(slide_idx) else {
        return SlideTimeline::default();
    };
    let rctx = resolve::Ctx::for_slide(pres, slide);
    let scheme = rctx.as_ref().map(|c| &c.scheme);
    let (stand_in, covers) = Covers::stand_in(slide);
    let timeline = Timeline::with(
        &stand_in,
        pres.slide_size.width,
        pres.slide_size.height,
        scheme,
        &|id| {
            let ctx = rctx.as_ref()?;
            let sh = slide.shape(id)?;
            Some(resolve::xfrm(ctx, sh))
        },
    );
    SlideTimeline { timeline, covers }
}

#[cfg(test)]
mod model3d_tests {
    use super::*;
    use std::time::{Duration, Instant};

    use deckcraft_model::{ColorRef, Fill, Rgba, Shape, Slide, Xfrm};

    fn solid_png(r: u8, g: u8, b: u8) -> Vec<u8> {
        let mut pixels = Vec::with_capacity(16);
        for _ in 0..4 {
            pixels.extend_from_slice(&[r, g, b, 255]);
        }
        deckcraft_render::Image { width: 2, height: 2, pixels }.to_png()
    }

    /// Builds a valid ~2.5 KB GLB with 2 triangles, 2 bones, a 1.0 s looping translation
    /// animation, and `KHR_materials_pbrSpecularGlossiness` with an embedded diffuse PNG.
    /// With `metal`, a metallic-roughness material with a metal and roughness texture instead.
    fn build_tiny_skinned_glb(metal: bool) -> Vec<u8> {
        let mut bin = Vec::new();
        let mut views = Vec::new();
        let mut push_view = |data: &[u8]| -> usize {
            while bin.len() % 4 != 0 {
                bin.push(0);
            }
            let off = bin.len();
            bin.extend_from_slice(data);
            let idx = views.len();
            views.push(serde_json::json!({
                "buffer": 0,
                "byteOffset": off,
                "byteLength": data.len(),
            }));
            idx
        };

        let indices: [u16; 6] = [0, 1, 2, 0, 2, 3];
        let mut idx_bytes = Vec::new();
        for i in indices {
            idx_bytes.extend_from_slice(&i.to_le_bytes());
        }
        let bv_idx = push_view(&idx_bytes);

        let positions: [[f32; 3]; 4] = [
            [-0.18, -0.18, 0.0],
            [0.18, -0.18, 0.0],
            [0.18, 0.18, 0.0],
            [-0.18, 0.18, 0.0],
        ];
        let mut pos_bytes = Vec::new();
        for p in positions {
            for f in p {
                pos_bytes.extend_from_slice(&f.to_le_bytes());
            }
        }
        let bv_pos = push_view(&pos_bytes);

        let mut norm_bytes = Vec::new();
        for _ in 0..4 {
            for f in [0.0f32, 0.0, 1.0] {
                norm_bytes.extend_from_slice(&f.to_le_bytes());
            }
        }
        let bv_norm = push_view(&norm_bytes);

        let mut uv_bytes = Vec::new();
        for uv in [[0.0f32, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]] {
            for f in uv {
                uv_bytes.extend_from_slice(&f.to_le_bytes());
            }
        }
        let bv_uv = push_view(&uv_bytes);

        let joints_bytes: [u8; 16] = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
        let bv_joints = push_view(&joints_bytes);

        let mut weight_bytes = Vec::new();
        for _ in 0..4 {
            for f in [1.0f32, 0.0, 0.0, 0.0] {
                weight_bytes.extend_from_slice(&f.to_le_bytes());
            }
        }
        let bv_weights = push_view(&weight_bytes);

        let mut ibm_bytes = Vec::new();
        for _ in 0..2 {
            for f in glam::Mat4::IDENTITY.to_cols_array() {
                ibm_bytes.extend_from_slice(&f.to_le_bytes());
            }
        }
        let bv_ibm = push_view(&ibm_bytes);

        let mut time_bytes = Vec::new();
        for f in [0.0f32, 0.5, 1.0] {
            time_bytes.extend_from_slice(&f.to_le_bytes());
        }
        let bv_times = push_view(&time_bytes);

        let mut trans_bytes = Vec::new();
        for v in [[-0.35f32, 0.0, 0.0], [0.35, 0.0, 0.0], [-0.35, 0.0, 0.0]] {
            for f in v {
                trans_bytes.extend_from_slice(&f.to_le_bytes());
            }
        }
        let bv_trans = push_view(&trans_bytes);

        let white_png = solid_png(255, 255, 255);
        let bv_img = push_view(&white_png);

        while bin.len() % 4 != 0 {
            bin.push(0);
        }

        let mut json_val = serde_json::json!({
            "asset": { "version": "2.0" },
            "extensionsUsed": ["KHR_materials_pbrSpecularGlossiness"],
            "extensionsRequired": ["KHR_materials_pbrSpecularGlossiness"],
            "scene": 0,
            "scenes": [{ "nodes": [0, 1] }],
            "nodes": [
                { "mesh": 0, "skin": 0, "name": "quad" },
                { "children": [2], "name": "root_bone" },
                { "translation": [-0.35, 0.0, 0.0], "name": "tip_bone" }
            ],
            "skins": [{
                "inverseBindMatrices": 6,
                "joints": [1, 2]
            }],
            "meshes": [{
                "primitives": [{
                    "attributes": {
                        "POSITION": 1,
                        "NORMAL": 2,
                        "TEXCOORD_0": 3,
                        "JOINTS_0": 4,
                        "WEIGHTS_0": 5
                    },
                    "indices": 0,
                    "material": 0
                }]
            }],
            "materials": [{
                "doubleSided": true,
                "extensions": {
                    "KHR_materials_pbrSpecularGlossiness": {
                        "diffuseFactor": [1.0, 0.0, 0.0, 1.0],
                        "diffuseTexture": { "index": 0 },
                        "specularFactor": [0.0, 0.0, 0.0],
                        "glossinessFactor": 0.5
                    }
                }
            }],
            "textures": [{ "source": 0 }],
            "images": [{ "bufferView": bv_img, "mimeType": "image/png" }],
            "animations": [{
                "name": "slide",
                "channels": [{
                    "sampler": 0,
                    "target": { "node": 2, "path": "translation" }
                }],
                "samplers": [{
                    "input": 7,
                    "interpolation": "LINEAR",
                    "output": 8
                }]
            }],
            "buffers": [{ "byteLength": bin.len() }],
            "bufferViews": views,
            "accessors": [
                { "bufferView": bv_idx, "componentType": 5123, "count": 6, "type": "SCALAR" },
                { "bufferView": bv_pos, "componentType": 5126, "count": 4, "type": "VEC3",
                  "min": [-0.18, -0.18, 0.0], "max": [0.18, 0.18, 0.0] },
                { "bufferView": bv_norm, "componentType": 5126, "count": 4, "type": "VEC3" },
                { "bufferView": bv_uv, "componentType": 5126, "count": 4, "type": "VEC2" },
                { "bufferView": bv_joints, "componentType": 5121, "count": 4, "type": "VEC4" },
                { "bufferView": bv_weights, "componentType": 5126, "count": 4, "type": "VEC4" },
                { "bufferView": bv_ibm, "componentType": 5126, "count": 2, "type": "MAT4" },
                { "bufferView": bv_times, "componentType": 5126, "count": 3, "type": "SCALAR",
                  "min": [0.0], "max": [1.0] },
                { "bufferView": bv_trans, "componentType": 5126, "count": 3, "type": "VEC3" }
            ]
        });

        if metal {
            json_val["extensionsUsed"] = serde_json::json!([]);
            json_val["extensionsRequired"] = serde_json::json!([]);
            json_val["materials"] = serde_json::json!([{
                "pbrMetallicRoughness": { "metallicRoughnessTexture": { "index": 0 } }
            }]);
        }

        let mut json_bytes = serde_json::to_vec(&json_val).expect("serialize gltf json");
        while json_bytes.len() % 4 != 0 {
            json_bytes.push(b' ');
        }
        let total_len = 12 + 8 + json_bytes.len() + 8 + bin.len();
        let mut glb = Vec::with_capacity(total_len);
        glb.extend_from_slice(b"glTF");
        glb.extend_from_slice(&2u32.to_le_bytes());
        glb.extend_from_slice(&(total_len as u32).to_le_bytes());
        glb.extend_from_slice(&(json_bytes.len() as u32).to_le_bytes());
        glb.extend_from_slice(&0x4E4F_534Au32.to_le_bytes());
        glb.extend_from_slice(&json_bytes);
        glb.extend_from_slice(&(bin.len() as u32).to_le_bytes());
        glb.extend_from_slice(&0x004E_4942u32.to_le_bytes());
        glb.extend_from_slice(&bin);
        glb
    }

    /// Builds a 4-slide PPTX with our tiny skinned 3D model on Slide 1 over a bright-green
    /// background, a blue fallback PNG, and a yellow box stacked ABOVE the 3D model.
    fn build_synthetic_3d_pptx(metal: bool) -> Vec<u8> {
        let mut pres = Presentation::default();
        let layout = pres.slides[0].layout;
        {
            let s = Arc::make_mut(&mut pres.slides[0]);
            s.background = Some(deckcraft_model::Background::Fill {
                fill: Fill::solid(ColorRef::rgb(Rgba::rgb(30, 210, 40))),
            });
            // Yellow shape stacked above the 3D placeholder (injected before it in slide1.xml).
            s.shapes.push(Shape {
                id: ShapeId(51),
                name: "Above 3D".into(),
                xfrm: Some(Xfrm::new(680.0, 220.0, 120.0, 100.0)),
                fill: Some(Fill::solid(ColorRef::rgb(Rgba::rgb(245, 225, 20)))),
                ..Default::default()
            });
        }
        for i in 2..=4u32 {
            pres.slides.push(Arc::new(Slide {
                id: deckcraft_model::SlideId(400 + i),
                layout,
                ..Default::default()
            }));
        }
        pres.fix_next_id();
        let base_bytes = deckcraft_pptx::export(&pres).expect("export base pptx");

        let limits = craft_opc::Limits::new(20_000, 128 << 20, 512 << 20);
        let pkg = craft_opc::Package::open(&base_bytes, &limits).expect("open base zip");

        let glb_bytes = build_tiny_skinned_glb(metal);
        let fallback_blue_png = solid_png(30, 70, 235);

        let am3d_xml = r#"<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:am3d="http://schemas.microsoft.com/office/drawing/2017/model3d" Requires="am3d"><p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="50" name="Tiny3D"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="1524000" y="762000"/><a:ext cx="9144000" cy="5334000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/drawing/2017/model3d"><am3d:model3d r:embed="rId90"><am3d:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="9144000" cy="5334000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></am3d:spPr><am3d:camera><am3d:pos x="0" y="0" z="57600000"/><am3d:up dx="0" dy="36000000" dz="0"/><am3d:lookAt x="0" y="0" z="0"/><am3d:perspective fov="2700000"/></am3d:camera><am3d:trans><am3d:meterPerModelUnit n="1000000" d="1000000"/><am3d:preTrans dx="0" dy="0" dz="0"/><am3d:scale><am3d:sx n="1000000" d="1000000"/><am3d:sy n="1000000" d="1000000"/><am3d:sz n="1000000" d="1000000"/></am3d:scale><am3d:rot/><am3d:postTrans dx="0" dy="0" dz="0"/></am3d:trans><am3d:raster rName="Test" rVer="1.0"><am3d:blip r:embed="rId91"/></am3d:raster><am3d:extLst><a:ext uri="{9A65AA19-BECB-4387-8358-8AD5134E1D82}"><a3danim:embedAnim xmlns:a3danim="http://schemas.microsoft.com/office/drawing/2018/animation/model3d" animId="0"><a3danim:animPr length="1000" count="indefinite"/></a3danim:embedAnim></a:ext></am3d:extLst><am3d:ambientLight><am3d:clr><a:scrgbClr r="60000" g="60000" b="60000"/></am3d:clr><am3d:illuminance n="800000" d="1000000"/></am3d:ambientLight><am3d:ptLight rad="0"><am3d:clr><a:scrgbClr r="100000" g="100000" b="100000"/></am3d:clr><am3d:intensity n="5000000" d="1000000"/><am3d:pos x="0" y="18000000" z="72000000"/></am3d:ptLight></am3d:model3d></a:graphicData></a:graphic></p:graphicFrame></mc:Choice><mc:Fallback><p:pic><p:nvPicPr><p:cNvPr id="50" name="Tiny3D"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId91"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="1524000" y="762000"/><a:ext cx="9144000" cy="5334000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></mc:Fallback></mc:AlternateContent>"#;

        let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
        for name in pkg.names() {
            let mut data = pkg.get(name).unwrap().to_vec();
            if name == "ppt/slides/slide1.xml" {
                let xml = String::from_utf8(data).expect("slide1 utf8");
                // Insert the 3D shape BEFORE `<p:sp>` (the yellow shape) so yellow lies ABOVE 3D.
                let patched = xml.replacen("<p:sp>", &format!("{am3d_xml}<p:sp>"), 1);
                data = patched.into_bytes();
            } else if name == "ppt/slides/_rels/slide1.xml.rels" {
                let rels = String::from_utf8(data).expect("rels utf8");
                let add = concat!(
                    r#"<Relationship Id="rId90" Type="http://schemas.microsoft.com/office/2017/06/relationships/model3d" Target="../media/tiny.glb"/>"#,
                    r#"<Relationship Id="rId91" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/fallback.png"/>"#,
                    "</Relationships>"
                );
                data = rels.replace("</Relationships>", add).into_bytes();
            } else if name == "[Content_Types].xml" {
                let ct = String::from_utf8(data).expect("ct utf8");
                let mut add = String::new();
                if !ct.contains("Extension=\"glb\"") {
                    add.push_str(r#"<Default Extension="glb" ContentType="model/gltf-binary"/>"#);
                }
                if !ct.contains("Extension=\"png\"") {
                    add.push_str(r#"<Default Extension="png" ContentType="image/png"/>"#);
                }
                add.push_str("</Types>");
                data = ct.replace("</Types>", &add).into_bytes();
            }
            entries.push((name.to_string(), data));
        }
        entries.push(("ppt/media/tiny.glb".into(), glb_bytes));
        entries.push(("ppt/media/fallback.png".into(), fallback_blue_png));
        craft_opc::zip_entries(&entries).expect("zip synthetic 3d pptx")
    }

    /// The CI runners have software graphics only.
    fn open_3d(pptx: &[u8]) -> Player {
        Player::from_bytes_with_gpu(pptx, model3d::GpuMode::Software).expect("open 3d deck")
    }

    fn red_centroid_x(frame: &FrameImage) -> Option<(f64, usize)> {
        let mut sum_x = 0.0;
        let mut count = 0usize;
        for y in 30..240 {
            for x in 60..420 {
                let p = frame.pixel(x, y);
                if p[0] > 140 && p[1] < 90 && p[2] < 90 {
                    sum_x += x as f64;
                    count += 1;
                }
            }
        }
        (count > 20).then(|| (sum_x / count as f64, count))
    }

    #[test]
    fn a_model_with_metal_textures_is_reported() {
        let player = open_3d(&build_synthetic_3d_pptx(true));
        assert!(
            player.unsupported().iter().any(|u| u.slide == 1
                && u.kind == "model3d"
                && u.detail == "shown without metal and gloss"),
            "{:?}",
            player.unsupported()
        );
    }

    #[test]
    fn model3d_animates_pose_loops_keeps_transparency_z_order_and_releases_vram() {
        let pptx = build_synthetic_3d_pptx(false);
        let mut player = open_3d(&pptx);
        let gpu = player
            .gpu_info()
            .expect("CI runner must provide a hardware or software wgpu adapter")
            .clone();
        eprintln!(
            "GPU3D os={} adapter='{}' backend={} type={}",
            std::env::consts::OS,
            gpu.name,
            gpu.backend,
            gpu.device_type
        );
        assert!(
            !player.unsupported().iter().any(|u| u.kind == "model3d"),
            "3D model should be supported when GPU is available: {:?}",
            player.unsupported()
        );

        // Wait (non-blocking polling) for background 3D preparation to land.
        let deadline = Instant::now() + Duration::from_secs(5);
        let f0 = loop {
            let f = player.render_frame(0.0, 480, 270);
            if red_centroid_x(&f).is_some() || Instant::now() >= deadline {
                break f;
            }
            std::thread::sleep(Duration::from_millis(15));
        };
        let (cx0, n0) = red_centroid_x(&f0).unwrap_or_else(|| {
            panic!(
                "red 3D quad must render at t=0.0; center={:?} left={:?} report={:?}",
                f0.pixel(240, 135),
                f0.pixel(185, 135),
                player.unsupported()
            )
        });

        let f_q = player.render_frame(0.25, 480, 270);
        let (cx_q, _) = red_centroid_x(&f_q).expect("red 3D quad at t=0.25");

        let f_half = player.render_frame(0.5, 480, 270);
        let (cx_half, _) = red_centroid_x(&f_half).expect("red 3D quad at t=0.5");

        assert!(
            cx0 + 10.0 < cx_q && cx_q + 10.0 < cx_half,
            "3D pose must move across t=0 ({cx0:.1}, n={n0}), t=0.25 ({cx_q:.1}), t=0.5 ({cx_half:.1})"
        );

        // Loop wrap check: t=1.0 matches t=0.0, t=1.25 matches t=0.25.
        let (cx_loop0, _) =
            red_centroid_x(&player.render_frame(1.0, 480, 270)).expect("red 3D quad at t=1.0");
        let (cx_loop_q, _) =
            red_centroid_x(&player.render_frame(1.25, 480, 270)).expect("red 3D quad at t=1.25");
        assert!(
            (cx_loop0 - cx0).abs() < 2.0 && (cx_loop_q - cx_q).abs() < 2.0,
            "3D animation must loop cleanly: t=0 ({cx0:.1}) vs t=1 ({cx_loop0:.1}); t=0.25 ({cx_q:.1}) vs t=1.25 ({cx_loop_q:.1})"
        );

        // Transparency: corner inside 3D box (75, 45) shows the green slide background.
        let bg_px = f0.pixel(75, 45);
        assert!(
            bg_px[1] > 160 && bg_px[0] < 80 && bg_px[2] < 80,
            "3D model background must be transparent (green slide shows through), got {bg_px:?}"
        );

        // Z-order: yellow box stacked above the 3D shape stays visible on top.
        let above_px = f0.pixel(370, 135);
        assert!(
            above_px[0] > 200 && above_px[1] > 190 && above_px[2] < 80,
            "shape above 3D model must stay visible, got {above_px:?}"
        );

        // Cache equivalence check with live 3D active.
        let cached = player.render_frame(0.25, 480, 270).to_straight_rgba();
        let uncached = player.render_frame_uncached(0.25, 480, 270).to_straight_rgba();
        assert_eq!(cached, uncached, "cached and uncached 3D frames must match identically");

        // GPU memory is allocated while on Slide 1 and released when jumping far away to Slide 4.
        assert!(player.gpu_memory_bytes() > 0, "VRAM must be tracked while 3D slide is near");
        player.goto(3);
        assert_eq!(
            player.gpu_memory_bytes(),
            0,
            "GPU memory must be released when slide is far away"
        );
    }

    #[test]
    fn model3d_falls_back_to_still_picture_without_gpu_and_on_device_loss() {
        let pptx = build_synthetic_3d_pptx(false);

        // 1. No graphics device at open: report names reason before show, blue fallback renders.
        let mut no_gpu =
            Player::from_bytes_with_gpu(&pptx, model3d::GpuMode::Disabled).expect("open without gpu");
        let model_issue = no_gpu
            .unsupported()
            .iter()
            .find(|u| u.slide == 1 && u.kind == "model3d")
            .expect("must report model3d unsupported when no GPU is available");
        assert!(
            model_issue.detail.contains("no usable graphics device"),
            "unsupported detail must explain why: {}",
            model_issue.detail
        );
        let fallback_frame = no_gpu.render_frame(0.0, 480, 270);
        let center_px = fallback_frame.pixel(240, 135);
        assert!(
            center_px[2] > 180 && center_px[0] < 80 && center_px[1] < 100,
            "without GPU, stored blue still picture must show, got {center_px:?}"
        );

        // 2. Device lost mid-show: recovers cleanly back to the stored blue still picture.
        let mut live = open_3d(&pptx);
        let deadline = Instant::now() + Duration::from_secs(5);
        while red_centroid_x(&live.render_frame(0.25, 480, 270)).is_none()
            && Instant::now() < deadline
        {
            std::thread::sleep(Duration::from_millis(15));
        }
        assert!(
            red_centroid_x(&live.render_frame(0.25, 480, 270)).is_some(),
            "live 3D must be active before simulating device loss"
        );
        live.models.simulate_device_loss();
        let recovered = live.render_frame(0.3, 480, 270);
        assert!(
            live.unsupported().iter().any(|u| u.kind == "model3d" && u.detail.contains("lost")),
            "the report must say the device was lost: {:?}",
            live.unsupported()
        );
        let rec_px = recovered.pixel(240, 135);
        assert!(
            rec_px[2] > 180 && rec_px[0] < 80 && rec_px[1] < 100,
            "after mid-show device loss, stored blue still picture must show, got {rec_px:?}"
        );
        assert_eq!(live.gpu_memory_bytes(), 0);
    }
}

#[cfg(test)]
mod host_helper_tests {
    use super::*;
    use deckcraft_model::{AnimStart, Animation, ColorRef, Fill, Rgba, Shape, Slide, SlideId, Xfrm};

    #[test]
    fn bgra_matches_swapped_straight_rgba_and_navigation_bounds_work() {
        let mut pres = Presentation::default();
        let layout = pres.slides[0].layout;
        // Slide 1: 1 click entrance; Slide 2: static still slide.
        {
            let s0 = Arc::make_mut(&mut pres.slides[0]);
            s0.shapes.push(Shape {
                id: ShapeId(10),
                name: "Box".into(),
                xfrm: Some(Xfrm::new(40.0, 40.0, 120.0, 80.0)),
                fill: Some(Fill::solid(ColorRef::rgb(Rgba::rgb(220, 40, 80)))),
                ..Default::default()
            });
            s0.animations.push(Animation {
                shape: ShapeId(10),
                class: AnimClass::Entrance,
                effect: "fade".into(),
                start: AnimStart::OnClick,
                duration_ms: 400,
                ..Default::default()
            });
        }
        pres.slides.push(Arc::new(Slide { id: SlideId(202), layout, ..Default::default() }));
        pres.fix_next_id();

        let bytes = deckcraft_pptx::export(&pres).expect("export");
        let mut player = Player::from_bytes(&bytes).expect("open");

        assert!(player.at_first_step());
        assert!(!player.at_last_step());
        assert_eq!(player.click_index(), 0);
        assert!(!player.is_moving(0.0));

        // 1st click plays entrance (0.4 s).
        assert!(matches!(player.next(), StepOutcome::PlayStep(_)));
        assert!(!player.at_first_step());
        assert!(!player.at_last_step());
        assert_eq!(player.click_index(), 1);
        assert!(player.is_moving(0.0));
        assert!(player.is_moving(0.2));
        assert!(!player.is_moving(0.5));

        let frame = player.render_frame(0.2, 64, 36);
        let rgba = frame.to_straight_rgba();
        let bgra = frame.to_straight_bgra();
        assert_eq!(rgba.len(), bgra.len());
        for (r, b) in rgba.chunks_exact(4).zip(bgra.chunks_exact(4)) {
            assert_eq!([r[2], r[1], r[0], r[3]], b);
        }

        // 2nd click enters Slide 2 (still, last slide).
        assert_eq!(player.next(), StepOutcome::Slide(1));
        assert!(!player.at_first_step());
        assert!(player.at_last_step());
        assert_eq!(player.click_index(), 0);
        assert!(!player.is_moving(0.0));
    }

    #[test]
    fn appear_disappear_and_step_end_show_at_once() {
        // 1. Appear (`p:set dur="1"`, duration_ms = 0) on sample-anim.pptx slide 1 press 1.
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/sample-anim.pptx");
        let mut player = Player::open(&fixture).expect("open sample-anim.pptx");
        let before = player.render_frame(0.0, 320, 180).to_straight_rgba();
        assert!(matches!(player.next(), StepOutcome::PlayStep(_)));
        let busy = player.busy_secs();
        let moving0 = player.is_moving(0.0);
        let at_0 = player.render_frame(0.0, 320, 180).to_straight_rgba();
        let at_02 = player.render_frame(0.02, 320, 180).to_straight_rgba();
        eprintln!(
            "APPEAR_FIXED os={} busy_secs={busy} is_moving_0={moving0} at_0_eq_before={} at_0_eq_02={}",
            std::env::consts::OS,
            at_0 == before,
            at_0 == at_02
        );
        assert_eq!(busy, 0.0);
        assert!(!moving0);
        assert_ne!(at_0, before, "Appear must be visible at t=0");
        assert_eq!(at_0, at_02, "Appear at t=0 must match t=0.02");

        // 2. Disappear (Exit with duration_ms = 0) hides the shape at t=0.
        let mut pres = Presentation::default();
        {
            let s0 = Arc::make_mut(&mut pres.slides[0]);
            s0.shapes.push(Shape {
                id: ShapeId(10),
                name: "Box".into(),
                xfrm: Some(Xfrm::new(40.0, 40.0, 120.0, 80.0)),
                fill: Some(Fill::solid(ColorRef::rgb(Rgba::rgb(220, 40, 40)))),
                ..Default::default()
            });
            s0.animations.push(Animation {
                shape: ShapeId(10),
                class: AnimClass::Exit,
                effect: "disappear".into(),
                start: AnimStart::OnClick,
                duration_ms: 0,
                ..Default::default()
            });
        }
        pres.fix_next_id();
        let mut p_exit = Player::from_bytes(&deckcraft_pptx::export(&pres).expect("export")).expect("open");
        let e_before = p_exit.render_frame(0.0, 320, 180).to_straight_rgba();
        assert!(matches!(p_exit.next(), StepOutcome::PlayStep(_)));
        assert_eq!(p_exit.busy_secs(), 0.0);
        assert!(!p_exit.is_moving(0.0));
        let e_at_0 = p_exit.render_frame(0.0, 320, 180).to_straight_rgba();
        let e_at_02 = p_exit.render_frame(0.02, 320, 180).to_straight_rgba();
        assert_ne!(e_at_0, e_before, "Disappear must hide shape at t=0");
        assert_eq!(e_at_0, e_at_02, "Disappear at t=0 must match t=0.02");

        // 3. A finite step ending at exact `t == busy_secs()` draws its final settled state.
        let mut pres_fin = Presentation::default();
        {
            let s0 = Arc::make_mut(&mut pres_fin.slides[0]);
            s0.shapes.push(Shape {
                id: ShapeId(11),
                name: "FadeBox".into(),
                xfrm: Some(Xfrm::new(40.0, 40.0, 120.0, 80.0)),
                fill: Some(Fill::solid(ColorRef::rgb(Rgba::rgb(40, 90, 220)))),
                ..Default::default()
            });
            s0.animations.push(Animation {
                shape: ShapeId(11),
                class: AnimClass::Entrance,
                effect: "fade".into(),
                start: AnimStart::OnClick,
                duration_ms: 200,
                ..Default::default()
            });
        }
        pres_fin.fix_next_id();
        let mut p_fin = Player::from_bytes(&deckcraft_pptx::export(&pres_fin).expect("export")).expect("open");
        assert!(matches!(p_fin.next(), StepOutcome::PlayStep(_)));
        let fin_busy = p_fin.busy_secs();
        assert_eq!(fin_busy, 0.2);
        assert!(!p_fin.is_moving(fin_busy));
        let at_end = p_fin.render_frame(fin_busy, 320, 180).to_straight_rgba();
        let settled = p_fin.render_frame(fin_busy + 1.0, 320, 180).to_straight_rgba();
        assert_eq!(at_end, settled, "frame at exact t == busy_secs() must match final settled state");
    }
}
