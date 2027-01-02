//! Slide rasterization via `deckcraft-render`, with one owned backdrop/band cache, background
//! next-slide backdrop prefetch, and z-ordered live overlay compositing (video and 3D).

use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex};

use deckcraft_anim::{ShowState, Timeline};
use deckcraft_model::{
    ColorRef, Fill, Geom, Line, Presentation, Rgba, Shape, ShapeId, ShapeKind, Slide,
    Xfrm, resolve,
};
use deckcraft_render::{Image, ParaState, RenderOpts, ShapeState, SlidePart};

use crate::cover::{Covers, SlideTimeline};

use crate::layers::{self, Canvas, Layers, Part, Placement};
use crate::media::{self, SlideMedia};
use crate::model3d::{Frame3d, Model3dHost};
use glam::{DAffine2, dvec2};

#[derive(Clone, Debug)]
pub struct FrameImage {
    pub width: u32,
    pub height: u32,
    pub(crate) image: Image,
}

impl FrameImage {
    pub fn to_png(&self) -> Vec<u8> {
        self.image.to_png()
    }

    pub fn to_straight_rgba(&self) -> Vec<u8> {
        self.image.to_straight()
    }

    /// Writes straight (unpremultiplied) BGRA8 pixels directly into `dst`, top row first.
    pub fn write_straight_bgra(&self, dst: &mut [u8]) {
        debug_assert_eq!(dst.len(), self.image.pixels.len());
        for (src, out) in self.image.pixels.chunks_exact(4).zip(dst.chunks_exact_mut(4)) {
            let [r, g, b, a] = [src[0], src[1], src[2], src[3]];
            if a == 255 || a == 0 {
                out[0] = b;
                out[1] = g;
                out[2] = r;
                out[3] = a;
            } else {
                let a32 = a as u32;
                let unpre = |c: u8| ((c as u32 * 255 + a32 / 2) / a32).min(255) as u8;
                out[0] = unpre(b);
                out[1] = unpre(g);
                out[2] = unpre(r);
                out[3] = a;
            }
        }
    }

    /// Straight (unpremultiplied) BGRA8 pixels, top row first.
    pub fn to_straight_bgra(&self) -> Vec<u8> {
        let mut out = vec![0u8; self.image.pixels.len()];
        self.write_straight_bgra(&mut out);
        out
    }

    pub fn pixel(&self, x: u32, y: u32) -> [u8; 4] {
        self.image.pixel(x, y)
    }
}

fn translate(x: f64, y: f64) -> DAffine2 {
    DAffine2::from_translation(dvec2(x, y))
}

fn scaling(x: f64, y: f64) -> DAffine2 {
    DAffine2::from_scale(dvec2(x, y))
}

fn apply(m: DAffine2, x: f64, y: f64) -> (f64, f64) {
    m.transform_point2(dvec2(x, y)).into()
}

pub(crate) fn xfrm_affine(xf: &Xfrm) -> DAffine2 {
    let (cx, cy) = (xf.w * 0.5, xf.h * 0.5);
    let flip = |f| if f { -1.0 } else { 1.0 };
    translate(xf.x + cx, xf.y + cy)
        * DAffine2::from_angle(xf.rot.to_radians())
        * scaling(flip(xf.flip_h), flip(xf.flip_v))
        * translate(-cx, -cy)
}

fn group_child_affine(group: &Xfrm, child: &Xfrm) -> DAffine2 {
    let (cw, ch) = (child.w.abs().max(1e-9), child.h.abs().max(1e-9));
    xfrm_affine(group) * scaling(group.w / cw, group.h / ch) * translate(-child.x, -child.y)
}

fn is_axis_aligned_positive(m: DAffine2) -> bool {
    let (x, y) = (m.matrix2.x_axis, m.matrix2.y_axis);
    x.y.abs() < 1e-6 && y.x.abs() < 1e-6 && x.x > 0.0 && y.y > 0.0
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct SlideKey {
    slide: usize,
    width: u32,
    height: u32,
}

#[derive(Clone)]
struct LiveDecor {
    mask: Option<Vec<u8>>,
    border: Option<Image>,
}

#[derive(Clone)]
enum LivePixels {
    Video(Arc<deckcraft_media::Frame>),
    Model3d(Arc<Frame3d>),
}

impl LivePixels {
    fn dims(&self) -> (u32, u32) {
        match self {
            LivePixels::Video(f) => (f.width, f.height),
            LivePixels::Model3d(f) => (f.width, f.height),
        }
    }

    fn rgba(&self) -> &[u8] {
        match self {
            LivePixels::Video(f) => &f.rgba,
            LivePixels::Model3d(f) => &f.rgba,
        }
    }

    fn is_opaque(&self) -> bool {
        matches!(self, LivePixels::Video(_))
    }

    fn address(&self) -> usize {
        match self {
            LivePixels::Video(f) => Arc::as_ptr(f) as usize,
            LivePixels::Model3d(f) => Arc::as_ptr(f) as usize,
        }
    }
}

/// What a slide needs before its first picture: the backdrop and its shapes drawn at rest.
struct Prepared {
    backdrop: Image,
    layers: Layers,
}

struct Current {
    key: SlideKey,
    backdrop: Image,
    layers: Layers,
    decor: HashMap<ShapeId, (String, LiveDecor)>,
    /// The last picture and what it was put together from.
    last: Option<(Recipe, Image)>,
    /// The live frames of `last`: holding them keeps their addresses theirs.
    held: Vec<LivePixels>,
    /// Where kept pictures are put together before they go over the backdrop; transparent
    /// between pictures.
    content: Image,
}

#[derive(PartialEq)]
struct Recipe {
    steps: Vec<Step>,
    live: Vec<LivePlace>,
}

/// One kept picture or live frame, in drawing order.
enum Step {
    Shapes(Placement),
    Live(usize),
}

impl PartialEq for Step {
    fn eq(&self, other: &Self) -> bool {
        match (self, other) {
            (Step::Shapes(a), Step::Shapes(b)) => {
                Arc::ptr_eq(&a.picture, &b.picture) && (a.dx, a.dy, a.alpha, a.mask) == (b.dx, b.dy, b.alpha, b.mask)
            }
            (Step::Live(a), Step::Live(b)) => a == b,
            _ => false,
        }
    }
}

#[derive(PartialEq)]
struct LivePlace {
    frame: usize,
    affine: DAffine2,
    opacity: f64,
}

/// Owner of the current slide's kept pictures and of the next slide's, drawn in the background.
/// Lives inside one `Player`, so a new file always starts with an empty cache.
#[derive(Default)]
pub struct SlideCache {
    last_size: Option<(u32, u32)>,
    current: Option<Current>,
    prefetch: Option<(SlideKey, Receiver<Prepared>)>,
    /// Shape pictures drawn so far, the background preparation not counted.
    pub(crate) drawn: usize,
}

impl SlideCache {
    pub fn clear_current(&mut self) {
        self.current = None;
        self.prefetch = None;
    }

    pub fn on_slide_change(&mut self, slide: usize) {
        // An old slide can never show.
        if self.current.as_ref().is_some_and(|c| c.key.slide != slide) {
            self.current = None;
        }
    }

    fn current_for(&mut self, pres: &Arc<Presentation>, key: SlideKey) -> &mut Current {
        self.last_size = Some((key.width, key.height));
        if self.current.as_ref().is_none_or(|c| c.key != key) {
            let pending = self.prefetch.take_if(|p| p.0 == key);
            let prepared = pending.and_then(|p| p.1.recv().ok()).unwrap_or_else(|| Prepared {
                backdrop: render_backdrop(pres, key),
                layers: Layers::default(),
            });
            self.current = Some(Current {
                key,
                backdrop: prepared.backdrop,
                layers: prepared.layers,
                decor: HashMap::new(),
                last: None,
                held: Vec::new(),
                content: Image {
                    width: key.width,
                    height: key.height,
                    pixels: vec![0; key.width as usize * key.height as usize * 4],
                },
            });
        }
        self.current.as_mut().expect("set above")
    }

    /// Draws the next slide's backdrop and shapes in the background, so its first picture only
    /// has to put them together. `live` are its video and 3D shapes.
    fn ensure_prefetch(&mut self, pres: &Arc<Presentation>, slide: usize, live: HashSet<ShapeId>) {
        let Some((width, height)) = self.last_size else { return };
        let key = SlideKey { slide, width, height };
        if self.current.as_ref().is_some_and(|c| c.key == key) || self.prefetch.as_ref().is_some_and(|p| p.0 == key) {
            return;
        }
        let (tx, rx) = mpsc::sync_channel(1);
        let pres = Arc::clone(pres);
        let spawned = std::thread::Builder::new()
            .name("ppt-player-prepare".into())
            .spawn(move || {
                let backdrop = render_backdrop(&pres, key);
                let canvas = Canvas::new(&pres, key.slide, width, height);
                let mut layers = Layers::default();
                for part in layers::plan(&pres, key.slide, &live) {
                    if let Part::Shapes { keep, .. } = part {
                        layers.get(&canvas, &keep, String::new(), &|_| ShapeState::default(), &mut 0);
                    }
                }
                let _ = tx.send(Prepared { backdrop, layers });
            });
        if spawned.is_ok() {
            self.prefetch = Some((key, rx));
        }
    }
}

struct LiveEntry {
    id: ShapeId,
    xf: Xfrm,
    screen_affine: DAffine2,
    opacity: f64,
    needs_mask: bool,
    needs_border: bool,
    pixels: LivePixels,
    crop: [f64; 4],
}

#[allow(clippy::too_many_arguments)]
pub fn render_current(
    pres: &Arc<Presentation>,
    show: &ShowState,
    timeline: &SlideTimeline,
    media: &Mutex<SlideMedia>,
    models: &mut Model3dHost,
    cache: Option<&mut SlideCache>,
    next_slide: Option<usize>,
    step_t: f64,
    media_t: f64,
    width: u32,
    height: u32,
) -> FrameImage {
    let w = width.clamp(1, deckcraft_render::MAX_SIDE);
    let h = height.clamp(1, deckcraft_render::MAX_SIDE);
    let (scale, ox, oy) = fit_transform(pres, w, h);
    let view = translate(ox, oy) * scaling(scale, scale);

    let state_fn = shape_states(show, timeline, scale, step_t);

    let reuse_live = cache.is_none();
    let mut leaf_order: Vec<ShapeId> = Vec::new();
    let mut active_live: Vec<LiveEntry> = Vec::new();

    if let Some(slide) = pres.slides.get(show.slide)
        && let Some(rctx) = resolve::Ctx::for_slide(pres, slide)
    {
        collect_z_order_and_live(
            show.slide,
            &slide.shapes,
            &rctx,
            view,
            &state_fn,
            media,
            models,
            media_t,
            reuse_live,
            0,
            &mut leaf_order,
            &mut active_live,
        );
    }

    let key = SlideKey { slide: show.slide, width: w, height: h };
    let covers = &timeline.covers;
    // Only kept pictures are masked, so a picture with a shape half uncovered is made from them.
    let mut fresh = SlideCache::default();
    let uncovering = covers.shapes().any(|id| covers.at(id, state_fn(id).clip).is_some());
    let image = match cache {
        None if uncovering => draw_kept(&mut fresh, pres, key, covers, &state_fn, &leaf_order, &active_live),
        Some(cache) => {
            let image = draw_kept(cache, pres, key, covers, &state_fn, &leaf_order, &active_live);
            if let Some(next) = next_slide {
                let live = layers::live_ids(pres, next, |id| models.has_model(next, id));
                cache.ensure_prefetch(pres, next, live);
            }
            image
        }
        None => {
            let backdrop = render_backdrop(pres, key);
            let (bands, decor) = build_bands(
                pres,
                show.slide,
                &backdrop,
                &leaf_order,
                &active_live,
                w,
                h,
                scale,
                ox,
                oy,
                &state_fn,
            );
            assemble_bands(&bands, &decor, &active_live)
        }
    };

    FrameImage { width: image.width, height: image.height, image }
}

/// The state of each shape of the slide on show, `step_t` seconds into its step.
pub(crate) fn shape_states<'a>(
    show: &ShowState,
    timeline: &'a Timeline,
    scale: f64,
    step_t: f64,
) -> impl Fn(ShapeId) -> ShapeState + 'a {
    // `deckcraft-anim` treats `t <= 0.0` as `NotStarted`, which leaves zero-duration Appear and
    // Disappear effects unapplied at `step_t == 0.0` even once the step is playing.
    let t_anim = if show.playing { step_t.max(f64::MIN_POSITIVE) } else { 0.0 };
    let (step, plays, stamps) = (show.step, show.trigger_plays(), show.trigger_stamps());
    move |id| {
        let base = timeline.state_ordered(id, None, step, t_anim, &plays, &stamps);
        let mut st = ShapeState::from(base);
        // Motion goes in whole pixels, so a kept picture moved there equals a drawn one.
        st.offset.x = (st.offset.x * scale).round() / scale;
        st.offset.y = (st.offset.y * scale).round() / scale;
        let para_ids = timeline.paragraph_targets(id);
        if !para_ids.is_empty() {
            st.paras = para_ids
                .into_iter()
                .map(|p| {
                    let ps = timeline.state_ordered(id, Some(p), step, t_anim, &plays, &stamps);
                    (p, ParaState::from(ps))
                })
                .collect();
        }
        st
    }
}

/// The picture from kept pictures: only what changed since it was last drawn is drawn again.
/// Shapes that only move or fade are kept at rest and placed.
fn draw_kept(
    cache: &mut SlideCache,
    pres: &Arc<Presentation>,
    key: SlideKey,
    covers: &Covers,
    state_fn: &dyn Fn(ShapeId) -> ShapeState,
    leaf_order: &[ShapeId],
    live: &[LiveEntry],
) -> Image {
    let canvas = Canvas::new(pres, key.slide, key.width, key.height);
    let live_set: HashSet<ShapeId> = live.iter().map(|v| v.id).collect();
    let mut drawn = 0;
    let current = cache.current_for(pres, key);

    let mut steps = Vec::new();
    let mut next_live = 0;
    for part in layers::plan(pres, key.slide, &live_set) {
        match part {
            Part::Live(id) => {
                if live.get(next_live).is_some_and(|v| v.id == id) {
                    steps.push(Step::Live(next_live));
                    next_live += 1;
                }
            }
            Part::Shapes { keep, ids, unit } => {
                if let Some(placement) = current.layers.place(&canvas, &keep, &ids, unit, covers, state_fn, &mut drawn) {
                    steps.push(Step::Shapes(placement));
                }
            }
        }
    }

    for entry in live {
        let state = format!("{:?}", state_fn(entry.id));
        if current.decor.get(&entry.id).is_none_or(|d| d.0 != state) {
            let Canvas { w, h, scale, ox, oy, slide, .. } = canvas;
            let mask = entry
                .needs_mask
                .then(|| render_shape_mask(pres, slide, entry.id, leaf_order, w, h, scale, ox, oy, state_fn));
            let border = entry
                .needs_border
                .then(|| render_shape_border(pres, slide, entry.id, leaf_order, w, h, scale, ox, oy, state_fn));
            current.decor.insert(entry.id, (state, LiveDecor { mask, border }));
            // A new clip or border shows even when the recipe is equal.
            drawn += 1;
        }
    }

    let recipe = Recipe {
        steps,
        live: live
            .iter()
            .map(|v| LivePlace { frame: v.pixels.address(), affine: v.screen_affine, opacity: v.opacity })
            .collect(),
    };
    if drawn == 0
        && let Some((last, image)) = &current.last
        && *last == recipe
    {
        return image.clone();
    }

    let mut out = current.backdrop.clone();
    // The rectangle of `content` that holds pictures not yet laid over `out`.
    let mut dirty: Option<[usize; 4]> = None;
    for step in &recipe.steps {
        match step {
            Step::Shapes(p) => {
                if let Some(r) = p.draw(&mut current.content) {
                    let d = dirty.unwrap_or(r);
                    dirty = Some([d[0].min(r[0]), d[1].min(r[1]), d[2].max(r[2]), d[3].max(r[3])]);
                }
            }
            Step::Live(i) => {
                flush(&mut out, &mut current.content, &mut dirty);
                let entry = &live[*i];
                let decor = current.decor.get(&entry.id).map(|d| &d.1);
                blit_live_entry(&mut out, entry, decor.and_then(|d| d.mask.as_deref()));
                if let Some(border) = decor.and_then(|d| d.border.as_ref()) {
                    composite_over_in_place(&mut out, border);
                }
            }
        }
    }
    flush(&mut out, &mut current.content, &mut dirty);
    current.last = Some((recipe, out.clone()));
    current.held = live.iter().map(|v| v.pixels.clone()).collect();
    cache.drawn += drawn;
    out
}

#[allow(clippy::too_many_arguments)]
fn collect_z_order_and_live(
    slide_idx: usize,
    shapes: &[Shape],
    rctx: &resolve::Ctx<'_>,
    parent: DAffine2,
    state_fn: &dyn Fn(ShapeId) -> ShapeState,
    media: &Mutex<SlideMedia>,
    models: &mut Model3dHost,
    media_t: f64,
    reuse_live: bool,
    depth: usize,
    leaf_order: &mut Vec<ShapeId>,
    active_live: &mut Vec<LiveEntry>,
) {
    if depth > 32 {
        return;
    }
    for s in shapes {
        if s.hidden {
            continue;
        }
        let st = state_fn(s.id);
        let xf = resolve::xfrm(rctx, s);
        let mut m = parent * xfrm_affine(&xf);
        if st.offset.x != 0.0
            || st.offset.y != 0.0
            || st.scale != (1.0, 1.0)
            || st.rotate != 0.0
        {
            let cx = xf.w * 0.5;
            let cy = xf.h * 0.5;
            let around = translate(cx, cy)
                * DAffine2::from_angle(st.rotate.to_radians())
                * scaling(st.scale.0, st.scale.1)
                * translate(-cx, -cy);
            m = parent * translate(st.offset.x, st.offset.y) * xfrm_affine(&xf) * around;
        }

        if let ShapeKind::Group { children, child } = &s.kind {
            if st.visible && st.opacity > 0.001 {
                let gm = parent * group_child_affine(&xf, child);
                collect_z_order_and_live(
                    slide_idx,
                    children,
                    rctx,
                    gm,
                    state_fn,
                    media,
                    models,
                    media_t,
                    reuse_live,
                    depth + 1,
                    leaf_order,
                    active_live,
                );
            }
            continue;
        }

        leaf_order.push(s.id);
        if !st.visible || st.opacity <= 0.001 {
            continue;
        }

        let live_hit: Option<(LivePixels, [f64; 4])> = if matches!(&s.kind, ShapeKind::Media(c) if c.video) {
            media::lock(media)
                .video_frame_at(s.id, media_t, reuse_live)
                .map(|(f, crop)| (LivePixels::Video(f), crop))
        } else if models.has_model(slide_idx, s.id) {
            let (p0, p1, p2) = (apply(m, 0.0, 0.0), apply(m, xf.w, 0.0), apply(m, 0.0, xf.h));
            let px_w = (p1.0 - p0.0).hypot(p1.1 - p0.1).round().max(1.0) as u32;
            let px_h = (p2.0 - p0.0).hypot(p2.1 - p0.1).round().max(1.0) as u32;
            models
                .frame_at(slide_idx, s.id, media_t, px_w, px_h, reuse_live)
                .map(|f| (LivePixels::Model3d(f), [0.0; 4]))
        } else {
            None
        };

        if let Some((pixels, crop)) = live_hit {
            let plain_rect = matches!(&s.geom, Geom::Preset { name, .. } if name == "rect");
            let needs_mask = !plain_rect || !is_axis_aligned_positive(m) || st.clip.is_some();
            let (line, _) = resolve::line(rctx, s);
            let has_line = line.fill.as_ref().is_some_and(|f| !f.is_none())
                && line.width.unwrap_or(1.0) > 0.0;
            let has_text = s.text.as_ref().is_some_and(|t| !t.is_empty());
            active_live.push(LiveEntry {
                id: s.id,
                xf,
                screen_affine: m,
                opacity: st.opacity,
                needs_mask,
                needs_border: has_line || has_text,
                pixels,
                crop,
            });
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn build_bands(
    pres: &Presentation,
    slide_idx: usize,
    backdrop: &Image,
    leaf_order: &[ShapeId],
    live: &[LiveEntry],
    w: u32,
    h: u32,
    scale: f64,
    ox: f64,
    oy: f64,
    state_fn: &dyn Fn(ShapeId) -> ShapeState,
) -> (Vec<Option<Image>>, Vec<LiveDecor>) {
    if live.is_empty() {
        let content = render_content(pres, slide_idx, w, h, scale, ox, oy, &[], state_fn);
        return (vec![Some(composite_over(backdrop, &content))], Vec::new());
    }

    // Split `leaf_order` around each live shape ID: `band_leaves[0]` is strictly below `live[0]`,
    // `band_leaves[k]` is between `live[k-1]` and `live[k]`, and `band_leaves[live.len()]` is
    // strictly above the last live shape.
    let live_set: HashSet<ShapeId> = live.iter().map(|v| v.id).collect();
    let mut band_leaves: Vec<Vec<ShapeId>> = vec![Vec::new(); live.len() + 1];
    let mut cur_band = 0usize;
    for &id in leaf_order {
        if live_set.contains(&id) {
            cur_band = (cur_band + 1).min(live.len());
        } else {
            band_leaves[cur_band].push(id);
        }
    }

    let mut bands = Vec::with_capacity(band_leaves.len());
    for (idx, keep) in band_leaves.iter().enumerate() {
        if idx == 0 {
            if keep.is_empty() {
                bands.push(Some(backdrop.clone()));
            } else {
                let keep_set: HashSet<ShapeId> = keep.iter().copied().collect();
                let skip: Vec<ShapeId> = leaf_order
                    .iter()
                    .copied()
                    .filter(|id| !keep_set.contains(id))
                    .collect();
                let content = render_content(pres, slide_idx, w, h, scale, ox, oy, &skip, state_fn);
                bands.push(Some(composite_over(backdrop, &content)));
            }
        } else if keep.is_empty() {
            bands.push(None);
        } else {
            let keep_set: HashSet<ShapeId> = keep.iter().copied().collect();
            let skip: Vec<ShapeId> = leaf_order
                .iter()
                .copied()
                .filter(|id| !keep_set.contains(id))
                .collect();
            let overlay = render_content(pres, slide_idx, w, h, scale, ox, oy, &skip, state_fn);
            bands.push(Some(overlay));
        }
    }

    let mut decor = Vec::with_capacity(live.len());
    for entry in live {
        let mask = entry
            .needs_mask
            .then(|| render_shape_mask(pres, slide_idx, entry.id, leaf_order, w, h, scale, ox, oy, state_fn));
        let border = entry
            .needs_border
            .then(|| render_shape_border(pres, slide_idx, entry.id, leaf_order, w, h, scale, ox, oy, state_fn));
        decor.push(LiveDecor { mask, border });
    }

    (bands, decor)
}

/// Lays the dirty part of `content` over `out` and empties it.
fn flush(out: &mut Image, content: &mut Image, dirty: &mut Option<[usize; 4]>) {
    let Some([x0, y0, x1, y1]) = dirty.take() else { return };
    let stride = out.width as usize * 4;
    for y in y0..y1 {
        let row = y * stride + x0 * 4..y * stride + x1 * 4;
        over(&mut out.pixels[row.clone()], &content.pixels[row.clone()]);
        content.pixels[row].fill(0);
    }
}

fn assemble_bands(
    bands: &[Option<Image>],
    decor: &[LiveDecor],
    live: &[LiveEntry],
) -> Image {
    let mut out = bands[0].as_ref().expect("band 0 always present").clone();
    for (i, entry) in live.iter().enumerate() {
        let mask = decor.get(i).and_then(|d| d.mask.as_deref());
        blit_live_entry(&mut out, entry, mask);
        if let Some(border) = decor.get(i).and_then(|d| d.border.as_ref()) {
            composite_over_in_place(&mut out, border);
        }
        if let Some(above) = bands.get(i + 1).and_then(|b| b.as_ref()) {
            composite_over_in_place(&mut out, above);
        }
    }
    out
}

/// Renders an anti-aliased alpha mask (1 byte/pixel) for a single shape using `deckcraft-render`,
/// preserving its preset/custom geometry, rotation, flip, group transforms and animation state.
#[allow(clippy::too_many_arguments)]
fn render_shape_mask(
    pres: &Presentation,
    slide_idx: usize,
    target: ShapeId,
    leaf_order: &[ShapeId],
    w: u32,
    h: u32,
    scale: f64,
    ox: f64,
    oy: f64,
    state_fn: &dyn Fn(ShapeId) -> ShapeState,
) -> Vec<u8> {
    let Some(slide) = pres.slides.get(slide_idx) else {
        return vec![255; (w * h) as usize];
    };
    let mut mod_slide = (**slide).clone();
    mutate_shape_by_id(&mut mod_slide.shapes, target, &mut |s| {
        s.kind = ShapeKind::Shape;
        s.fill = Some(Fill::solid(ColorRef::rgb(Rgba::WHITE)));
        s.line = Some(Line { fill: Some(Fill::None), ..Default::default() });
        s.effects = None;
        s.text = None;
        s.style = None;
    });
    let mini = single_slide_pres(pres, mod_slide);
    let skip: Vec<ShapeId> = leaf_order.iter().copied().filter(|&id| id != target).collect();
    let img = render_content(&mini, 0, w, h, scale, ox, oy, &skip, state_fn);
    img.pixels.chunks_exact(4).map(|px| px[3]).collect()
}

/// Renders only the border (`line`) and any shape text of a live shape over transparency.
#[allow(clippy::too_many_arguments)]
fn render_shape_border(
    pres: &Presentation,
    slide_idx: usize,
    target: ShapeId,
    leaf_order: &[ShapeId],
    w: u32,
    h: u32,
    scale: f64,
    ox: f64,
    oy: f64,
    state_fn: &dyn Fn(ShapeId) -> ShapeState,
) -> Image {
    let Some(slide) = pres.slides.get(slide_idx) else {
        return Image::default();
    };
    let mut mod_slide = (**slide).clone();
    mutate_shape_by_id(&mut mod_slide.shapes, target, &mut |s| {
        s.kind = ShapeKind::Shape;
        s.fill = Some(Fill::None);
        s.effects = None;
    });
    let mini = single_slide_pres(pres, mod_slide);
    let skip: Vec<ShapeId> = leaf_order.iter().copied().filter(|&id| id != target).collect();
    render_content(&mini, 0, w, h, scale, ox, oy, &skip, state_fn)
}

fn single_slide_pres(pres: &Presentation, slide: Slide) -> Presentation {
    Presentation {
        slide_size: pres.slide_size,
        masters: pres.masters.clone(),
        slides: vec![Arc::new(slide)],
        default_text_style: pres.default_text_style.clone(),
        ..Default::default()
    }
}

fn mutate_shape_by_id(shapes: &mut [Shape], target: ShapeId, f: &mut dyn FnMut(&mut Shape)) {
    for s in shapes {
        if s.id == target {
            f(s);
            return;
        }
        if let ShapeKind::Group { children, .. } = &mut s.kind {
            mutate_shape_by_id(children, target, f);
        }
    }
}

pub(crate) fn fit_transform(pres: &Presentation, w: u32, h: u32) -> (f64, f64, f64) {
    let sw = pres.slide_size.width.max(1.0);
    let sh = pres.slide_size.height.max(1.0);
    let scale = (w as f64 / sw).min(h as f64 / sh);
    let ox = ((w as f64 - sw * scale) * 0.5).floor();
    let oy = ((h as f64 - sh * scale) * 0.5).floor();
    (scale, ox, oy)
}

/// The pixels of a frame that the slide covers.
pub(crate) fn slide_area(pres: &Presentation, w: u32, h: u32) -> crate::transition::Area {
    let (scale, ox, oy) = fit_transform(pres, w, h);
    let (x, y) = (ox.max(0.0) as usize, oy.max(0.0) as usize);
    let fit = |size: f64, room: usize| ((size * scale).round() as usize).min(room);
    crate::transition::Area {
        x,
        y,
        w: fit(pres.slide_size.width, (w as usize).saturating_sub(x)),
        h: fit(pres.slide_size.height, (h as usize).saturating_sub(y)),
    }
}

pub(crate) fn render_threads() -> u16 {
    std::thread::available_parallelism()
        .map(|n| n.get().min(8) as u16)
        .unwrap_or(0)
}

fn render_backdrop(pres: &Presentation, key: SlideKey) -> Image {
    let (scale, ox, oy) = fit_transform(pres, key.width, key.height);
    let opts = RenderOpts {
        scale,
        offset: (ox, oy),
        size: Some((key.width, key.height)),
        clear: Some(Rgba::BLACK),
        threads: render_threads(),
        ..Default::default()
    };
    deckcraft_render::render_slide_part(pres, key.slide, SlidePart::Backdrop, &opts)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn render_content(
    pres: &Presentation,
    slide: usize,
    w: u32,
    h: u32,
    scale: f64,
    ox: f64,
    oy: f64,
    skip: &[ShapeId],
    state_fn: &dyn Fn(ShapeId) -> ShapeState,
) -> Image {
    let opts = RenderOpts {
        scale,
        offset: (ox, oy),
        size: Some((w, h)),
        clear: None,
        state: Some(state_fn),
        skip,
        threads: render_threads(),
        ..Default::default()
    };
    deckcraft_render::render_slide_part(pres, slide, SlidePart::Content, &opts)
}

/// Renders slide `slide` in its resting state (every object in its place, no animation state),
/// matching PowerPoint's own slide export.
pub fn render_static(pres: &Presentation, slide: usize, width: u32, height: u32) -> FrameImage {
    let w = width.clamp(1, deckcraft_render::MAX_SIDE);
    let h = height.clamp(1, deckcraft_render::MAX_SIDE);
    let (scale, ox, oy) = fit_transform(pres, w, h);
    let backdrop = render_backdrop(pres, SlideKey { slide, width: w, height: h });
    let content = render_content(pres, slide, w, h, scale, ox, oy, &[], &|_| ShapeState::default());
    let image = composite_over(&backdrop, &content);
    FrameImage { width: w, height: h, image }
}

/// Premultiplied RGBA8 SrcOver: `content` (transparent where empty) over opaque `backdrop`.
fn composite_over(backdrop: &Image, content: &Image) -> Image {
    let mut out = backdrop.clone();
    composite_over_in_place(&mut out, content);
    out
}

fn composite_over_in_place(dst_img: &mut Image, top: &Image) {
    over(&mut dst_img.pixels, &top.pixels);
}

fn over(dst: &mut [u8], top: &[u8]) {
    for (dst, src) in dst.chunks_exact_mut(4).zip(top.chunks_exact(4)) {
        let a = src[3];
        if a == 0 {
            continue;
        }
        if a == 255 {
            dst.copy_from_slice(src);
            continue;
        }
        let inv = (255 - a) as u16;
        dst[0] = src[0].saturating_add(div_255(dst[0] as u16 * inv));
        dst[1] = src[1].saturating_add(div_255(dst[1] as u16 * inv));
        dst[2] = src[2].saturating_add(div_255(dst[2] as u16 * inv));
        dst[3] = 255;
    }
}

#[inline]
fn div_255(x: u16) -> u8 {
    ((x + 128 + ((x + 128) >> 8)) >> 8) as u8
}

fn blit_live_entry(dst: &mut Image, entry: &LiveEntry, mask: Option<&[u8]>) {
    if is_axis_aligned_positive(entry.screen_affine) && mask.is_none() {
        let (x0, y0) = apply(entry.screen_affine, 0.0, 0.0);
        let (x1, y1) = apply(entry.screen_affine, entry.xf.w, entry.xf.h);
        let rx = x0.round() as i32;
        let ry = y0.round() as i32;
        let rw = (x1 - x0).round().max(1.0) as i32;
        let rh = (y1 - y0).round().max(1.0) as i32;
        blit_live_axis_aligned(dst, &entry.pixels, entry.crop, (rx, ry, rw, rh), entry.opacity);
    } else {
        blit_live_transformed(
            dst,
            &entry.pixels,
            entry.crop,
            entry.xf.w,
            entry.xf.h,
            entry.screen_affine,
            entry.opacity,
            mask,
        );
    }
}

/// Fast 8-bit fixed-point bilinear blit for axis-aligned rectangular live frames (opaque video
/// or straight-alpha transparent 3D frames).
fn blit_live_axis_aligned(
    dst: &mut Image,
    src: &LivePixels,
    crop: [f64; 4],
    rect: (i32, i32, i32, i32),
    opacity: f64,
) {
    let (sw_u32, sh_u32) = src.dims();
    if sw_u32 == 0 || sh_u32 == 0 || dst.width == 0 || dst.height == 0 {
        return;
    }
    let (rx, ry, rw, rh) = rect;
    if rw <= 0 || rh <= 0 {
        return;
    }

    let [cl, ct, cr, cb] = crop;
    let u0 = cl.clamp(0.0, 0.99);
    let v0 = ct.clamp(0.0, 0.99);
    let u1 = (1.0 - cr).clamp(u0 + 0.01, 1.0);
    let v1 = (1.0 - cb).clamp(v0 + 0.01, 1.0);

    let x_start = rx.max(0);
    let y_start = ry.max(0);
    let x_end = (rx + rw).min(dst.width as i32);
    let y_end = (ry + rh).min(dst.height as i32);
    if x_start >= x_end || y_start >= y_end {
        return;
    }

    let src_w = sw_u32 as usize;
    let src_h = sh_u32 as usize;
    let dst_w = dst.width as usize;
    let max_x = (src_w - 1) as f64;
    let max_y = (src_h - 1) as f64;
    // Pixel centres on both sides, so a frame as large as its box is copied 1:1.
    let source = |unit: f64, len: usize, max: f64| (unit * len as f64 - 0.5).clamp(0.0, max);

    let cols = (x_end - x_start) as usize;
    let mut x_map: Vec<(usize, usize, u32)> = Vec::with_capacity(cols);
    for dx in x_start..x_end {
        let fx = ((dx - rx) as f64 + 0.5) / rw as f64;
        let sx = source(u0 + fx * (u1 - u0), src_w, max_x);
        let x0 = sx.floor() as usize;
        let x1 = (x0 + 1).min(src_w - 1);
        let wx = ((sx - x0 as f64) * 256.0).round() as u32;
        x_map.push((x0 * 4, x1 * 4, wx));
    }

    let alpha_u = (opacity.clamp(0.0, 1.0) * 255.0).round() as u16;
    let src_opaque = src.is_opaque();
    let opaque_fast = src_opaque && alpha_u >= 255;
    let src_rgba = src.rgba();

    for dy in y_start..y_end {
        let fy = ((dy - ry) as f64 + 0.5) / rh as f64;
        let sy = source(v0 + fy * (v1 - v0), src_h, max_y);
        let y0 = sy.floor() as usize;
        let y1 = (y0 + 1).min(src_h - 1);
        let wy = ((sy - y0 as f64) * 256.0).round() as u32;
        let iwy = 256 - wy;

        let row0 = y0 * src_w * 4;
        let row1 = y1 * src_w * 4;
        let dst_row = (dy as usize * dst_w + x_start as usize) * 4;

        for (col, &(x0_off, x1_off, wx)) in x_map.iter().enumerate() {
            let iwx = 256 - wx;
            let o00 = row0 + x0_off;
            let o10 = row0 + x1_off;
            let o01 = row1 + x0_off;
            let o11 = row1 + x1_off;
            let di = dst_row + col * 4;

            let a = if src_opaque {
                alpha_u
            } else {
                let top_a = src_rgba[o00 + 3] as u32 * iwx + src_rgba[o10 + 3] as u32 * wx;
                let bot_a = src_rgba[o01 + 3] as u32 * iwx + src_rgba[o11 + 3] as u32 * wx;
                let sa = ((top_a * iwy + bot_a * wy + 32_768) >> 16) as u16;
                if sa == 0 {
                    continue;
                }
                div_255(sa * alpha_u) as u16
            };
            let inv_a = 255 - a;

            for c in 0..3 {
                let top = src_rgba[o00 + c] as u32 * iwx + src_rgba[o10 + c] as u32 * wx;
                let bot = src_rgba[o01 + c] as u32 * iwx + src_rgba[o11 + c] as u32 * wx;
                let val = ((top * iwy + bot * wy + 32_768) >> 16) as u8;
                dst.pixels[di + c] = if opaque_fast || a >= 255 {
                    val
                } else {
                    div_255(val as u16 * a + dst.pixels[di + c] as u16 * inv_a)
                };
            }
            dst.pixels[di + 3] = 255;
        }
    }
}

/// General transformed & shape-masked bilinear blit (supports rotation, flip, rounded/ellipse/custom
/// clip masks, transparent 3D layers, and animation transforms).
#[allow(clippy::too_many_arguments)]
fn blit_live_transformed(
    dst: &mut Image,
    src: &LivePixels,
    crop: [f64; 4],
    local_w: f64,
    local_h: f64,
    screen_affine: DAffine2,
    opacity: f64,
    mask: Option<&[u8]>,
) {
    let (sw_u32, sh_u32) = src.dims();
    if sw_u32 == 0 || sh_u32 == 0 || dst.width == 0 || dst.height == 0 {
        return;
    }
    if local_w <= 1e-6 || local_h <= 1e-6 {
        return;
    }
    let det = screen_affine.matrix2.determinant();
    if !det.is_finite() || det.abs() < 1e-12 {
        return;
    }
    let inv = screen_affine.inverse();

    let corners = [
        apply(screen_affine, 0.0, 0.0),
        apply(screen_affine, local_w, 0.0),
        apply(screen_affine, 0.0, local_h),
        apply(screen_affine, local_w, local_h),
    ];
    let min_x = corners.iter().map(|c| c.0).fold(f64::INFINITY, f64::min).floor() as i32;
    let min_y = corners.iter().map(|c| c.1).fold(f64::INFINITY, f64::min).floor() as i32;
    let max_x = corners.iter().map(|c| c.0).fold(f64::NEG_INFINITY, f64::max).ceil() as i32;
    let max_y = corners.iter().map(|c| c.1).fold(f64::NEG_INFINITY, f64::max).ceil() as i32;

    let x_start = min_x.max(0);
    let y_start = min_y.max(0);
    let x_end = max_x.min(dst.width as i32);
    let y_end = max_y.min(dst.height as i32);
    if x_start >= x_end || y_start >= y_end {
        return;
    }

    let [cl, ct, cr, cb] = crop;
    let u0 = cl.clamp(0.0, 0.99);
    let v0 = ct.clamp(0.0, 0.99);
    let u_span = (1.0 - cr).clamp(u0 + 0.01, 1.0) - u0;
    let v_span = (1.0 - cb).clamp(v0 + 0.01, 1.0) - v0;

    let src_w = sw_u32 as usize;
    let src_h = sh_u32 as usize;
    let dst_w = dst.width as usize;
    let smax_x = (src_w - 1) as f64;
    let smax_y = (src_h - 1) as f64;
    let op_u = (opacity.clamp(0.0, 1.0) * 255.0).round() as u16;
    let src_opaque = src.is_opaque();
    let src_rgba = src.rgba();

    for dy in y_start..y_end {
        let py = dy as f64 + 0.5;
        let dst_row = dy as usize * dst_w;
        for dx in x_start..x_end {
            let p_idx = dst_row + dx as usize;
            let mask_a = match mask {
                Some(m) => {
                    let a = m[p_idx];
                    if a == 0 {
                        continue;
                    }
                    a as u16
                }
                None => 255u16,
            };
            let (lx, ly) = apply(inv, dx as f64 + 0.5, py);
            let fx = lx / local_w;
            let fy = ly / local_h;
            if !(0.0..=1.0).contains(&fx) || !(0.0..=1.0).contains(&fy) {
                continue;
            }

            let sx = ((u0 + fx * u_span) * src_w as f64 - 0.5).clamp(0.0, smax_x);
            let sy = ((v0 + fy * v_span) * src_h as f64 - 0.5).clamp(0.0, smax_y);
            let x0 = sx.floor() as usize;
            let y0 = sy.floor() as usize;
            let x1 = (x0 + 1).min(src_w - 1);
            let y1 = (y0 + 1).min(src_h - 1);
            let wx = ((sx - x0 as f64) * 256.0).round() as u32;
            let wy = ((sy - y0 as f64) * 256.0).round() as u32;
            let iwx = 256 - wx;
            let iwy = 256 - wy;

            let row0 = y0 * src_w * 4;
            let row1 = y1 * src_w * 4;
            let o00 = row0 + x0 * 4;
            let o10 = row0 + x1 * 4;
            let o01 = row1 + x0 * 4;
            let o11 = row1 + x1 * 4;

            let base_a = div_255(mask_a * op_u) as u16;
            let a = if src_opaque {
                base_a
            } else {
                let top_a = src_rgba[o00 + 3] as u32 * iwx + src_rgba[o10 + 3] as u32 * wx;
                let bot_a = src_rgba[o01 + 3] as u32 * iwx + src_rgba[o11 + 3] as u32 * wx;
                let sa = ((top_a * iwy + bot_a * wy + 32_768) >> 16) as u16;
                if sa == 0 {
                    continue;
                }
                div_255(sa * base_a) as u16
            };
            let inv_a = 255 - a;
            let di = p_idx * 4;
            for c in 0..3 {
                let top = src_rgba[o00 + c] as u32 * iwx + src_rgba[o10 + c] as u32 * wx;
                let bot = src_rgba[o01 + c] as u32 * iwx + src_rgba[o11 + c] as u32 * wx;
                let val = ((top * iwy + bot * wy + 32_768) >> 16) as u8;
                dst.pixels[di + c] = if a >= 255 {
                    val
                } else {
                    div_255(val as u16 * a + dst.pixels[di + c] as u16 * inv_a)
                };
            }
            dst.pixels[di + 3] = 255;
        }
    }
}
