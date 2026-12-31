//! Morph between two slides of our own: the ends are the two slides, the middle is where
//! `morph_frame` puts the shapes, and no picture is black.

use std::sync::Arc;

use deckcraft_model::anim::Transition;
use deckcraft_model::style::PictureFill;
use deckcraft_model::table::Table;
use deckcraft_model::{
    AnimClass, AnimStart, Animation, Background, ColorRef, Fill, Geom, Presentation, Rgba, Shape, ShapeId,
    ShapeKind, Slide, SlideId, TextBody, Xfrm,
};
use deckcraft_render::Image;
use ppt_player::{FrameImage, Player};

const W: u32 = 480;
const H: u32 = 270;
const SECONDS: f64 = 1.0;

fn solid(r: u8, g: u8, b: u8) -> Option<Fill> {
    Some(Fill::solid(ColorRef::rgb(Rgba::rgb(r, g, b))))
}

fn rect(id: u32, name: &str, (x, y, w, h): (f64, f64, f64, f64), fill: Option<Fill>) -> Shape {
    Shape {
        id: ShapeId(id),
        name: name.into(),
        xfrm: Some(Xfrm::new(x, y, w, h)),
        fill,
        ..Default::default()
    }
}

/// Boxes are in 960x540 slide points. `second` is the slide Morph moves to.
fn shapes(second: bool, media: deckcraft_model::MediaId) -> Vec<Shape> {
    let pick = |a: f64, b: f64| if second { b } else { a };
    let mover = rect(10, "Mover", (pick(40.0, 600.0), pick(40.0, 300.0), pick(100.0, 200.0), pick(80.0, 160.0)), solid(200, 30, 30));
    let tint = rect(11, "Tint", (400.0, 40.0, 120.0, 100.0), if second { solid(0, 0, 200) } else { solid(200, 0, 0) });
    let mut turn = rect(12, "Turn", (700.0, 60.0, 140.0, 60.0), solid(20, 150, 20));
    turn.xfrm.as_mut().expect("box").rot = pick(0.0, 90.0);
    let mut photo = rect(13, "Photo", (40.0, 200.0, 200.0, 140.0), None);
    let crop = [pick(0.0, 0.25), 0.0, pick(0.0, 0.25), 0.0];
    photo.kind = ShapeKind::Picture { fill: PictureFill { media, crop, ..Default::default() } };
    let mut outline = rect(14, "Outline", (480.0, 310.0, 100.0, 60.0), solid(150, 0, 150));
    outline.geom = Geom::preset(if second { "ellipse" } else { "rect" });
    let mut label = rect(15, "Label", (pick(40.0, 500.0), 380.0, 360.0, 60.0), None);
    label.text = Some(TextBody::from_text(if second { "Morph moves these words" } else { "These words move" }));
    let mut group = rect(16, "Group", (pick(450.0, 650.0), 200.0, 100.0, 60.0), None);
    group.kind = ShapeKind::Group {
        children: vec![rect(17, "Child", (0.0, 0.0, 100.0, 60.0), solid(0, 120, 120))],
        child: Xfrm::new(0.0, 0.0, 100.0, 60.0),
    };
    let mut line = rect(18, "Line", (40.0, pick(470.0, 500.0), 300.0, 10.0), None);
    line.kind = ShapeKind::Connector { start: None, end: None };
    line.geom = Geom::preset("line");
    let mut all = vec![mover, tint, turn, photo, outline, label, group, line];
    // Shapes without a partner have an outline of their own: Morph pairs like outlines.
    let odd = |mut shape: Shape, preset: &str| {
        shape.geom = Geom::preset(preset);
        shape
    };
    // The same name with other text and fill: a pair to DeckCraft, two shapes to PowerPoint.
    let mut caption = rect(23, "Caption", (250.0, 40.0, 100.0, 60.0), if second { solid(0, 0, 200) } else { solid(200, 0, 0) });
    caption.text = Some(TextBody::from_text(if second { "after" } else { "before" }));
    all.push(caption);
    if second {
        all.push(odd(rect(20, "Come", (800.0, 420.0, 100.0, 80.0), solid(0, 0, 0)), "diamond"));
        all.push(rect(21, "Later", (560.0, 40.0, 100.0, 80.0), solid(250, 150, 0)));
    } else {
        all.push(odd(rect(19, "Gone", (800.0, 300.0, 100.0, 80.0), solid(90, 90, 90)), "triangle"));
        all.push(rect(22, "Leaver", (560.0, 40.0, 100.0, 80.0), solid(250, 150, 0)));
    }
    all
}

fn animation(shape: u32, class: AnimClass) -> Animation {
    Animation {
        shape: ShapeId(shape),
        class,
        effect: "fade".into(),
        start: AnimStart::OnClick,
        duration_ms: 200,
        ..Default::default()
    }
}

/// Slide 1 ends with "Leaver" gone; slide 2 morphs in and "Later" waits for a click.
fn deck(option: &str) -> Vec<u8> {
    let mut pres = Presentation::default();
    let pixels = (0..200 * 140).flat_map(|i| [(i % 200) as u8, (i / 200) as u8, 90, 255]).collect();
    let media = pres
        .add_media("photo.png", "image/png", Image { width: 200, height: 140, pixels }.to_png())
        .expect("add picture");
    let layout = pres.slides[0].layout;
    pres.slides.push(Arc::new(Slide { id: SlideId(201), layout, ..Default::default() }));
    for (i, second) in [false, true].into_iter().enumerate() {
        let slide = Arc::make_mut(&mut pres.slides[i]);
        slide.shapes = shapes(second, media);
        slide.animations = vec![if second { animation(21, AnimClass::Entrance) } else { animation(22, AnimClass::Exit) }];
    }
    Arc::make_mut(&mut pres.slides[1]).transition = Some(Transition {
        kind: "morph".into(),
        option: option.into(),
        duration_ms: (SECONDS * 1000.0) as u32,
        advance_on_click: true,
        ..Default::default()
    });
    pres.fix_next_id();
    deckcraft_pptx::export(&pres).expect("export")
}

/// The deck above and what it does not settle, for one later PowerPoint run: moving pairs on
/// another backdrop, names with "!!", and Morphs of 4 and 0.5 seconds.
fn powerpoint_deck() -> Vec<u8> {
    let mut pres = deckcraft_pptx::import_report(&deck("")).expect("read").0;
    let layout = pres.slides[0].layout;
    for (i, (ms, second)) in [(4000, false), (4000, true), (500, false)].into_iter().enumerate() {
        let pick = |a: f64, b: f64| if second { b } else { a };
        let runner = rect(40, "Runner", (pick(40.0, 700.0), 60.0, 160.0, 100.0), solid(230, 180, 0));
        let mut bang = rect(41, "!!Bang", (pick(100.0, 600.0), 300.0, 120.0, 120.0), solid(0, 200, 200));
        bang.geom = Geom::preset(if second { "ellipse" } else { "rect" });
        let mut title = rect(42, "Title", (80.0, 460.0, 700.0, 60.0), None);
        title.text = Some(TextBody::from_text(if second { "Another title" } else { "A title" }));
        pres.slides.push(Arc::new(Slide {
            id: SlideId(210 + i as u32),
            layout,
            shapes: vec![runner, bang, title],
            background: Some(Background::Fill {
                fill: if second { solid(120, 200, 140) } else { solid(40, 40, 90) }.expect("fill"),
            }),
            transition: Some(Transition {
                kind: "morph".into(),
                duration_ms: ms,
                advance_on_click: true,
                ..Default::default()
            }),
            ..Default::default()
        }));
    }
    pres.fix_next_id();
    deckcraft_pptx::export(&pres).expect("export")
}

#[test]
fn the_powerpoint_deck_opens_and_can_be_written() {
    let bytes = powerpoint_deck();
    let player = Player::from_bytes(&bytes).expect("open");
    assert_eq!(player.slide_count(), 5);
    if let Some(path) = std::env::var_os("PPT_MORPH_DECK_OUT") {
        std::fs::write(path, bytes).expect("write deck");
    }
}

/// The pixel at a slide point.
fn at(frame: &FrameImage, x: f64, y: f64) -> [u8; 4] {
    frame.pixel((x / 2.0) as u32, (y / 2.0) as u32)
}

fn near(got: [u8; 4], want: [u8; 3]) -> bool {
    (0..3).all(|k| got[k].abs_diff(want[k]) <= 12)
}

/// Mean channel difference of two pictures.
fn distance(a: &FrameImage, b: &FrameImage) -> f64 {
    let (a, b) = (a.to_straight_rgba(), b.to_straight_rgba());
    a.iter().zip(&b).map(|(a, b)| f64::from(a.abs_diff(*b))).sum::<f64>() / a.len() as f64
}

/// The last picture of slide 1, then the player at the start of the Morph.
fn morphing(option: &str) -> (Player, FrameImage) {
    let mut player = Player::from_bytes(&deck(option)).expect("open");
    player.render_frame(0.0, W, H);
    player.next();
    let left = player.render_frame(1.0, W, H);
    assert!(near(at(&left, 610.0, 80.0), [255, 255, 255]), "the exit has played");
    player.next();
    assert_eq!(player.transition_secs(), SECONDS, "a Morph is running: {:?}", player.unsupported());
    (player, left)
}

#[test]
fn a_morph_goes_from_one_slide_to_the_other() {
    let (mut player, left) = morphing("");
    let first = player.render_frame(0.0, W, H);
    assert_eq!(first.to_straight_rgba(), left.to_straight_rgba());
    let frames: Vec<FrameImage> = [0.01, 0.25, 0.5, 0.75, 0.99].map(|p| player.render_frame(p * SECONDS, W, H)).into();
    let early = player.render_frame(0.15 * SECONDS, W, H);
    // The picture at the full time ends the Morph: nothing of it can be drawn after this one.
    let end = player.render_frame(SECONDS, W, H);
    for (i, frame) in frames.iter().enumerate() {
        assert!(near(at(frame, 5.0, 5.0), [255, 255, 255]), "background lost at picture {i}");
    }
    assert!(distance(&frames[0], &left) < 1.0, "jump at the start: {}", distance(&frames[0], &left));
    assert!(distance(&frames[4], &end) < 1.0, "jump at the end: {}", distance(&frames[4], &end));

    let mid = &frames[2];
    // Half way, the box is half way in place and size: (320, 170, 150, 120).
    assert!(near(at(mid, 395.0, 230.0), [200, 30, 30]), "mover {:?}", at(mid, 395.0, 230.0));
    assert!(near(at(mid, 325.0, 175.0), [200, 30, 30]), "mover corner {:?}", at(mid, 325.0, 175.0));
    assert!(near(at(mid, 90.0, 80.0), [255, 255, 255]), "mover still at the start");
    let tint = at(mid, 460.0, 90.0);
    assert!(tint[0] > 60 && tint[2] > 60 && tint[1] < 30, "tint {tint:?}");
    // Turned by 45 degrees: the flat box's far end has dropped.
    assert!(near(at(mid, 810.0, 130.0), [20, 150, 20]), "turn {:?}", at(mid, 810.0, 130.0));
    assert!(near(at(mid, 600.0, 230.0), [0, 120, 120]), "group {:?}", at(mid, 600.0, 230.0));
    // Shapes without a partner: the old one (grey, 90) leaves first, then the new one (black) comes.
    let grey = |frame: &FrameImage, y: f64| at(frame, 850.0, y)[0];
    let late = &frames[3];
    assert!((130..180).contains(&grey(&early, 340.0)), "old shape leaving: {}", grey(&early, 340.0));
    assert!(grey(&early, 460.0) > 243, "new shape too early: {}", grey(&early, 460.0));
    assert!(grey(mid, 340.0) > 243, "old shape still there: {}", grey(mid, 340.0));
    assert!((170..225).contains(&grey(mid, 460.0)), "new shape coming: {}", grey(mid, 460.0));
    assert!((25..80).contains(&grey(late, 460.0)), "new shape nearly in: {}", grey(late, 460.0));
    // Other text: the red one leaves before the blue one comes.
    let old = at(&early, 255.0, 46.0);
    assert!(old[0] > 200 && (70..135).contains(&old[1]) && (70..135).contains(&old[2]), "old caption {old:?}");
    let new = at(mid, 255.0, 46.0);
    assert!((170..225).contains(&new[0]) && new[2] > 225, "new caption alone: {new:?}");
    for frame in &frames[1..] {
        assert!(near(at(frame, 610.0, 80.0), [255, 255, 255]), "a shape waiting for its click shows");
    }
    assert!(near(at(&end, 700.0, 380.0), [200, 30, 30]), "mover at the end");
    assert!(player.unsupported().iter().all(|u| u.kind != "transition"));
}

#[test]
fn a_morph_reports_what_it_draws_differently() {
    let mut pres = deckcraft_pptx::import_report(&deck("")).expect("read").0;
    let report = |pres: &Presentation| {
        let player = Player::from_bytes(&deckcraft_pptx::export(pres).expect("export")).expect("open");
        player.unsupported().iter().filter(|u| u.kind == "morph").map(|u| (u.slide, u.detail.clone())).collect::<Vec<_>>()
    };
    assert_eq!(report(&pres), []);
    let mut table = rect(30, "Table", (40.0, 40.0, 200.0, 60.0), None);
    table.kind = ShapeKind::Table(Table::new(2, 2, 200.0, 30.0));
    Arc::make_mut(&mut pres.slides[1]).shapes.push(table);
    assert_eq!(report(&pres), [(2, "a table is drawn again at each size".to_string())]);
}

#[test]
fn words_and_characters_morph_too() {
    for option in ["words", "characters"] {
        let (mut player, _) = morphing(option);
        let mid = player.render_frame(0.5 * SECONDS, W, H);
        assert!(near(at(&mid, 395.0, 230.0), [200, 30, 30]), "{option}");
        assert!(player.unsupported().iter().all(|u| u.kind != "transition"), "{option}");
    }
}
