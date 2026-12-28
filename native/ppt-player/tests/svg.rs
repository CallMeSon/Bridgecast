//! A picture that is an SVG alone, as PowerPoint's icons can be: it is drawn when the deck is
//! opened, cropped and placed like any picture, and named in the report when it cannot be.

use std::sync::Arc;
use std::time::Instant;

use craft_opc::{LazyPackage, Limits, ZipOut, compression_for};
use deckcraft_model::style::PictureFill;
use deckcraft_model::{Presentation, Shape, ShapeId, ShapeKind, Slide, SlideId, Xfrm};
use ppt_player::Player;

/// Left half red, right half blue.
const ICON: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">
<rect width="8" height="16" fill="#f00"/><rect x="8" width="8" height="16" fill="#00f"/></svg>"##;

/// A deck with one picture on the left half of the slide per `(svg, crop)`, each an SVG alone.
fn deck(pictures: &[(String, [f64; 4])]) -> Vec<u8> {
    let mut pres = Presentation::default();
    let shapes: Vec<Shape> = pictures
        .iter()
        .enumerate()
        .map(|(i, (svg, crop))| {
            let media = pres
                .add_media(&format!("icon{i}.svg"), "image/svg+xml", svg.clone().into_bytes())
                .expect("add");
            Shape {
                id: ShapeId(10 + i as u32),
                name: format!("Icon {i}"),
                xfrm: Some(Xfrm::new(0.0, 0.0, 480.0, 540.0)),
                kind: ShapeKind::Picture {
                    fill: PictureFill { media, crop: *crop, ..Default::default() },
                },
                ..Default::default()
            }
        })
        .collect();
    Arc::make_mut(&mut pres.slides[0]).shapes = shapes;
    pres.fix_next_id();
    svg_only(&deckcraft_pptx::export(&pres).expect("export"))
}

/// Rewrites every picture's reference into the form with only an `svgBlip`.
fn svg_only(pptx: &[u8]) -> Vec<u8> {
    let limits = Limits::new(1_000, 1 << 26, 1 << 28);
    let mut pkg = LazyPackage::open(pptx, &limits).expect("open");
    let names: Vec<String> = pkg.names().into_iter().map(String::from).collect();
    let mut zip = ZipOut::new();
    let mut rewritten = 0;
    for name in &names {
        let mut data = pkg.read(name).expect("read").expect("part");
        if name.starts_with("ppt/slides/slide") && name.ends_with(".xml") {
            let xml = String::from_utf8(data).expect("utf-8");
            let mut parts = xml.split("<a:blip r:embed=\"");
            let mut out = parts.next().expect("start").to_string();
            for part in parts {
                let (id, rest) = part.split_once("\"/>").expect("a blip without children");
                out += &format!(
                    "<a:blip><a:extLst><a:ext uri=\"{{96DAC541-7B7A-43D3-8B79-37D633B846F1}}\">\
                     <asvg:svgBlip xmlns:asvg=\"http://schemas.microsoft.com/office/drawing/2016/SVG/main\" \
                     r:embed=\"{id}\"/></a:ext></a:extLst></a:blip>{rest}"
                );
                rewritten += 1;
            }
            data = out.into_bytes();
        }
        zip.add(name, &data, compression_for(name)).expect("add");
    }
    assert!(rewritten > 0, "the exporter no longer writes a plain blip");
    zip.finish().expect("zip")
}

#[test]
fn an_svg_alone_is_drawn_and_cropped_like_a_picture() {
    let mut whole = Player::from_bytes(&deck(&[(ICON.into(), [0.0; 4])])).expect("open");
    let frame = whole.render_frame(0.0, 960, 540);
    assert_eq!((frame.pixel(100, 270), frame.pixel(380, 270)), ([255, 0, 0, 255], [0, 0, 255, 255]));
    assert!(whole.unsupported().iter().all(|u| u.kind != "svg_picture"));

    let mut cropped = Player::from_bytes(&deck(&[(ICON.into(), [0.5, 0.0, 0.0, 0.0])])).expect("open");
    assert_eq!(cropped.render_frame(0.0, 960, 540).pixel(100, 270), [0, 0, 255, 255]);
}

#[test]
fn a_damaged_svg_is_named_and_the_others_are_drawn() {
    let pictures = [(ICON.to_string(), [0.0; 4]), ("<svg><path".to_string(), [0.0; 4])];
    let mut player = Player::from_bytes(&deck(&pictures)).expect("open");
    assert_eq!(player.render_frame(0.0, 960, 540).pixel(100, 270), [255, 0, 0, 255]);
    let named: Vec<_> = player.unsupported().iter().filter(|u| u.kind == "svg_picture").collect();
    assert_eq!(named.len(), 1, "{named:?}");
    assert_eq!(named[0].slide, 1);
    assert!(named[0].detail.starts_with("Icon 1 ("), "{named:?}");
}

/// The size of the owner's deck with icons: 50 slides, 22 MB of stored media, 15 SVGs of about
/// 3 KB in 16 places. Prints the time to open it with them and with those places left empty.
#[test]
fn opening_time_with_and_without_svg_pictures() {
    let build = |icons: bool| {
        let mut pres = Presentation::default();
        let layout = pres.slides[0].layout;
        pres.slides.extend((1..50).map(|i| Arc::new(Slide { id: SlideId(200 + i), layout, ..Default::default() })));
        let noise: Vec<u8> = (0..22u32 << 20).map(|i| (i.wrapping_mul(2_654_435_761) >> 24) as u8).collect();
        let filler = pres.add_media("filler.png", "image/png", noise).expect("add");
        let picture = |id: u32, media, side: f64| Shape {
            id: ShapeId(id),
            xfrm: Some(Xfrm::new(20.0, 20.0, side, side)),
            kind: ShapeKind::Picture { fill: PictureFill { media, ..Default::default() } },
            ..Default::default()
        };
        Arc::make_mut(&mut pres.slides[49]).shapes.push(picture(9, filler, 100.0));
        for place in 0..16u32 {
            if !icons {
                break;
            }
            let n = place % 15;
            let dots: String = (0..60)
                .map(|k| format!(r##"<circle cx="{}" cy="{}" r="1" fill="#{n:x}8{n:x}"/>"##, k % 8 * 2, k / 8 * 2))
                .collect();
            let svg = format!(r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">{dots}</svg>"##);
            let media = pres.add_media(&format!("icon{n}.svg"), "image/svg+xml", svg.into_bytes()).expect("add");
            Arc::make_mut(&mut pres.slides[place as usize]).shapes.push(picture(10 + place, media, 72.0));
        }
        pres.fix_next_id();
        let pptx = deckcraft_pptx::export(&pres).expect("export");
        if icons { svg_only(&pptx) } else { pptx }
    };
    let median = |bytes: &[u8]| {
        let mut runs: Vec<f64> = (0..7)
            .map(|_| {
                let from = Instant::now();
                let player = Player::from_bytes(bytes).expect("open");
                let taken = from.elapsed().as_secs_f64() * 1000.0;
                drop(player);
                taken
            })
            .collect();
        runs.sort_by(f64::total_cmp);
        runs[3]
    };
    let (without, with) = (median(&build(false)), median(&build(true)));
    println!("open 50 slides: {without:.1} ms without SVG pictures, {with:.1} ms with 15 in 16 places");
}
