//! Where the time of one Morph picture goes at 1920x1080, on a slide as busy as a real one.
//! It prints; the limit is measured on the owner's PC with the owner's decks.

use std::sync::Arc;
use std::time::Instant;

use deckcraft_model::anim::Transition;
use deckcraft_model::style::PictureFill;
use deckcraft_model::{
    ColorRef, Fill, Presentation, Rgba, Shape, ShapeId, ShapeKind, Slide, SlideId, TextBody, Xfrm,
};
use deckcraft_render::{Image, RenderOpts};
use ppt_player::Player;

const W: u32 = 1920;
const H: u32 = 1080;

/// A full-slide picture and 40 boxes with text; on the second slide every box has moved and half
/// have grown.
fn deck() -> Presentation {
    let mut pres = Presentation::default();
    let pixels = (0..1920 * 1080).flat_map(|i| [(i % 251) as u8, (i / 1920 % 241) as u8, 120, 255]).collect();
    let media = pres
        .add_media("back.png", "image/png", Image { width: 1920, height: 1080, pixels }.to_png())
        .expect("add picture");
    let layout = pres.slides[0].layout;
    pres.slides.push(Arc::new(Slide { id: SlideId(201), layout, ..Default::default() }));
    for i in 0..2 {
        let mut photo = Shape {
            id: ShapeId(10),
            name: "Photo".into(),
            xfrm: Some(Xfrm::new(0.0, 0.0, 960.0, 540.0)),
            ..Default::default()
        };
        photo.kind = ShapeKind::Picture { fill: PictureFill { media, ..Default::default() } };
        let boxes = (0..40).map(|k| {
            let (col, row) = (f64::from(k % 8), f64::from(k / 8));
            let grown = 1.0 + 0.3 * f64::from(i * (k % 2));
            Shape {
                id: ShapeId(11 + k),
                name: format!("Box {k}"),
                xfrm: Some(Xfrm::new(20.0 + col * 115.0 + f64::from(i) * 30.0, 30.0 + row * 100.0, 100.0 * grown, 60.0 * grown)),
                fill: Some(Fill::solid(ColorRef::rgb(Rgba::rgb((k * 6) as u8, 80, 160)))),
                text: Some(TextBody::from_text(&format!("Item number {k} of the list"))),
                ..Default::default()
            }
        });
        Arc::make_mut(&mut pres.slides[i as usize]).shapes = std::iter::once(photo).chain(boxes).collect();
    }
    Arc::make_mut(&mut pres.slides[1]).transition = Some(Transition {
        kind: "morph".into(),
        duration_ms: 2000,
        advance_on_click: true,
        ..Default::default()
    });
    pres.fix_next_id();
    pres
}

/// Median and 95th percentile of 40 runs, in milliseconds.
fn timed(mut run: impl FnMut(f64)) -> (f64, f64) {
    let mut ms: Vec<f64> = (1..=40)
        .map(|i| {
            let start = Instant::now();
            run(f64::from(i) / 41.0);
            start.elapsed().as_secs_f64() * 1000.0
        })
        .collect();
    ms.sort_by(f64::total_cmp);
    (ms[20], ms[37])
}

#[test]
fn morph_picture_times() {
    let pres = deck();
    let (a, b) = (&pres.slides[0], &pres.slides[1]);
    let matching = timed(|_| assert_eq!(deckcraft_anim::morph_pairs(a, b).len(), 41));
    let framing = timed(|p| drop(std::hint::black_box(deckcraft_anim::morph_frame(&pres, a, b, p, &|_| false))));
    // The two backdrops cross-fading, without any shape.
    let opts = RenderOpts {
        scale: f64::from(W) / pres.slide_size.width,
        size: Some((W, H)),
        ..Default::default()
    };
    let backdrops = timed(|p| drop(std::hint::black_box(deckcraft_render::render_blend(&pres, (0, 1), p, &[], &[], &[], &opts))));
    let mut player = Player::from_bytes(&deckcraft_pptx::export(&pres).expect("export")).expect("open");
    player.render_frame(0.0, W, H);
    player.next();
    assert_eq!(player.transition_secs(), 2.0);
    player.render_frame(0.01, W, H);
    let whole = timed(|p| drop(std::hint::black_box(player.render_frame(p * 2.0, W, H))));
    println!("Morph picture at {W}x{H}, median / p95 ms:");
    for (what, (median, p95)) in [
        ("whole picture", whole),
        ("matching the shapes (morph_pairs)", matching),
        ("one frame of shapes, matching included (morph_frame)", framing),
        ("mixing the two backdrops", backdrops),
    ] {
        println!("  {what}: {median:.2} / {p95:.2}");
    }
}
