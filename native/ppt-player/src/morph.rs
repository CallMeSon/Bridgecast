//! The Morph transition: DeckCraft's frame of moving shapes (`morph_frame`), drawn by its own
//! renderer (`render_blend`). We give it the old slide as it was left and the new slide's shapes
//! as they are before their first click.

use deckcraft_model::{Presentation, ShapeId, Slide, resolve};
use deckcraft_render::{Image, PathMorph, RenderOpts, ShapeState, TextMorph};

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
        let ids: std::collections::HashMap<ShapeId, ShapeId> = m
            .shapes
            .iter()
            .filter(|(_, from_old)| !from_old)
            .map(|(s, _)| s.id)
            .zip(new.shapes.iter().map(|s| s.id).filter(|&id| !hidden(id)))
            .collect();
        let shapes_state = |id: ShapeId| {
            let mut st = ids.get(&id).map_or_else(ShapeState::default, |&own| state(own));
            st.opacity *= m.opacity_of(id);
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
