//! A slide's shapes as kept pictures: the still ones in runs, each animated one alone, so a
//! picture of a moving step draws only what changes.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use deckcraft_model::{AnimClass, Presentation, Shape, ShapeId, ShapeKind, resolve};
use deckcraft_render::{Image, ShapeState};
use glam::{DAffine2, DVec2, dvec2};

use crate::cover::{Cover, Covers};
use crate::render::{render_content, xfrm_affine};

/// One entry of a slide's drawing order.
pub(crate) enum Part {
    /// Shapes drawn into one picture. `unit` is set for a top-level shape that is animated (or
    /// holds an animated one); `ids` are the shapes and groups whose states change that picture.
    Shapes { keep: Vec<ShapeId>, ids: Vec<ShapeId>, unit: Option<ShapeId> },
    /// A video or 3D model.
    Live(ShapeId),
}

fn visit<'a>(shape: &'a Shape, depth: usize, f: &mut dyn FnMut(&'a Shape)) {
    if depth > 32 || shape.hidden {
        return;
    }
    f(shape);
    if let ShapeKind::Group { children, .. } = &shape.kind {
        children.iter().for_each(|c| visit(c, depth + 1, f));
    }
}

fn shapes_of(pres: &Presentation, slide: usize) -> &[Shape] {
    pres.slides.get(slide).map_or(&[], |s| &s.shapes)
}

/// The videos and 3D models of a slide.
pub(crate) fn live_ids(pres: &Presentation, slide: usize, is_model: impl Fn(ShapeId) -> bool) -> HashSet<ShapeId> {
    let mut live = HashSet::new();
    for shape in shapes_of(pres, slide) {
        visit(shape, 0, &mut |s| {
            if matches!(&s.kind, ShapeKind::Media(c) if c.video) || is_model(s.id) {
                live.insert(s.id);
            }
        });
    }
    live
}

pub(crate) fn plan(pres: &Presentation, slide: usize, live: &HashSet<ShapeId>) -> Vec<Part> {
    let animated: HashSet<ShapeId> = pres.slides.get(slide).map_or_else(HashSet::new, |s| {
        s.animations.iter().filter(|a| a.class != AnimClass::Media).map(|a| a.shape).collect()
    });
    let mut parts = Vec::new();
    let (mut keep, mut ids) = (Vec::new(), Vec::new());
    let flush = |parts: &mut Vec<Part>, keep: &mut Vec<ShapeId>, ids: &mut Vec<ShapeId>, unit| {
        if !keep.is_empty() {
            parts.push(Part::Shapes { keep: std::mem::take(keep), ids: std::mem::take(ids), unit });
        }
        ids.clear();
    };
    for top in shapes_of(pres, slide) {
        let mut inside = Vec::new();
        visit(top, 0, &mut |s| inside.push(s));
        let unit = inside.iter().any(|s| animated.contains(&s.id)).then_some(top.id);
        if unit.is_some() {
            flush(&mut parts, &mut keep, &mut ids, None);
        }
        for s in &inside {
            if live.contains(&s.id) {
                flush(&mut parts, &mut keep, &mut ids, unit);
                parts.push(Part::Live(s.id));
                continue;
            }
            ids.push(s.id);
            if !matches!(s.kind, ShapeKind::Group { .. }) {
                keep.push(s.id);
            }
        }
        if unit.is_some() {
            flush(&mut parts, &mut keep, &mut ids, unit);
        }
    }
    flush(&mut parts, &mut keep, &mut ids, None);
    parts
}

/// The slide and frame size pictures are drawn for.
#[derive(Clone, Copy)]
pub(crate) struct Canvas<'a> {
    pub pres: &'a Presentation,
    pub slide: usize,
    pub w: u32,
    pub h: u32,
    pub scale: f64,
    pub ox: f64,
    pub oy: f64,
}

impl<'a> Canvas<'a> {
    pub fn new(pres: &'a Presentation, slide: usize, w: u32, h: u32) -> Self {
        let (scale, ox, oy) = crate::render::fit_transform(pres, w, h);
        Canvas { pres, slide, w, h, scale, ox, oy }
    }

    fn draw(&self, keep: &[ShapeId], state: &dyn Fn(ShapeId) -> ShapeState) -> Picture {
        let kept: HashSet<ShapeId> = keep.iter().copied().collect();
        let mut skip = Vec::new();
        for top in shapes_of(self.pres, self.slide) {
            visit(top, 0, &mut |s| {
                if !matches!(s.kind, ShapeKind::Group { .. }) && !kept.contains(&s.id) {
                    skip.push(s.id);
                }
            });
        }
        let Canvas { pres, slide, w, h, scale, ox, oy } = *self;
        Picture::crop(&render_content(pres, slide, w, h, scale, ox, oy, &skip, state))
    }
}

/// The part of a drawn canvas that is not empty (premultiplied RGBA).
pub(crate) struct Picture {
    x: usize,
    y: usize,
    w: usize,
    h: usize,
    pixels: Vec<u8>,
    /// It reaches the canvas edge, so part of it may be missing and it cannot be moved.
    cut: bool,
}

impl Picture {
    fn crop(image: &Image) -> Self {
        let (width, height) = (image.width as usize, image.height as usize);
        let (mut x0, mut y0, mut x1, mut y1) = (width, height, 0, 0);
        for (y, row) in image.pixels.chunks_exact(width.max(1) * 4).enumerate() {
            let used = |p: &[u8]| p[3] != 0;
            let Some(first) = row.chunks_exact(4).position(used) else { continue };
            let last = row.chunks_exact(4).rposition(used).unwrap_or(first);
            (x0, x1) = (x0.min(first), x1.max(last + 1));
            (y0, y1) = (y0.min(y), y + 1);
        }
        if x1 <= x0 {
            return Picture { x: 0, y: 0, w: 0, h: 0, pixels: Vec::new(), cut: false };
        }
        let mut pixels = Vec::with_capacity((x1 - x0) * (y1 - y0) * 4);
        for y in y0..y1 {
            pixels.extend_from_slice(&image.pixels[(y * width + x0) * 4..(y * width + x1) * 4]);
        }
        let cut = x0 == 0 || y0 == 0 || x1 == width || y1 == height;
        Picture { x: x0, y: y0, w: x1 - x0, h: y1 - y0, pixels, cut }
    }
}

/// What of a placed picture shows while its shape is being uncovered.
#[derive(Clone, Copy, PartialEq)]
pub(crate) struct Mask {
    cover: Cover,
    shown: f64,
    /// From frame pixels to the shape's box, 0..1 each way.
    to_box: DAffine2,
}

impl Canvas<'_> {
    fn mask(&self, shape: ShapeId, cover: Cover, shown: f64, state: &ShapeState) -> Option<Mask> {
        let slide = self.pres.slides.get(self.slide)?;
        let ctx = resolve::Ctx::for_slide(self.pres, slide)?;
        let xf = resolve::xfrm(&ctx, slide.shapes.iter().find(|s| s.id == shape)?);
        let centre = dvec2(xf.x + xf.w / 2.0, xf.y + xf.h / 2.0);
        // As the rasterizer applies a state: moved, then turned and grown about the centre.
        let to_frame = DAffine2::from_translation(dvec2(self.ox, self.oy))
            * DAffine2::from_scale(DVec2::splat(self.scale))
            * DAffine2::from_translation(dvec2(state.offset.x, state.offset.y) + centre)
            * DAffine2::from_angle(state.rotate.to_radians())
            * DAffine2::from_scale(dvec2(state.scale.0, state.scale.1))
            * DAffine2::from_translation(-centre)
            * xfrm_affine(&xf)
            * DAffine2::from_scale(dvec2(xf.w.max(0.01), xf.h.max(0.01)));
        let to_box = to_frame.inverse();
        to_box.is_finite().then_some(Mask { cover, shown, to_box })
    }
}

/// A picture, moved by whole pixels, faded and perhaps partly uncovered.
pub(crate) struct Placement {
    pub picture: Arc<Picture>,
    pub dx: i64,
    pub dy: i64,
    pub alpha: u8,
    pub mask: Option<Mask>,
}

impl Placement {
    /// Lays it over `content` (premultiplied, transparent where empty) with the rasterizer's own
    /// rounding, so placing pictures equals drawing their shapes. Returns the rectangle written,
    /// `[x0, y0, x1, y1]`.
    pub fn draw(&self, content: &mut Image) -> Option<[usize; 4]> {
        let p = &*self.picture;
        let (fw, fh) = (content.width as i64, content.height as i64);
        let (left, top) = (p.x as i64 + self.dx, p.y as i64 + self.dy);
        let (x0, x1) = (left.max(0), (left + p.w as i64).min(fw));
        let (y0, y1) = (top.max(0), (top + p.h as i64).min(fh));
        if x0 >= x1 || y0 >= y1 {
            return None;
        }
        let alpha = u16::from(self.alpha);
        let scaled = |v: u8, by: u16| ((u16::from(v) * by + 255) >> 8) as u8;
        let len = (x1 - x0) as usize * 4;
        for y in y0..y1 {
            let from = ((y - top) as usize * p.w + (x0 - left) as usize) * 4;
            let to = (y * fw + x0) as usize * 4;
            let src = &p.pixels[from..from + len];
            // The row's first pixel centre in the shape's box, and the step to the next one.
            let row = self.mask.map(|m| {
                let first = m.to_box.transform_point2(dvec2(x0 as f64 + 0.5, y as f64 + 0.5));
                (m, first, m.to_box.matrix2.x_axis)
            });
            let pixels = content.pixels[to..to + len].chunks_exact_mut(4).zip(src.chunks_exact(4));
            for (i, (d, s)) in pixels.enumerate() {
                if s[3] == 0 {
                    continue;
                }
                let mut alpha = alpha;
                if let Some((m, first, step)) = row {
                    let at = first + step * i as f64;
                    alpha = (f64::from(alpha) * m.cover.alpha(m.shown, at.x, at.y) + 0.5) as u16;
                    if alpha == 0 {
                        continue;
                    }
                }
                if alpha == 255 && s[3] == 255 {
                    d.copy_from_slice(s);
                    continue;
                }
                let faded = |v: u8| if alpha == 255 { v } else { scaled(v, alpha) };
                let inv = u16::from(255 - faded(s[3]));
                for k in 0..4 {
                    d[k] = faded(s[k]).saturating_add(scaled(d[k], inv));
                }
            }
        }
        Some([x0 as usize, y0 as usize, x1 as usize, y1 as usize])
    }
}

/// The kept pictures of one slide, by the shapes in them.
#[derive(Default)]
pub(crate) struct Layers {
    pictures: HashMap<Vec<ShapeId>, (String, Arc<Picture>)>,
}

impl Layers {
    /// The picture of `keep`, drawn again only when `key` differs from the kept one's.
    pub fn get(
        &mut self,
        canvas: &Canvas,
        keep: &[ShapeId],
        key: String,
        state: &dyn Fn(ShapeId) -> ShapeState,
        drawn: &mut usize,
    ) -> Arc<Picture> {
        if let Some((k, picture)) = self.pictures.get(keep)
            && *k == key
        {
            return Arc::clone(picture);
        }
        *drawn += 1;
        let picture = Arc::new(canvas.draw(keep, state));
        self.pictures.insert(keep.to_vec(), (key, Arc::clone(&picture)));
        picture
    }

    /// Where the picture of one part goes now, `None` when it does not show.
    pub fn place(
        &mut self,
        canvas: &Canvas,
        keep: &[ShapeId],
        ids: &[ShapeId],
        unit: Option<ShapeId>,
        covers: &Covers,
        state: &dyn Fn(ShapeId) -> ShapeState,
        drawn: &mut usize,
    ) -> Option<Placement> {
        // A covered shape's crop only says how far the cover has come: draw it whole and mask it.
        let cover = unit.and_then(|id| Some((id, covers.at(id, state(id).clip)?)));
        let mask = cover.and_then(|(id, (c, shown))| canvas.mask(id, c, shown, &state(id)));
        let state = |id: ShapeId| {
            let mut st = state(id);
            if cover.is_some_and(|(covered, _)| covered == id) {
                st.clip = None;
            }
            st
        };
        let at_rest = format!("{:?}", ShapeState::default());
        // Without the unit's own motion and fade, is everything at rest?
        let own = unit.map(&state);
        if own.as_ref().is_some_and(|st| !st.visible || st.opacity <= 0.001) {
            return None;
        }
        let states: Vec<String> = ids
            .iter()
            .map(|&id| {
                let mut st = state(id);
                if Some(id) == unit {
                    (st.offset, st.opacity) = (Default::default(), 1.0);
                }
                format!("{st:?}")
            })
            .collect();
        if states.iter().all(|s| *s == at_rest) {
            let picture = self.get(canvas, keep, String::new(), &|_| ShapeState::default(), drawn);
            let (dx, dy, opacity) = own.map_or((0, 0, 1.0), |st| {
                let px = |v: f64| (v * canvas.scale).round() as i64;
                (px(st.offset.x), px(st.offset.y), st.opacity)
            });
            if (dx, dy) == (0, 0) || !picture.cut {
                let alpha = (opacity.clamp(0.0, 1.0) as f32 * 255.0 + 0.5) as u8;
                return Some(Placement { picture, dx, dy, alpha, mask });
            }
        }
        let key: String = ids.iter().map(|&id| format!("{:?}", state(id))).collect();
        let picture = self.get(canvas, keep, key, &state, drawn);
        Some(Placement { picture, dx: 0, dy: 0, alpha: 255, mask })
    }
}
