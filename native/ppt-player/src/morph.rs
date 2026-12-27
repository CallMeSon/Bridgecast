//! The Morph transition: DeckCraft's frame of moving shapes (`morph_frame`), drawn by its own
//! renderer (`render_blend`). We give it the old slide as it was left and the new slide's shapes
//! as they are before their first click.

use std::collections::{HashMap, HashSet};

use deckcraft_model::{Presentation, Shape, ShapeId, ShapeKind, Slide, resolve};
use deckcraft_render::{Image, PathMorph, RenderOpts, ShapeState, TextMorph};

/// Shapes without a partner, and partners whose text differs, do not cross-fade in PowerPoint.
/// Measured on its video (four Morphs of one deck): the old ones are gone at a quarter of the way,
/// the new ones appear from 43% on.
const OLD_GONE: f64 = 0.25;
const NEW_FROM: f64 = 0.43;

/// The text of a shape and of the shapes grouped in it.
fn words(shape: &Shape) -> String {
    let own = shape.text.as_ref().map(|t| t.text()).unwrap_or_default();
    match &shape.kind {
        ShapeKind::Group { children, .. } => children.iter().fold(own, |all, child| all + &words(child)),
        _ => own,
    }
}

/// The opacity of an unpaired old and new shape at `progress` (0..1).
fn unpaired_opacity(progress: f64) -> (f64, f64) {
    let smooth = |p: f64| p * p * (3.0 - 2.0 * p);
    let t = progress.clamp(0.0, 1.0);
    let old = 1.0 - smooth(t.min(OLD_GONE)) / smooth(OLD_GONE);
    let rest = 1.0 - ((t - NEW_FROM) / (1.0 - NEW_FROM)).max(0.0);
    (old, 1.0 - rest * rest)
}

/// The slide a running Morph comes from.
pub(crate) struct Morph {
    from: usize,
    /// Without the shapes its animations hid, with moved shapes where they ended.
    old: Slide,
}

impl Morph {
    pub fn leaving(pres: &Presentation, from: usize, state: &dyn Fn(ShapeId) -> ShapeState) -> Option<Self> {
        let slide = pres.slides.get(from)?;
        let ctx = resolve::Ctx::for_slide(pres, slide)?;
        let mut old = Slide::clone(slide);
        old.shapes.retain_mut(|shape| {
            let st = state(shape.id);
            if st.offset != Default::default() {
                let mut at = resolve::xfrm(&ctx, shape);
                (at.x, at.y) = (at.x + st.offset.x, at.y + st.offset.y);
                shape.xfrm = Some(at);
            }
            st.visible && st.opacity > 0.001
        });
        Some(Morph { from, old })
    }

    /// The picture at `progress` (0..1) of the way to slide `to`, whose shapes are in `state`.
    /// `None` when DeckCraft cannot draw it.
    pub fn frame(
        &self,
        pres: &Presentation,
        to: usize,
        progress: f64,
        (width, height): (u32, u32),
        state: &dyn Fn(ShapeId) -> ShapeState,
    ) -> Option<Image> {
        let new = pres.slides.get(to)?;
        let hidden = |id| {
            let st = state(id);
            !st.visible || st.opacity <= 0.0
        };
        let m = deckcraft_anim::morph_frame(pres, &self.old, new, progress, &hidden);
        // Each shown shape of the new slide is one new-flagged shape of the frame, in order.
        let ids: HashMap<ShapeId, ShapeId> = m
            .shapes
            .iter()
            .filter(|(_, from_old)| !from_old)
            .map(|(s, _)| s.id)
            .zip(new.shapes.iter().map(|s| s.id).filter(|&id| !hidden(id)))
            .collect();
        let (paired_old, paired_new): (HashSet<ShapeId>, HashSet<ShapeId>) =
            deckcraft_anim::morph_pairs(&self.old, new).into_iter().filter(|&(_, b)| !hidden(b)).unzip();
        // The frame starts with the old slide's unpaired shapes.
        let alone = self.old.shapes.iter().filter(|s| !paired_old.contains(&s.id)).count();
        let mut leaving: HashSet<ShapeId> =
            m.shapes.iter().filter(|(_, from_old)| *from_old).take(alone).map(|(s, _)| s.id).collect();
        let mut coming: HashSet<ShapeId> =
            ids.iter().filter(|(_, own)| !paired_new.contains(*own)).map(|(&id, _)| id).collect();
        // A cross-fading pair is a new shape followed by its old one. With other text it fades like
        // two shapes without a partner, unless its words morph.
        for pair in m.shapes.windows(2) {
            if let [(new_shape, false), (old_shape, true)] = pair
                && words(new_shape).trim() != words(old_shape).trim()
                && !m.text.iter().any(|t| t.old == old_shape.id)
            {
                leaving.insert(old_shape.id);
                coming.insert(new_shape.id);
            }
        }
        let (old_opacity, new_opacity) = unpaired_opacity(progress);
        let shapes_state = |id: ShapeId| {
            let mut st = ids.get(&id).map_or_else(ShapeState::default, |&own| state(own));
            st.opacity *= if leaving.contains(&id) {
                old_opacity
            } else if coming.contains(&id) {
                new_opacity
            } else {
                m.opacity_of(id)
            };
            st
        };
        let (scale, ox, oy) = crate::render::fit_transform(pres, width, height);
        let opts = RenderOpts {
            scale,
            offset: (ox, oy),
            size: Some((width, height)),
            clear: Some(deckcraft_model::Rgba::BLACK),
            state: Some(&shapes_state),
            threads: crate::render::render_threads(),
            ..Default::default()
        };
        let text: Vec<_> = m
            .text
            .iter()
            .map(|x| TextMorph { old: x.old, new: x.new, from: x.from, to: x.to, chars: x.chars, t: m.mix })
            .collect();
        let paths: Vec<_> = m
            .paths
            .iter()
            .map(|x| PathMorph { id: x.id, from: x.from.clone(), from_box: x.from_box, to_box: x.to_box, t: m.mix })
            .collect();
        let panics = deckcraft_render::panics_caught();
        let image = deckcraft_render::render_blend(pres, (self.from, to), m.mix, &m.shapes, &text, &paths, &opts);
        (deckcraft_render::panics_caught() == panics && image.width == width).then_some(image)
    }
}
