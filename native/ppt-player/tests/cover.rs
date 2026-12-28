//! A shape that splits open from its sides, in a deck opened like any other: its edges are there
//! while its middle is not, at full strength, and kept pictures match drawn ones.

use std::sync::Arc;
use std::time::Instant;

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
    let mut player = deck("split", "vertIn");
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
    let named: Vec<_> = player.unsupported().iter().filter(|u| u.kind == "entrance_as_fade").collect();
    assert_eq!(named.len(), 1, "{:?}", player.unsupported());
    assert_eq!((named[0].slide, named[0].detail.as_str()), (1, "Wheel on 'Box' is played as a simple fade"));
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
    let (cropped, covered) = (median("strips", "rd"), median("split", "vertIn"));
    println!("41 shapes at 1920x1080, median per picture: cropped {cropped:.1} ms, covered {covered:.1} ms");
}
