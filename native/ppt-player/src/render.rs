//! Slide rasterization via `deckcraft-render` plus compositing of active video frames.

use deckcraft_anim::{ShowState, Timeline};
use deckcraft_model::{Presentation, Rgba, ShapeId, ShapeKind, resolve};
use deckcraft_render::{Image, ParaState, RenderOpts, ShapeState};

use crate::media::SlideMedia;

#[derive(Clone, Debug)]
pub struct FrameImage {
    pub width: u32,
    pub height: u32,
    /// Premultiplied RGBA8 pixels (same layout as `deckcraft_render::Image`).
    image: Image,
}

impl FrameImage {
    pub fn to_png(&self) -> Vec<u8> {
        self.image.to_png()
    }

    pub fn to_straight_rgba(&self) -> Vec<u8> {
        self.image.to_straight()
    }

    pub fn pixel(&self, x: u32, y: u32) -> [u8; 4] {
        self.image.pixel(x, y)
    }
}

pub fn render_current(
    pres: &Presentation,
    show: &ShowState,
    timeline: &Timeline,
    media: &mut SlideMedia,
    step_t: f64,
    width: u32,
    height: u32,
) -> FrameImage {
    let w = width.clamp(1, deckcraft_render::MAX_SIDE);
    let h = height.clamp(1, deckcraft_render::MAX_SIDE);

    let sw = pres.slide_size.width.max(1.0);
    let sh = pres.slide_size.height.max(1.0);
    let scale = (w as f64 / sw).min(h as f64 / sh);
    let ox = ((w as f64 - sw * scale) * 0.5).floor();
    let oy = ((h as f64 - sh * scale) * 0.5).floor();

    let t_anim = if show.playing { step_t } else { 0.0 };
    let plays = show.trigger_plays();
    let stamps = show.trigger_stamps();
    let state_fn = |id: ShapeId| -> ShapeState {
        let base = timeline.state_ordered(id, None, show.step, t_anim, &plays, &stamps);
        let mut st = ShapeState::from(base);
        let para_ids = timeline.paragraph_targets(id);
        if !para_ids.is_empty() {
            st.paras = para_ids
                .into_iter()
                .map(|p| {
                    let ps = timeline.state_ordered(id, Some(p), show.step, t_anim, &plays, &stamps);
                    (p, ParaState::from(ps))
                })
                .collect();
        }
        st
    };

    let threads = std::thread::available_parallelism()
        .map(|n| n.get().min(8) as u16)
        .unwrap_or(0);

    let opts = RenderOpts {
        scale,
        offset: (ox, oy),
        size: Some((w, h)),
        clear: Some(Rgba::BLACK),
        state: Some(&state_fn),
        threads,
        ..Default::default()
    };

    let mut image = deckcraft_render::render_slide(pres, show.slide, &opts);

    if let Some(slide) = crate::slide_arc(pres, show.slide)
        && let Some(rctx) = resolve::Ctx::for_slide(pres, slide)
    {
        let mut video_shapes = Vec::new();
        deckcraft_model::walk(&slide.shapes, &mut |s, _| {
            if matches!(&s.kind, ShapeKind::Media(c) if c.video) {
                let st = state_fn(s.id);
                if st.visible && st.opacity > 0.001 {
                    let xf = resolve::xfrm(&rctx, s);
                    video_shapes.push((s.id, xf, st.opacity));
                }
            }
        });
        for (id, xf, opacity) in video_shapes {
            if let Some((frame, crop)) = media.video_frame_at(id, step_t) {
                let dst_x = (ox + xf.x * scale).round() as i32;
                let dst_y = (oy + xf.y * scale).round() as i32;
                let dst_w = (xf.w * scale).round().max(1.0) as i32;
                let dst_h = (xf.h * scale).round().max(1.0) as i32;
                blit_video_frame(&mut image, &frame, crop, (dst_x, dst_y, dst_w, dst_h), opacity);
            }
        }
    }

    FrameImage { width: image.width, height: image.height, image }
}

fn blit_video_frame(
    dst: &mut Image,
    src: &deckcraft_media::Frame,
    crop: [f64; 4],
    rect: (i32, i32, i32, i32),
    opacity: f64,
) {
    if src.width == 0 || src.height == 0 || dst.width == 0 || dst.height == 0 {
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

    let sw = src.width as f64;
    let sh = src.height as f64;
    let alpha = opacity.clamp(0.0, 1.0) as f32;
    let inv_alpha = 1.0 - alpha;

    for dy in y_start..y_end {
        let fy = (dy - ry) as f64 / rh as f64;
        let sy = ((v0 + fy * (v1 - v0)) * (sh - 1.0)).clamp(0.0, sh - 1.0);
        let y0 = sy.floor() as usize;
        let y1 = (y0 + 1).min(src.height as usize - 1);
        let wy = (sy - y0 as f64) as f32;

        for dx in x_start..x_end {
            let fx = (dx - rx) as f64 / rw as f64;
            let sx = ((u0 + fx * (u1 - u0)) * (sw - 1.0)).clamp(0.0, sw - 1.0);
            let x0 = sx.floor() as usize;
            let x1 = (x0 + 1).min(src.width as usize - 1);
            let wx = (sx - x0 as f64) as f32;

            let p00 = sample_rgba(src, x0, y0);
            let p10 = sample_rgba(src, x1, y0);
            let p01 = sample_rgba(src, x0, y1);
            let p11 = sample_rgba(src, x1, y1);

            let di = (dy as usize * dst.width as usize + dx as usize) * 4;
            for c in 0..3 {
                let top = p00[c] as f32 * (1.0 - wx) + p10[c] as f32 * wx;
                let bot = p01[c] as f32 * (1.0 - wx) + p11[c] as f32 * wx;
                let val = top * (1.0 - wy) + bot * wy;
                if alpha >= 0.999 {
                    dst.pixels[di + c] = val.round().clamp(0.0, 255.0) as u8;
                } else {
                    let blended = val * alpha + dst.pixels[di + c] as f32 * inv_alpha;
                    dst.pixels[di + c] = blended.round().clamp(0.0, 255.0) as u8;
                }
            }
            dst.pixels[di + 3] = 255;
        }
    }
}

#[inline]
fn sample_rgba(src: &deckcraft_media::Frame, x: usize, y: usize) -> [u8; 4] {
    let i = (y * src.width as usize + x) * 4;
    [src.rgba[i], src.rgba[i + 1], src.rgba[i + 2], src.rgba[i + 3]]
}
