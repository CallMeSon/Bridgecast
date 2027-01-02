//! A shape that splits open from its sides, in a deck opened like any other: its edges are there
//! while its middle is not, at full strength, and kept pictures match drawn ones.

use std::sync::Arc;
use std::time::Instant;

use craft_opc::{LazyPackage, Limits, ZipOut, compression_for};
use deckcraft_model::{
    AnimClass, AnimStart, Animation, ColorRef, Fill, Presentation, Rgba, Shape, ShapeId, TextBody,
    Xfrm,
};
use ppt_player::Player;

fn deck(effect: &str, option: &str) -> Player {
    let mut pres = Presentation::default();
    let slide = Arc::make_mut(&mut pres.slides[0]);
    slide.shapes = vec![Shape {
        id: ShapeId(10),
        name: "Box".into(),
        xfrm: Some(Xfrm::new(240.0, 135.0, 480.0, 270.0)),
        fill: Some(Fill::solid(ColorRef::rgb(Rgba::rgb(255, 0, 0)))),
        ..Default::default()
    }];
    slide.animations = vec![Animation {
        shape: ShapeId(10),
        class: AnimClass::Entrance,
        effect: effect.into(),
        option: option.into(),
        start: AnimStart::AfterPrevious,
        duration_ms: 1000,
        ..Default::default()
    }];
    pres.fix_next_id();
    Player::from_bytes(&deckcraft_pptx::export(&pres).expect("export")).expect("open")
}

#[test]
fn a_split_in_uncovers_from_the_sides_at_full_strength() {
    // DeckCraft writes `horzIn` as 21, PowerPoint's Vertical In.
    let mut player = deck("split", "horzIn");
    let background = player.render_frame(0.0, 960, 540).pixel(480, 270);
    let red = [255, 0, 0, 255];

    let half = player.render_frame(0.5, 960, 540);
    assert_eq!((half.pixel(250, 270), half.pixel(710, 270), half.pixel(480, 270)), (red, red, background));
    assert_eq!(
        player.render_frame_uncached(0.5, 960, 540).to_straight_rgba(),
        half.to_straight_rgba()
    );
    assert_eq!(player.render_frame(1.0, 960, 540).pixel(480, 270), red);
}

#[test]
fn an_entrance_played_as_a_fade_is_named() {
    let player = deck("wheel", "1");
    let named: Vec<_> = player.unsupported().iter().filter(|u| u.kind == "not_as_powerpoint").collect();
    assert_eq!(named.len(), 1, "{:?}", player.unsupported());
    assert_eq!((named[0].slide, named[0].detail.as_str()), (1, "The entrance Wheel plays as a simple fade."));
}

/// A full-slide picture's worth of work: 41 boxes uncovering at once, against the same boxes
/// wiping in diagonally (Strips), which DeckCraft crops and so redraws for every picture, as these
/// covers were before. Prints both.
#[test]
fn time_per_picture_on_a_slide_of_41_shapes() {
    let median = |effect: &str, option: &str| {
        let mut pres = Presentation::default();
        let slide = Arc::make_mut(&mut pres.slides[0]);
        slide.shapes = (0..41)
            .map(|k| Shape {
                id: ShapeId(10 + k),
                name: format!("Box {k}"),
                xfrm: Some(Xfrm::new(20.0 + f64::from(k % 8) * 115.0, 20.0 + f64::from(k / 8) * 85.0, 100.0, 70.0)),
                fill: Some(Fill::solid(ColorRef::rgb(Rgba::rgb((k * 6) as u8, 80, 160)))),
                text: Some(TextBody::from_text(&format!("Item number {k} of the list"))),
                ..Default::default()
            })
            .collect();
        slide.animations = (0..41)
            .map(|k| Animation {
                shape: ShapeId(10 + k),
                class: AnimClass::Entrance,
                effect: effect.into(),
                option: option.into(),
                start: if k == 0 { AnimStart::AfterPrevious } else { AnimStart::WithPrevious },
                duration_ms: 2000,
                ..Default::default()
            })
            .collect();
        pres.fix_next_id();
        let mut player = Player::from_bytes(&deckcraft_pptx::export(&pres).expect("export")).expect("open");
        let mut runs: Vec<f64> = (1..40)
            .map(|i| {
                let from = Instant::now();
                let frame = player.render_frame(f64::from(i) * 0.05, 1920, 1080);
                let taken = from.elapsed().as_secs_f64() * 1000.0;
                drop(frame);
                taken
            })
            .collect();
        runs.sort_by(f64::total_cmp);
        runs[runs.len() / 2]
    };
    let (cropped, covered) = (median("strips", "rd"), median("split", "horzIn"));
    println!("41 shapes at 1920x1080, median per picture: cropped {cropped:.1} ms, covered {covered:.1} ms");
}

/// Shapes on a slide with their Split written as PowerPoint writes it, `presetSubtype` and the
/// `barn` filter together, put into the package by hand rather than by DeckCraft's writer.
/// Each effect is `(shape id, "entr" or "exit", subtype, filter)`; all of them start by themselves.
fn powerpoint_split(shapes: Vec<Shape>, effects: &[(u32, &str, Option<u32>, &str)]) -> Vec<u8> {
    let mut pres = Presentation::default();
    Arc::make_mut(&mut pres.slides[0]).shapes = shapes;
    pres.fix_next_id();
    let pptx = deckcraft_pptx::export(&pres).expect("export");

    let mut id = 4;
    let mut pars = String::new();
    for (k, (spid, class, subtype, filter)) in effects.iter().enumerate() {
        let (transition, visibility, at) = match *class {
            "entr" => ("in", "visible", 0),
            _ => ("out", "hidden", 999),
        };
        let subtype = subtype.map(|s| format!(r#" presetSubtype="{s}""#)).unwrap_or_default();
        let node = if k == 0 { "afterEffect" } else { "withEffect" };
        let target = format!(r#"<p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl>"#);
        let (effect, set, behaviour) = (id + 1, id + 2, id + 3);
        id += 3;
        pars += &format!(
            r#"<p:par><p:cTn id="{effect}" presetID="16" presetClass="{class}"{subtype} fill="hold" nodeType="{node}"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id="{set}" dur="1" fill="hold"><p:stCondLst><p:cond delay="{at}"/></p:stCondLst></p:cTn>{target}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="{visibility}"/></p:to></p:set><p:animEffect transition="{transition}" filter="{filter}"><p:cBhvr><p:cTn id="{behaviour}" dur="1000"/>{target}</p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par>"#
        );
    }
    let timing = format!(
        r#"<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst><p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst><p:childTnLst><p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>{pars}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing></p:sld>"#
    );

    let limits = Limits::new(1_000, 1 << 26, 1 << 28);
    let mut pkg = LazyPackage::open(&pptx, &limits).expect("open");
    let names: Vec<String> = pkg.names().into_iter().map(String::from).collect();
    let mut zip = ZipOut::new();
    for name in &names {
        let mut data = pkg.read(name).expect("read").expect("part");
        if name == "ppt/slides/slide1.xml" {
            let xml = String::from_utf8(data).expect("utf-8");
            assert!(!xml.contains("<p:timing"), "{xml}");
            for (spid, ..) in effects {
                assert!(xml.contains(&format!(r#"<p:cNvPr id="{spid}""#)), "{xml}");
            }
            data = xml.replace("</p:sld>", &timing).into_bytes();
        }
        zip.add(name, &data, compression_for(name)).expect("add");
    }
    zip.finish().expect("zip")
}

fn card(id: u32, x: f64, y: f64, w: f64, h: f64, rgb: Rgba, text: Option<&str>) -> Shape {
    Shape {
        id: ShapeId(id),
        name: format!("Card {id}"),
        xfrm: Some(Xfrm::new(x, y, w, h)),
        fill: Some(Fill::solid(ColorRef::rgb(rgb))),
        text: text.map(TextBody::from_text),
        ..Default::default()
    }
}

/// Half way, which of the left, right, top and bottom edges and the middle of the shape show.
/// The numbers 21 (Vertical In) and 37 (Vertical Out) are what PowerPoint wrote in decks we have;
/// 26 (Horizontal In) and 42 (Horizontal Out) we have not seen in a file of its own.
#[test]
fn a_split_written_by_powerpoint_opens_along_its_own_axis() {
    let cases: [(&str, Option<u32>, &str, [bool; 5]); 9] = [
        ("entr", Some(21), "barn(inVertical)", [true, true, false, false, false]),
        ("entr", Some(26), "barn(inHorizontal)", [false, false, true, true, false]),
        ("entr", Some(37), "barn(outVertical)", [false, false, true, true, true]),
        ("entr", Some(42), "barn(outHorizontal)", [true, true, false, false, true]),
        // Without a subtype the filter says it.
        ("entr", None, "barn(inVertical)", [true, true, false, false, false]),
        ("entr", None, "barn(outHorizontal)", [true, true, false, false, true]),
        // An exit leaves what its way has not reached.
        ("exit", Some(21), "barn(inVertical)", [false, false, true, true, true]),
        ("exit", Some(42), "barn(outHorizontal)", [false, false, true, true, false]),
        ("exit", None, "barn(inHorizontal)", [true, true, false, false, true]),
    ];
    let points = [(250, 270), (710, 270), (480, 145), (480, 395), (480, 270)];
    let red = [255, 0, 0, 255];
    let mut wrong = Vec::new();
    for (class, subtype, filter, shown) in cases {
        let shape = card(10, 240.0, 135.0, 480.0, 270.0, Rgba::rgb(255, 0, 0), None);
        let deck = powerpoint_split(vec![shape], &[(10, class, subtype, filter)]);
        let mut player = Player::from_bytes(&deck).expect("open");
        let half = player.render_frame(0.5, 960, 540);
        let seen = points.map(|(x, y)| half.pixel(x, y) == red);
        if seen != shown {
            wrong.push(format!("{class} {subtype:?} {filter}: {seen:?}, expected {shown:?}"));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// Three cards that split in from their sides, half way through. `PPT_SPLIT_PICTURE_OUT=<file.png>`
/// writes the picture.
#[test]
fn picture_of_cards_splitting_in() {
    let blue = Rgba::rgb(12, 41, 79);
    let cards = ["CARD A", "CARD B", "CARD C"]
        .iter()
        .zip(10..)
        .map(|(name, id)| {
            let text = format!("{name}\nOur own words on this card, long enough to cross the middle of it.");
            card(id, 30.0 + f64::from(id - 10) * 305.0, 100.0, 290.0, 340.0, blue, Some(&text))
        })
        .collect();
    let split = |id| (id, "entr", Some(21), "barn(inVertical)");
    let deck = powerpoint_split(cards, &[split(10), split(11), split(12)]);
    let frame = Player::from_bytes(&deck).expect("open").render_frame(0.5, 1920, 1080);
    if let Some(out) = std::env::var_os("PPT_SPLIT_PICTURE_OUT") {
        let size = resvg::tiny_skia::IntSize::from_wh(1920, 1080).expect("size");
        resvg::tiny_skia::Pixmap::from_vec(frame.to_straight_rgba(), size)
            .expect("an opaque picture")
            .save_png(out)
            .expect("write");
    }
}
