//! Slide rasterization via `deckcraft-render`, with one owned backdrop/static cache, background
//! next-slide backdrop prefetch, and integer-bilinear video compositing.

use std::sync::Arc;
use std::sync::mpsc::{self, Receiver};

use deckcraft_anim::{ShowState, Timeline};
use deckcraft_model::{AnimClass, Presentation, Rgba, ShapeId, ShapeKind, resolve};
use deckcraft_render::{Image, ParaState, RenderOpts, ShapeState, SlidePart};

use crate::media::SlideMedia;

#[derive(Clone, Debug)]
pub struct FrameImage {
    pub width: u32,
    pub height: u32,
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

#[derive(Clone, Copy, PartialEq, Eq)]
struct BackdropKey {
    slide: usize,
    width: u32,
    height: u32,
}

#[derive(Clone, PartialEq, Eq)]
struct CompositeKey {
    backdrop: BackdropKey,
    step: usize,
    playing: bool,
    /// `None` when no 2D shape animation is moving on this step (static or video-only slide).
    anim_t_bits: Option<u64>,
    trigger_sig: Vec<(u32, usize, u64)>,
}

struct CachedBackdrop {
    key: BackdropKey,
    image: Image,
}

struct PendingBackdrop {
    key: BackdropKey,
    rx: Receiver<Image>,
}

struct CachedComposite {
    key: CompositeKey,
    image: Image,
}

struct CachedVideoOutput {
    key: CompositeKey,
    frames: Vec<(u32, Arc<deckcraft_media::Frame>)>,
    image: Image,
}

/// Single owner of cached backdrops, next-slide background prefetch, and settled slide composites.
/// Lives inside one `Player`, so a new file always starts with an empty cache.
#[derive(Default)]
pub struct SlideCache {
    last_size: Option<(u32, u32)>,
    backdrop: Option<CachedBackdrop>,
    prefetch: Option<PendingBackdrop>,
    composite: Option<CachedComposite>,
    video_output: Option<CachedVideoOutput>,
}

impl SlideCache {
    pub fn clear_current(&mut self) {
        self.backdrop = None;
        self.composite = None;
        self.video_output = None;
        self.prefetch = None;
    }

    pub fn on_slide_change(&mut self, pres: &Arc<Presentation>, slide: usize, next_slide: Option<usize>) {
        // Drop composites from the previous slide immediately so an old slide can never show.
        self.composite = None;
        self.video_output = None;
        if let Some((w, h)) = self.last_size {
            let cur_key = BackdropKey { slide, width: w, height: h };
            if self.backdrop.as_ref().is_none_or(|b| b.key != cur_key) {
                if self.prefetch.as_ref().is_some_and(|p| p.key == cur_key) {
                    if let Ok(img) = self.prefetch.as_ref().unwrap().rx.try_recv() {
                        self.prefetch = None;
                        self.backdrop = Some(CachedBackdrop { key: cur_key, image: img });
                    } else {
                        // Prefetch for this slide is still in flight: keep it so backdrop_for()
                        // receives it instead of discarding it and rendering twice.
                        self.backdrop = None;
                        return;
                    }
                } else {
                    self.backdrop = None;
                    self.prefetch = None;
                }
            }
            if let Some(next) = next_slide {
                self.ensure_prefetch(pres, BackdropKey { slide: next, width: w, height: h });
            }
        }
    }

    fn backdrop_for(&mut self, pres: &Arc<Presentation>, key: BackdropKey) -> &Image {
        self.last_size = Some((key.width, key.height));
        if self.backdrop.as_ref().is_some_and(|b| b.key == key) {
            return &self.backdrop.as_ref().unwrap().image;
        }
        // Size or slide changed: invalidate stale composites.
        self.composite = None;
        self.video_output = None;
        let image = if self.prefetch.as_ref().is_some_and(|p| p.key == key) {
            let pending = self.prefetch.take().unwrap();
            pending.rx.recv().unwrap_or_else(|_| render_backdrop(pres, key))
        } else {
            render_backdrop(pres, key)
        };
        self.backdrop = Some(CachedBackdrop { key, image });
        &self.backdrop.as_ref().unwrap().image
    }

    fn ensure_prefetch(&mut self, pres: &Arc<Presentation>, key: BackdropKey) {
        if self.backdrop.as_ref().is_some_and(|b| b.key == key) {
            return;
        }
        if self.prefetch.as_ref().is_some_and(|p| p.key == key) {
            return;
        }
        let (tx, rx) = mpsc::sync_channel(1);
        let pres = Arc::clone(pres);
        let spawned = std::thread::Builder::new()
            .name("ppt-player-backdrop".into())
            .spawn(move || {
                let img = render_backdrop(&pres, key);
                let _ = tx.send(img);
            });
        if spawned.is_ok() {
            self.prefetch = Some(PendingBackdrop { key, rx });
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub fn render_current(
    pres: &Arc<Presentation>,
    show: &ShowState,
    timeline: &Timeline,
    media: &mut SlideMedia,
    cache: Option<&mut SlideCache>,
    next_slide: Option<usize>,
    step_t: f64,
    width: u32,
    height: u32,
) -> FrameImage {
    let w = width.clamp(1, deckcraft_render::MAX_SIDE);
    let h = height.clamp(1, deckcraft_render::MAX_SIDE);
    let (scale, ox, oy) = fit_transform(pres, w, h);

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

    let bkey = BackdropKey { slide: show.slide, width: w, height: h };
    let has_2d = has_any_2d_animation(pres, show.slide);
    let moving_2d = has_2d && has_moving_2d_animation(pres, show, timeline, t_anim);
    let ckey = CompositeKey {
        backdrop: bkey,
        step: if has_2d { show.step } else { 0 },
        playing: if has_2d { show.playing } else { false },
        anim_t_bits: moving_2d.then(|| t_anim.to_bits()),
        trigger_sig: if has_2d {
            plays.iter().map(|p| (p.trigger.0, p.step, p.t.to_bits())).collect()
        } else {
            Vec::new()
        },
    };
    let reuse_video = cache.is_none();

    // Collect active video shapes and their current decoded frames once so both cache lookup and
    // blitting see the exact same frame pointers.
    let mut active_videos = Vec::new();
    if let Some(slide) = pres.slides.get(show.slide)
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
            if let Some((frame, crop)) = media.video_frame_at(id, step_t, reuse_video) {
                active_videos.push((id.0, xf, opacity, frame, crop));
            }
        }
    }
    let video_frames: Vec<(u32, Arc<deckcraft_media::Frame>)> = active_videos
        .iter()
        .map(|(id, _, _, frame, _)| (*id, Arc::clone(frame)))
        .collect();

    let image = match cache {
        Some(cache) => {
            if !video_frames.is_empty()
                && cache.video_output.as_ref().is_some_and(|v| {
                    v.key == ckey
                        && v.frames.len() == video_frames.len()
                        && v.frames
                            .iter()
                            .zip(&video_frames)
                            .all(|((a_id, a_f), (b_id, b_f))| a_id == b_id && Arc::ptr_eq(a_f, b_f))
                })
            {
                let out = cache.video_output.as_ref().unwrap().image.clone();
                if let Some(next) = next_slide {
                    cache.ensure_prefetch(pres, BackdropKey { slide: next, width: w, height: h });
                }
                return FrameImage { width: out.width, height: out.height, image: out };
            }

            let hit = cache.composite.as_ref().is_some_and(|c| c.key == ckey);
            let mut out = if hit {
                cache.composite.as_ref().unwrap().image.clone()
            } else {
                let backdrop = cache.backdrop_for(pres, bkey).clone();
                let content = render_content(pres, show.slide, w, h, scale, ox, oy, &state_fn);
                let combined = composite_over(&backdrop, &content);
                if !moving_2d {
                    cache.composite = Some(CachedComposite { key: ckey.clone(), image: combined.clone() });
                }
                combined
            };
            if !active_videos.is_empty() {
                blit_active_videos(&mut out, &active_videos, scale, ox, oy);
                if !moving_2d {
                    cache.video_output = Some(CachedVideoOutput {
                        key: ckey,
                        frames: video_frames,
                        image: out.clone(),
                    });
                }
            }
            if let Some(next) = next_slide {
                cache.ensure_prefetch(pres, BackdropKey { slide: next, width: w, height: h });
            }
            out
        }
        None => {
            let backdrop = render_backdrop(pres, bkey);
            let content = render_content(pres, show.slide, w, h, scale, ox, oy, &state_fn);
            let mut out = composite_over(&backdrop, &content);
            blit_active_videos(&mut out, &active_videos, scale, ox, oy);
            out
        }
    };

    FrameImage { width: image.width, height: image.height, image }
}

fn blit_active_videos(
    out: &mut Image,
    active_videos: &[(u32, deckcraft_model::Xfrm, f64, Arc<deckcraft_media::Frame>, [f64; 4])],
    scale: f64,
    ox: f64,
    oy: f64,
) {
    for &(_, xf, opacity, ref frame, crop) in active_videos {
        let dst_x = (ox + xf.x * scale).round() as i32;
        let dst_y = (oy + xf.y * scale).round() as i32;
        let dst_w = (xf.w * scale).round().max(1.0) as i32;
        let dst_h = (xf.h * scale).round().max(1.0) as i32;
        blit_video_frame(out, frame, crop, (dst_x, dst_y, dst_w, dst_h), opacity);
    }
}

fn fit_transform(pres: &Presentation, w: u32, h: u32) -> (f64, f64, f64) {
    let sw = pres.slide_size.width.max(1.0);
    let sh = pres.slide_size.height.max(1.0);
    let scale = (w as f64 / sw).min(h as f64 / sh);
    let ox = ((w as f64 - sw * scale) * 0.5).floor();
    let oy = ((h as f64 - sh * scale) * 0.5).floor();
    (scale, ox, oy)
}

fn render_threads() -> u16 {
    std::thread::available_parallelism()
        .map(|n| n.get().min(8) as u16)
        .unwrap_or(0)
}

fn render_backdrop(pres: &Presentation, key: BackdropKey) -> Image {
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
fn render_content(
    pres: &Presentation,
    slide: usize,
    w: u32,
    h: u32,
    scale: f64,
    ox: f64,
    oy: f64,
    state_fn: &dyn Fn(ShapeId) -> ShapeState,
) -> Image {
    let opts = RenderOpts {
        scale,
        offset: (ox, oy),
        size: Some((w, h)),
        clear: None,
        state: Some(state_fn),
        threads: render_threads(),
        ..Default::default()
    };
    deckcraft_render::render_slide_part(pres, slide, SlidePart::Content, &opts)
}

fn has_any_2d_animation(pres: &Presentation, slide_idx: usize) -> bool {
    pres.slides
        .get(slide_idx)
        .is_some_and(|s| s.animations.iter().any(|a| a.class != AnimClass::Media))
}

fn has_moving_2d_animation(
    pres: &Presentation,
    show: &ShowState,
    timeline: &Timeline,
    t_anim: f64,
) -> bool {
    if show.trigger_playing() {
        return true;
    }
    if !show.playing {
        return false;
    }
    let Some(slide) = pres.slides.get(show.slide) else {
        return false;
    };
    timeline.effects().into_iter().any(|e| {
        e.sequence == deckcraft_anim::Sequence::Main
            && e.step == show.step
            && e.class != AnimClass::Media
            && slide.animations.get(e.anim).is_some()
            && (e.until_next_click || t_anim < e.start + e.span + 1e-6)
    })
}

/// Premultiplied RGBA8 SrcOver: `content` (transparent where empty) over opaque `backdrop`.
fn composite_over(backdrop: &Image, content: &Image) -> Image {
    let mut out = backdrop.clone();
    for (dst, src) in out.pixels.chunks_exact_mut(4).zip(content.pixels.chunks_exact(4)) {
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
    out
}

#[inline]
fn div_255(x: u16) -> u8 {
    ((x + 128 + ((x + 128) >> 8)) >> 8) as u8
}

/// Fast 8-bit fixed-point bilinear blit of an opaque straight-RGBA video frame into `dst`.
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

    let src_w = src.width as usize;
    let src_h = src.height as usize;
    let dst_w = dst.width as usize;
    let max_x = (src_w - 1) as f64;
    let max_y = (src_h - 1) as f64;

    // Precompute horizontal source offsets & 8-bit interpolation weights once per frame.
    let cols = (x_end - x_start) as usize;
    let mut x_map: Vec<(usize, usize, u32)> = Vec::with_capacity(cols);
    for dx in x_start..x_end {
        let fx = (dx - rx) as f64 / rw as f64;
        let sx = ((u0 + fx * (u1 - u0)) * max_x).clamp(0.0, max_x);
        let x0 = sx.floor() as usize;
        let x1 = (x0 + 1).min(src_w - 1);
        let wx = ((sx - x0 as f64) * 256.0).round() as u32;
        x_map.push((x0 * 4, x1 * 4, wx));
    }

    let alpha_u = (opacity.clamp(0.0, 1.0) * 255.0).round() as u16;
    let opaque = alpha_u >= 255;
    let inv_alpha = 255 - alpha_u;
    let src_rgba = &src.rgba;

    for dy in y_start..y_end {
        let fy = (dy - ry) as f64 / rh as f64;
        let sy = ((v0 + fy * (v1 - v0)) * max_y).clamp(0.0, max_y);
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

            for c in 0..3 {
                let top = src_rgba[o00 + c] as u32 * iwx + src_rgba[o10 + c] as u32 * wx;
                let bot = src_rgba[o01 + c] as u32 * iwx + src_rgba[o11 + c] as u32 * wx;
                let val = ((top * iwy + bot * wy + 32_768) >> 16) as u8;
                dst.pixels[di + c] = if opaque {
                    val
                } else {
                    div_255(val as u16 * alpha_u + dst.pixels[di + c] as u16 * inv_alpha)
                };
            }
            dst.pixels[di + 3] = 255;
        }
    }
}
