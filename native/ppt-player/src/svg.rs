//! SVG pictures without a PNG beside them: PowerPoint draws the SVG, DeckCraft skips it. Each one
//! is drawn once, into a PNG that takes its place in the opened deck only.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, mpsc};
use std::time::Duration;

use deckcraft_model::resolve::{self, Ctx};
use deckcraft_model::style::{PictureFill, PictureMode};
use deckcraft_model::{Background, Fill, MediaId, Presentation, Shape, ShapeKind};
use resvg::{tiny_skia, usvg};

use crate::inspect::UnsupportedItem;

/// Icons are a few kilobytes; a megabyte is already a drawing that may take long.
const MAX_BYTES: usize = 1 << 20;
const MAX_SIDE: f64 = 4096.0;
const MAX_TIME: Duration = Duration::from_secs(5);
/// shortcut: the output size is not known when a deck is opened; pass it in if one above 1080p
/// makes icons look soft.
const OUTPUT: (f64, f64) = (1920.0, 1080.0);

/// DeckCraft reads a picture only through its `r:embed`. Where a slide, layout or master names
/// an SVG alone, returns the package with that attribute added; `None` when nothing needs it.
pub(crate) fn add_raster_refs(bytes: &[u8]) -> Result<Option<Vec<u8>>, craft_opc::Error> {
    let limits = craft_opc::Limits::new(20_000, 512 << 20, 2 << 30);
    let Ok(mut pkg) = craft_opc::LazyPackage::open(bytes, &limits) else {
        return Ok(None); // the importer reports a package that cannot be read
    };
    let names: Vec<String> = pkg.names().into_iter().map(String::from).collect();
    if !names.iter().any(|n| n.to_ascii_lowercase().ends_with(".svg")) {
        return Ok(None);
    }
    let mut patched = BTreeMap::new();
    for name in names.iter().filter(|n| n.ends_with(".xml")) {
        let Some(data) = pkg.read(name)? else { continue };
        if let Some(xml) = std::str::from_utf8(&data).ok().and_then(point_blips_at_svg) {
            patched.insert(name.clone(), xml.into_bytes());
        }
    }
    if patched.is_empty() {
        return Ok(None);
    }
    let mut zip = craft_opc::ZipOut::new();
    for name in &names {
        let data = match patched.remove(name) {
            Some(data) => data,
            None => pkg.read(name)?.unwrap_or_default(),
        };
        zip.add(name, &data, craft_opc::compression_for(name))?;
    }
    zip.finish().map(Some)
}

/// Copies each `svgBlip`'s `r:embed` to the `a:blip` around it when that one has none.
fn point_blips_at_svg(xml: &str) -> Option<String> {
    let mut out = String::new();
    let mut copied = 0;
    for (at, _) in xml.match_indices(":svgBlip ") {
        let tag = &xml[at..at + xml[at..].find('>')?];
        let Some(embed) = tag.split_ascii_whitespace().find(|a| a.contains(":embed=")) else {
            continue;
        };
        let embed = embed.trim_end_matches('/');
        let prefix = embed.split(':').next()?;
        let Some(name_at) = xml[..at]
            .match_indices(":blip")
            .filter(|(i, m)| xml[i + m.len()..].starts_with([' ', '>']))
            .last()
            .map(|(i, m)| i + m.len())
        else {
            continue;
        };
        let own = &xml[name_at..name_at + xml[name_at..].find('>')?];
        // A prefix declared only on the svgBlip itself would leave the slide unreadable.
        if name_at < copied || own.contains(":embed=") || !xml[..name_at].contains(&format!("xmlns:{prefix}=")) {
            continue;
        }
        out.push_str(&xml[copied..name_at]);
        out.push(' ');
        out.push_str(embed);
        copied = name_at;
    }
    (copied > 0).then(|| out + &xml[copied..])
}

#[derive(Default)]
struct Use {
    /// Largest size in output pixels; zero until a shape says, and for tiled pictures.
    size: (f64, f64),
    tiled: bool,
    places: BTreeSet<(usize, String)>,
}

/// Draws every SVG picture of the deck into a PNG and lists those it could not draw.
pub(crate) fn draw(pres: &mut Presentation) -> Vec<UnsupportedItem> {
    let is_svg = |t: &str| t.eq_ignore_ascii_case("image/svg+xml");
    if !pres.media.iter().any(|m| is_svg(&m.content_type)) {
        return Vec::new();
    }
    let uses = uses(pres);
    let mut out = Vec::new();
    for media in pres.media.iter_mut().filter(|m| is_svg(&m.content_type)) {
        let used = uses.get(&media.id);
        let size = used.filter(|u| !u.tiled).map(|u| u.size).filter(|s| s.0 > 0.0 && s.1 > 0.0);
        let tiled = used.is_some_and(|u| u.tiled);
        let (png, problem, text_only) = match draw_one(&media.data, size, tiled) {
            Ok((png, problem)) => (png, problem, true),
            Err(problem) => (blank(), Some(problem), false),
        };
        if let Some(problem) = problem {
            let unused = BTreeSet::from([(0, media.name.clone())]);
            for (slide, shape) in used.map(|u| &u.places).filter(|p| !p.is_empty()).unwrap_or(&unused) {
                let op = if text_only {
                    "Text inside a vector picture is not shown."
                } else if *slide == 0 {
                    "Some vector pictures could not be drawn."
                } else {
                    "A vector picture on this slide could not be drawn."
                };
                out.push(UnsupportedItem {
                    slide: *slide,
                    kind: "svg_picture".into(),
                    detail: format!("{shape} ({}): {problem}", media.name),
                    operator: Some(op.into()),
                });
            }
        }
        media.data = Arc::new(png);
        media.content_type = "image/png".into();
    }
    out
}

fn uses(pres: &Presentation) -> BTreeMap<MediaId, Use> {
    let slide = pres.slide_size;
    let scale = (OUTPUT.0 / slide.width).min(OUTPUT.1 / slide.height);
    let mut uses = BTreeMap::new();
    for (index, s) in pres.slides.iter().enumerate() {
        let Some(ctx) = Ctx::for_slide(pres, s) else { continue };
        let number = index + 1;
        let background = s
            .background
            .as_ref()
            .or_else(|| ctx.layout.and_then(|l| l.background.as_ref()))
            .or(ctx.master.background.as_ref());
        if let Some(Background::Fill { fill: Fill::Picture(fill) }) = background {
            note(&mut uses, fill, (slide.width * scale, slide.height * scale), number, "background");
        }
        walk(&ctx, &s.shapes, (scale, scale), number, &mut uses);
        if s.show_master_shapes {
            if let Some(layout) = ctx.layout {
                walk(&ctx, &layout.shapes, (scale, scale), number, &mut uses);
            }
            if ctx.layout.is_none_or(|l| l.show_master_shapes) {
                walk(&ctx, &ctx.master.shapes, (scale, scale), number, &mut uses);
            }
        }
    }
    uses
}

fn walk(ctx: &Ctx, shapes: &[Shape], scale: (f64, f64), slide: usize, uses: &mut BTreeMap<MediaId, Use>) {
    for shape in shapes {
        let x = resolve::xfrm(ctx, shape);
        let size = (x.w.abs() * scale.0, x.h.abs() * scale.1);
        match (&shape.kind, &shape.fill) {
            (ShapeKind::Group { children, child }, _) => {
                let own = |group: f64, inner: f64| if inner > 0.0 { group / inner } else { 1.0 };
                let scale = (scale.0 * own(x.w, child.w), scale.1 * own(x.h, child.h));
                walk(ctx, children, scale, slide, uses);
            }
            (ShapeKind::Picture { fill }, _) | (_, Some(Fill::Picture(fill))) => {
                note(uses, fill, size, slide, &shape.name);
            }
            _ => {}
        }
    }
}

fn note(
    uses: &mut BTreeMap<MediaId, Use>,
    fill: &PictureFill,
    size: (f64, f64),
    slide: usize,
    name: &str,
) {
    let used = uses.entry(fill.media).or_default();
    // A crop shows only part of the picture in the shape, so the whole picture is larger.
    let [left, top, right, bottom] = fill.crop;
    let kept = |a: f64, b: f64| (1.0 - a - b).max(0.05);
    used.size.0 = used.size.0.max(size.0 / kept(left, right));
    used.size.1 = used.size.1.max(size.1 / kept(top, bottom));
    used.tiled |= matches!(fill.mode, PictureMode::Tile { .. });
    used.places.insert((slide, name.to_string()));
}

/// The PNG and, when part of the SVG is not drawn, what. `size` of `None` takes the SVG's own
/// size, made as wide as the output for a picture whose shape gives none.
fn draw_one(
    data: &[u8],
    size: Option<(f64, f64)>,
    own_size: bool,
) -> Result<(Vec<u8>, Option<String>), String> {
    if data.len() > MAX_BYTES {
        return Err(format!("the SVG is larger than {} KB and is not drawn", MAX_BYTES >> 10));
    }
    let owned = data.to_vec();
    let (send, receive) = mpsc::channel();
    // shortcut: a drawing that passes the time limit keeps running until it ends by itself.
    std::thread::spawn(move || {
        let _ = send.send(rasterize(&owned, size, own_size));
    });
    let png = receive.recv_timeout(MAX_TIME).map_err(|_| "the SVG takes too long to draw".to_string())??;
    let text = data.windows(5).any(|w| w == b"<text");
    Ok((png, text.then(|| "the text inside the SVG is not drawn".into())))
}

fn rasterize(data: &[u8], size: Option<(f64, f64)>, own_size: bool) -> Result<Vec<u8>, String> {
    let resolvers = usvg::Resolvers {
        // The default reads any file the SVG names.
        image_href: usvg::ImageHrefResolver {
            resolve_string: Box::new(|_, _, _| None),
            ..Default::default()
        },
    };
    let tree = usvg::Tree::from_data(data, &usvg::Options::default(), &resolvers)
        .map_err(|e| format!("the SVG cannot be read ({e})"))?;
    let own = (f64::from(tree.size().width()), f64::from(tree.size().height()));
    let (w, h) = size.unwrap_or_else(|| {
        let scale = if own_size { 1.0 } else { OUTPUT.0 / own.0.max(own.1) };
        (own.0 * scale, own.1 * scale)
    });
    let fit = (MAX_SIDE / w.max(h)).min(1.0);
    let side = |v: f64| (v * fit).round().max(1.0) as u32;
    let mut pixmap = tiny_skia::Pixmap::new(side(w), side(h)).ok_or("the SVG has no size")?;
    let transform = tiny_skia::Transform::from_scale(
        pixmap.width() as f32 / tree.size().width(),
        pixmap.height() as f32 / tree.size().height(),
    );
    resvg::render(&tree, transform, &mut pixmap.as_mut());
    pixmap.encode_png().map_err(|e| e.to_string())
}

/// What stands in for a picture that is not drawn: nothing to see.
fn blank() -> Vec<u8> {
    tiny_skia::Pixmap::new(1, 1).and_then(|p| p.encode_png().ok()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn svg(body: &str) -> Vec<u8> {
        format!(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">{body}</svg>"#).into_bytes()
    }

    /// The colour at (x, y) of the 10 x 10 drawing made 100 x 100.
    fn pixel(data: &[u8], x: u32, y: u32) -> [u8; 4] {
        let (png, _) = draw_one(data, Some((100.0, 100.0)), false).expect("drawn");
        let p = tiny_skia::Pixmap::decode_png(&png).expect("png");
        assert_eq!((p.width(), p.height()), (100, 100));
        let c = p.pixel(x, y).expect("inside").demultiply();
        [c.red(), c.green(), c.blue(), c.alpha()]
    }

    const RED: [u8; 4] = [255, 0, 0, 255];
    const CLEAR: [u8; 4] = [0, 0, 0, 0];

    #[test]
    fn paths_groups_circles_styles_and_gradients_are_drawn() {
        let path = svg(r##"<path d="M0 0H5V10H0Z" fill="#f00"/>"##);
        assert_eq!((pixel(&path, 25, 50), pixel(&path, 75, 50)), (RED, CLEAR));
        let group = svg(r##"<g transform="translate(5 0)" fill="#f00"><rect width="5" height="10"/></g>"##);
        assert_eq!((pixel(&group, 25, 50), pixel(&group, 75, 50)), (CLEAR, RED));
        let circle = svg(r##"<circle cx="5" cy="5" r="5" fill="#f00"/>"##);
        assert_eq!((pixel(&circle, 50, 50), pixel(&circle, 3, 3)), (RED, CLEAR));
        let style = svg(r##"<style>.a{fill:#f00}</style><rect class="a" width="10" height="10"/>"##);
        assert_eq!(pixel(&style, 50, 50), RED);
        let gradient = svg(concat!(
            r##"<linearGradient id="g"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#00f"/>"##,
            r##"</linearGradient><rect width="10" height="10" fill="url(#g)"/>"##,
        ));
        let (left, right) = (pixel(&gradient, 2, 50), pixel(&gradient, 97, 50));
        assert!(left[0] > 200 && left[2] < 60 && right[2] > 200 && right[0] < 60, "{left:?} {right:?}");
    }

    #[test]
    fn a_file_outside_the_svg_is_not_read() {
        let file = std::env::temp_dir().join(format!("ppt-player-outside-{}.svg", std::process::id()));
        std::fs::write(&file, svg(r##"<rect width="10" height="10" fill="#f00"/>"##)).expect("write");
        let href = file.to_string_lossy().replace('\\', "/");
        let data = svg(&format!(r#"<image width="10" height="10" href="{href}"/>"#));
        let seen = pixel(&data, 50, 50);
        std::fs::remove_file(&file).ok();
        assert_eq!(seen, CLEAR);
    }

    #[test]
    fn damaged_and_very_large_files_are_refused_and_text_is_named() {
        assert!(draw_one(b"<svg><path", None, false).is_err());
        assert!(draw_one(&vec![b' '; MAX_BYTES + 1], None, false).is_err());
        let with_text = svg(r#"<text x="1" y="5">a</text><rect width="1" height="1"/>"#);
        let (_, problem) = draw_one(&with_text, None, false).expect("drawn");
        assert!(problem.expect("named").contains("text"));
    }

    #[test]
    fn a_long_side_stays_within_the_limit() {
        let (png, _) = draw_one(&svg(""), Some((20_000.0, 1_000.0)), false).expect("drawn");
        let p = tiny_skia::Pixmap::decode_png(&png).expect("png");
        assert_eq!((p.width(), p.height()), (4096, 205));
    }

    #[test]
    fn only_a_blip_without_a_raster_gets_the_svg_reference() {
        let ext = r#"<a:extLst><a:ext><asvg:svgBlip r:embed="rId4"/></a:ext></a:extLst></a:blip>"#;
        let head = r#"<p:sld xmlns:r="x"><a:blipFill>"#;
        let alone = format!("{head}<a:blip>{ext}<a:blip cstate=\"print\">{ext}");
        let want = format!("{head}<a:blip r:embed=\"rId4\">{ext}<a:blip r:embed=\"rId4\" cstate=\"print\">{ext}");
        assert_eq!(point_blips_at_svg(&alone), Some(want));
        assert_eq!(point_blips_at_svg(&format!("{head}<a:blip r:embed=\"rId3\">{ext}")), None);
    }
}
