//! Mixes two finished pictures with DeckCraft's transition layers.
//!
//! The effects are DeckCraft's (`transition_frame`). Only the drawing is done here: DeckCraft's
//! `composite_transition` runs on one core with `f64` bilinear sampling, far over the 16.7 ms
//! budget at 1920x1080. This draws the same layers on all cores, with a copy or integer blend for
//! unscaled rectangles.

use deckcraft_anim::{Layer, Source, layer_mesh, transition_frame};
use deckcraft_render::Image;

/// The slide's rectangle inside a frame, in pixels. Transitions stay inside it.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Area {
    pub x: usize,
    pub y: usize,
    pub w: usize,
    pub h: usize,
}

#[derive(Clone, Copy)]
enum Tex<'a> {
    Frame(&'a Image),
    Solid([u8; 3]),
}

/// One horizontal slice of the output's slide area.
struct Band<'a> {
    /// Full-width frame rows.
    rows: &'a mut [u8],
    /// First slide-area row of this band.
    top: usize,
    height: usize,
    stride: usize,
    area: Area,
}

/// The picture at `progress` (0..1) of the transition `kind` from `old` to `new`. Both pictures
/// have the same size.
pub(crate) fn compose(old: &Image, new: &Image, area: Area, kind: &str, option: &str, progress: f64) -> Image {
    let mut out = new.clone();
    let stride = new.width as usize * 4;
    if area.w == 0 || area.h == 0 || old.pixels.len() != new.pixels.len() {
        return out;
    }
    // DeckCraft's Zoom In has a black backdrop around the two pictures, as measured on
    // PowerPoint. Only "through black" may show black here, so the new slide stands behind.
    let backdrop = if kind == "zoom" && option != "out" && option != "rotate" { Some(new) } else { None };
    let layers = transition_frame(kind, option, progress, area.w as f64 / area.h as f64);
    let threads = usize::from(crate::render::render_threads().max(1));
    let band_rows = area.h.div_ceil(threads);
    let body = &mut out.pixels[area.y * stride..(area.y + area.h) * stride];
    std::thread::scope(|scope| {
        for (i, rows) in body.chunks_mut(band_rows * stride).enumerate() {
            let layers = &layers;
            scope.spawn(move || {
                let height = rows.len() / stride;
                let mut band = Band { rows, top: i * band_rows, height, stride, area };
                band.clear();
                for layer in layers {
                    // Without the slides split into background and content, a part shows its
                    // whole slide, as in DeckCraft.
                    let tex = match layer.source.whole() {
                        Some(Source::Old) => Tex::Frame(old),
                        Some(Source::New) => Tex::Frame(new),
                        Some(Source::Black) => backdrop.map_or(Tex::Solid([0; 3]), Tex::Frame),
                        Some(Source::White) => Tex::Solid([255; 3]),
                        _ => continue,
                    };
                    band.draw(layer, tex);
                }
            });
        }
    });
    out
}

/// `[x0, y0, x1, y1]` of corners (tl, tr, br, bl) that form an upright rectangle.
fn rect_of(c: &[[f64; 2]; 4]) -> Option<[f64; 4]> {
    let same = |a: f64, b: f64| (a - b).abs() < 1e-9;
    (same(c[0][1], c[1][1]) && same(c[1][0], c[2][0]) && same(c[2][1], c[3][1]) && same(c[3][0], c[0][0]))
        .then(|| [c[0][0], c[0][1], c[2][0], c[2][1]])
}

fn blend(dst: &mut [u8], src: [u8; 3], a: u32) {
    for k in 0..3 {
        dst[k] = ((src[k] as u32 * a + dst[k] as u32 * (255 - a) + 127) / 255) as u8;
    }
}

impl Band<'_> {
    fn clear(&mut self) {
        let Area { x, w, .. } = self.area;
        for row in self.rows.chunks_mut(self.stride) {
            for px in row[x * 4..(x + w) * 4].chunks_exact_mut(4) {
                px.copy_from_slice(&[0, 0, 0, 255]);
            }
        }
    }

    fn draw(&mut self, l: &Layer, tex: Tex) {
        if l.alpha <= 0.0 {
            return;
        }
        let f = l.fade;
        // Corner opacities that ramp along one axis only are the same inside a rectangle whether
        // interpolated per triangle or per row and column.
        let ramp = (f[0] == f[3] && f[1] == f[2]) || (f[0] == f[1] && f[3] == f[2]);
        match (rect_of(&l.quad), rect_of(&l.uv)) {
            (Some(dst), Some(uv)) if ramp => self.draw_rect(dst, uv, l, tex),
            _ => self.draw_mesh(l, tex),
        }
    }

    fn draw_rect(&mut self, dst: [f64; 4], uv: [f64; 4], l: &Layer, tex: Tex) {
        let Area { x: ax, y: ay, w, h } = self.area;
        let (wf, hf) = (w as f64, h as f64);
        let (dx0, dx1) = (dst[0] * wf, dst[2] * wf);
        let (dy0, dy1) = (dst[1] * hf, dst[3] * hf);
        if (dx1 - dx0).abs() < 1e-9 || (dy1 - dy0).abs() < 1e-9 {
            return;
        }
        // Pixels whose centre lies inside the destination.
        let span = |a: f64, b: f64, len: usize| {
            let lo = (a.min(b) - 0.5).ceil().max(0.0) as usize;
            let hi = (a.max(b) - 0.5).ceil().max(0.0) as usize;
            (lo.min(len), hi.min(len))
        };
        let (x0, x1) = span(dx0, dx1, w);
        let (y0, y1) = span(dy0, dy1, h);
        let (y0, y1) = (y0.max(self.top), y1.min(self.top + self.height));
        if x0 >= x1 || y0 >= y1 {
            return;
        }
        // Unscaled: a source pixel per destination pixel, the offset rounded to whole pixels.
        let unscaled = |uv_len: f64, len: f64, size: f64| (uv_len * size - len).abs() < 1e-3;
        let offset = (unscaled(uv[2] - uv[0], dx1 - dx0, wf) && unscaled(uv[3] - uv[1], dy1 - dy0, hf))
            .then(|| ((uv[0] * wf - dx0).round() as isize, (uv[1] * hf - dy0).round() as isize));
        let uniform = l.fade == [l.fade[0]; 4];
        for y in y0..y1 {
            let fy = ((y as f64 + 0.5 - dy0) / (dy1 - dy0)).clamp(0.0, 1.0);
            let left = l.fade[0] + (l.fade[3] - l.fade[0]) * fy;
            let right = l.fade[1] + (l.fade[2] - l.fade[1]) * fy;
            let alpha_at = |x: usize| {
                let fx = ((x as f64 + 0.5 - dx0) / (dx1 - dx0)).clamp(0.0, 1.0);
                ((left + (right - left) * fx) * l.alpha * 255.0).round() as u32
            };
            let flat = uniform.then(|| (l.fade[0] * l.alpha * 255.0).round() as u32);
            let row = &mut self.rows[(y - self.top) * self.stride..][ax * 4..(ax + w) * 4];
            let out = &mut row[x0 * 4..x1 * 4];
            match (tex, offset) {
                (Tex::Frame(img), Some((ox, oy))) => {
                    let sy = (y as isize + oy).clamp(0, h as isize - 1) as usize;
                    let sx = (x0 as isize + ox).clamp(0, (w - (x1 - x0)) as isize) as usize;
                    let start = (sy + ay) * self.stride + (ax + sx) * 4;
                    let src = &img.pixels[start..start + out.len()];
                    match flat {
                        Some(255) => out.copy_from_slice(src),
                        Some(a) => {
                            for (d, s) in out.iter_mut().zip(src) {
                                *d = ((*s as u32 * a + *d as u32 * (255 - a) + 127) / 255) as u8;
                            }
                        }
                        None => {
                            for (i, (d, s)) in out.chunks_exact_mut(4).zip(src.chunks_exact(4)).enumerate() {
                                blend(d, [s[0], s[1], s[2]], alpha_at(x0 + i));
                            }
                        }
                    }
                }
                _ => {
                    let v = uv[1] + (uv[3] - uv[1]) * fy;
                    for (i, d) in out.chunks_exact_mut(4).enumerate() {
                        let x = x0 + i;
                        let fx = (x as f64 + 0.5 - dx0) / (dx1 - dx0);
                        let c = sample(tex, self.area, self.stride, uv[0] + (uv[2] - uv[0]) * fx, v);
                        blend(d, c, flat.unwrap_or_else(|| alpha_at(x)));
                    }
                }
            }
        }
    }

    /// Any other shape: DeckCraft's triangle mesh, pixel centres inside each triangle.
    fn draw_mesh(&mut self, l: &Layer, tex: Tex) {
        let Area { x: ax, w, h, .. } = self.area;
        let (verts, tris) = layer_mesh(l);
        for t in tris {
            let Some([a, b, c]) = t.iter().map(|&i| verts.get(i as usize)).collect::<Option<Vec<_>>>().and_then(|v| <[_; 3]>::try_from(v).ok())
            else {
                continue;
            };
            let p = [a, b, c].map(|v| [v.pos[0] * w as f64, v.pos[1] * h as f64]);
            let uv = [a.uv, b.uv, c.uv];
            let al = [a.a, b.a, c.a].map(|x| if x.is_finite() { x.clamp(0.0, 1.0) } else { 0.0 });
            let area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
            if !area.is_finite() || area.abs() < 1e-12 || al.iter().all(|a| *a <= 0.0) {
                continue;
            }
            let lo = |k: usize| p.iter().map(|q| q[k]).fold(f64::INFINITY, f64::min).floor().max(0.0) as usize;
            let hi = |k: usize, len: usize| (p.iter().map(|q| q[k]).fold(f64::NEG_INFINITY, f64::max).ceil().max(0.0) as usize).min(len);
            let edge = |a: [f64; 2], b: [f64; 2], x: f64, y: f64| (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
            for y in lo(1).max(self.top)..hi(1, h).min(self.top + self.height) {
                // A hair off the centre, so a point on a shared edge falls in one triangle only.
                let fy = y as f64 + 0.5 + 2.31e-6;
                for x in lo(0)..hi(0, w) {
                    let fx = x as f64 + 0.5 + 1.17e-6;
                    let w0 = edge(p[1], p[2], fx, fy) / area;
                    let w1 = edge(p[2], p[0], fx, fy) / area;
                    let w2 = edge(p[0], p[1], fx, fy) / area;
                    if w0 < 0.0 || w1 < 0.0 || w2 < 0.0 {
                        continue;
                    }
                    let alpha = ((w0 * al[0] + w1 * al[1] + w2 * al[2]) * 255.0).round() as u32;
                    if alpha == 0 {
                        continue;
                    }
                    let u = w0 * uv[0][0] + w1 * uv[1][0] + w2 * uv[2][0];
                    let v = w0 * uv[0][1] + w1 * uv[1][1] + w2 * uv[2][1];
                    let color = sample(tex, self.area, self.stride, u, v);
                    let i = (y - self.top) * self.stride + (ax + x) * 4;
                    blend(&mut self.rows[i..i + 4], color, alpha.min(255));
                }
            }
        }
    }
}

/// Bilinear colour at texture coordinate (u, v) of the slide area, clamped to its edge.
fn sample(tex: Tex, area: Area, stride: usize, u: f64, v: f64) -> [u8; 3] {
    let img = match tex {
        Tex::Solid(c) => return c,
        Tex::Frame(img) => img,
    };
    let x = ((u * area.w as f64 - 0.5) as f32).clamp(0.0, (area.w - 1) as f32);
    let y = ((v * area.h as f64 - 0.5) as f32).clamp(0.0, (area.h - 1) as f32);
    let (x0, y0) = (x as usize, y as usize);
    let (x1, y1) = ((x0 + 1).min(area.w - 1), (y0 + 1).min(area.h - 1));
    // Weights in 1/256.
    let (fx, fy) = (((x - x0 as f32) * 256.0) as u32, ((y - y0 as f32) * 256.0) as u32);
    let at = |x: usize, y: usize| (area.y + y) * stride + (area.x + x) * 4;
    let (a, b, c, d) = (at(x0, y0), at(x1, y0), at(x0, y1), at(x1, y1));
    std::array::from_fn(|k| {
        let px = |i: usize| img.pixels[i + k] as u32;
        let top = px(a) * (256 - fx) + px(b) * fx;
        let bottom = px(c) * (256 - fx) + px(d) * fx;
        ((top * (256 - fy) + bottom * fy + 32768) >> 16) as u8
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use deckcraft_anim::transition_layers;

    const W: usize = 160;
    const H: usize = 90;
    const FULL: Area = Area { x: 0, y: 0, w: W, h: H };
    const EIGHT: [(&str, &str); 8] = [
        ("cut", ""),
        ("fade", "smoothly"),
        ("push", "l"),
        ("wipe", "r"),
        ("cover", "l"),
        ("uncover", "l"),
        ("split", "horzOut"),
        ("zoom", "in"),
    ];

    /// A picture with detail in both directions, tinted so the two are told apart.
    fn picture(tint: [u8; 3]) -> Image {
        let mut pixels = Vec::with_capacity(W * H * 4);
        for y in 0..H {
            for x in 0..W {
                let k = 160 + ((x / 8 + y / 8) % 2) as u32 * 80;
                pixels.extend(tint.map(|c| (c as u32 * k / 240) as u8));
                pixels.push(255);
            }
        }
        Image { width: W as u32, height: H as u32, pixels }
    }

    fn solid(c: [u8; 3]) -> Image {
        Image { width: W as u32, height: H as u32, pixels: [c[0], c[1], c[2], 255].repeat(W * H) }
    }

    #[test]
    fn eight_transitions_start_at_old_end_at_new_without_black() {
        let (old, new) = (picture([240, 60, 60]), picture([60, 90, 240]));
        for (kind, option) in EIGHT {
            for t in [0.0, 0.25, 0.5, 0.75, 1.0] {
                let frame = compose(&old, &new, FULL, kind, option, t);
                if t == 0.0 {
                    assert_eq!(frame.pixels, old.pixels, "{kind} t=0 is the old slide");
                }
                if t == 1.0 {
                    assert_eq!(frame.pixels, new.pixels, "{kind} t=1 is the new slide");
                }
                let dark = frame.pixels.chunks_exact(4).filter(|p| p[0] < 30 && p[2] < 30).count();
                assert_eq!(dark, 0, "{kind} t={t} shows black");
            }
        }
    }

    #[test]
    fn eight_transitions_move_the_right_way() {
        const O: [u8; 3] = [220, 40, 40];
        const N: [u8; 3] = [30, 60, 200];
        let (old, new) = (solid(O), solid(N));
        // (kind, option, progress, x, y, expected colour), as PowerPoint shows it.
        let probes: &[(&str, &str, f64, f64, f64, [u8; 3])] = &[
            ("push", "l", 0.25, 0.97, 0.5, N),
            ("push", "l", 0.25, 0.1, 0.5, O),
            ("push", "r", 0.25, 0.03, 0.5, N),
            ("push", "u", 0.25, 0.5, 0.97, N),
            ("push", "d", 0.25, 0.5, 0.03, N),
            ("cover", "l", 0.5, 0.75, 0.5, N),
            ("cover", "l", 0.5, 0.25, 0.5, O),
            ("uncover", "l", 0.5, 0.25, 0.5, O),
            ("uncover", "l", 0.5, 0.75, 0.5, N),
            ("wipe", "r", 0.5, 0.05, 0.5, N),
            ("wipe", "r", 0.5, 0.97, 0.5, O),
            ("wipe", "u", 0.5, 0.5, 0.97, N),
            ("split", "horzOut", 0.5, 0.5, 0.5, N),
            ("split", "horzOut", 0.5, 0.5, 0.02, O),
            ("split", "horzIn", 0.5, 0.5, 0.02, N),
            ("zoom", "out", 0.8, 0.5, 0.5, N),
            ("cut", "", 0.25, 0.5, 0.5, N),
            ("cut", "throughBlack", 0.3, 0.5, 0.5, [0, 0, 0]),
            ("fade", "throughBlack", 0.5, 0.5, 0.5, [0, 0, 0]),
        ];
        for &(kind, option, t, x, y, want) in probes {
            let got = compose(&old, &new, FULL, kind, option, t).pixel((x * W as f64) as u32, (y * H as f64) as u32);
            let off: i32 = (0..3).map(|k| (got[k] as i32 - want[k] as i32).abs()).sum();
            assert!(off < 40, "{kind}/{option} t={t} ({x},{y}): want {want:?}, got {got:?}");
        }
        let mid = compose(&old, &new, FULL, "fade", "smoothly", 0.5).pixel(80, 45);
        assert!(mid[0] > 80 && mid[0] < 170 && mid[2] > 80 && mid[2] < 170, "fade half way: {mid:?}");
    }

    /// Every transition DeckCraft has draws like DeckCraft's own compositor.
    #[test]
    fn draws_like_deckcraft_for_every_transition() {
        let (old, new) = (picture([240, 60, 60]), picture([60, 90, 240]));
        let mut bad = Vec::new();
        for entry in deckcraft_model::anim::TRANSITIONS {
            let (kind, options) = (entry.0, entry.4);
            for option in options.iter().copied().chain([""]) {
                // Differs on purpose: see the backdrop in `compose`.
                if kind == "zoom" && option != "out" && option != "rotate" {
                    continue;
                }
                for t in [0.3, 0.7] {
                    let ours = compose(&old, &new, FULL, kind, option, t);
                    let theirs = deckcraft_render::composite_transition(Some(&old), &new, None, &transition_layers(kind, option, t));
                    let sum: u64 = ours.pixels.iter().zip(&theirs.pixels).map(|(a, b)| a.abs_diff(*b) as u64).sum();
                    let mean = sum as f64 / ours.pixels.len() as f64;
                    // Unscaled layers are rounded to whole pixels, which shifts edges of the checks.
                    if mean > 4.0 {
                        bad.push(format!("{kind}/{option} t={t}: {mean:.1}"));
                    }
                }
            }
        }
        assert!(bad.is_empty(), "{bad:?}");
    }

    #[test]
    fn stays_inside_the_slide_area() {
        let (old, new) = (solid([220, 40, 40]), solid([30, 60, 200]));
        let area = Area { x: 20, y: 0, w: 120, h: H };
        let frame = compose(&old, &new, area, "push", "l", 0.5);
        assert_eq!(frame.pixel(5, 45), new.pixel(5, 45), "the bars come from the new picture");
        assert_eq!(frame.pixel(30, 45), old.pixel(30, 45));
    }
}
