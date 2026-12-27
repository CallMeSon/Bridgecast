//! A slide like a busy event slide: twenty shapes entering one after another. Kept pictures must
//! look like drawn ones, and a picture of a moving step must draw only what changes.

use std::sync::Arc;

use deckcraft_model::style::{Effects, PictureFill, Shadow};
use deckcraft_model::{
    AnimClass, AnimStart, Animation, ColorRef, Fill, Presentation, Rgba, Shape, ShapeId, ShapeKind,
    TextBody, Xfrm,
};
use deckcraft_render::Image;
use ppt_player::Player;

const W: u32 = 640;
const H: u32 = 360;

fn picture_png() -> Vec<u8> {
    let pixels = (0..300 * 200)
        .flat_map(|i| [(i % 300 / 2) as u8, (i / 300) as u8, 90, 255])
        .collect();
    Image { width: 300, height: 200, pixels }.to_png()
}

fn entrance(shape: u32, effect: &str, option: &str, duration_ms: u32) -> Animation {
    Animation {
        shape: ShapeId(shape),
        class: AnimClass::Entrance,
        effect: effect.into(),
        option: option.into(),
        start: AnimStart::AfterPrevious,
        duration_ms,
        ..Default::default()
    }
}

/// Shape 10 stays; 11 (a picture with a shadow) to 27 fade in, 28 flies in, 29 wipes in. They
/// overlap, so the drawing order shows.
fn deck() -> Vec<u8> {
    let mut pres = Presentation::default();
    let media = pres
        .add_media("photo.png", "image/png", picture_png())
        .expect("add picture");
    let mut shapes: Vec<Shape> = (10..30)
        .map(|id| {
            let k = f64::from(id - 10);
            Shape {
                id: ShapeId(id),
                name: format!("Box {id}"),
                xfrm: Some(Xfrm::new(40.0 + (k % 5.0) * 170.0, 40.0 + (k / 5.0).floor() * 110.0, 200.0, 130.0)),
                fill: Some(Fill::solid(ColorRef::rgb(Rgba::rgb((id * 8) as u8, 90, 160)))),
                text: (id % 2 == 0).then(|| TextBody::from_text(&format!("Item {id}"))),
                ..Default::default()
            }
        })
        .collect();
    shapes[1].kind = ShapeKind::Picture { fill: PictureFill { media, ..Default::default() } };
    shapes[1].fill = None;
    shapes[1].effects = Some(Effects {
        outer_shadow: Some(Shadow {
            color: ColorRef::rgb(Rgba::rgb(0, 0, 0)),
            blur: 6.0,
            dist: 6.0,
            dir: 45.0,
            inner: false,
            sx: 1.0,
            sy: 1.0,
            kx: 0.0,
            ky: 0.0,
            align: "tl".into(),
            rotate_with_shape: false,
        }),
        ..Default::default()
    });
    let mut animations: Vec<Animation> = (11..28).map(|id| entrance(id, "fade", "", 200)).collect();
    animations.push(entrance(28, "fly", "l", 200));
    animations.push(entrance(29, "wipe", "l", 500));
    let slide = Arc::make_mut(&mut pres.slides[0]);
    slide.shapes = shapes;
    slide.animations = animations;
    pres.fix_next_id();
    deckcraft_pptx::export(&pres).expect("export")
}

#[test]
fn kept_pictures_look_like_drawn_ones() {
    let mut player = Player::from_bytes(&deck()).expect("open");
    let mut failures = Vec::new();
    for t in [0.0, 0.1, 0.33, 1.7, 3.47, 3.85, 6.0] {
        let kept = player.render_frame(t, W, H).to_straight_rgba();
        let drawn = player.render_frame_uncached(t, W, H).to_straight_rgba();
        // Pixels by their largest channel difference, and the box around those over 1.
        let mut by = [0usize; 256];
        let mut over = [W as usize, H as usize, 0, 0];
        for (i, (a, b)) in kept.chunks(4).zip(drawn.chunks(4)).enumerate() {
            let d = a.iter().zip(b).map(|(a, b)| a.abs_diff(*b)).max().unwrap_or(0);
            by[usize::from(d)] += 1;
            if d > 1 {
                let (x, y) = (i % W as usize, i / W as usize);
                over = [over[0].min(x), over[1].min(y), over[2].max(x), over[3].max(y)];
            }
        }
        println!("t={t}: off by 1: {}, by 2: {}, by more: {}", by[1], by[2], by[3..].iter().sum::<usize>());
        // Where two kept pictures overlap, their two roundings can add up to 2.
        if by[2] > 100 || by[3..].iter().any(|&n| n > 0) {
            failures.push(format!("t={t} in {over:?}"));
        }
    }
    assert!(failures.is_empty(), "{failures:?}");
}

#[test]
fn a_moving_step_draws_only_what_changes() {
    let mut player = Player::from_bytes(&deck()).expect("open");
    let play = |player: &mut Player, from: u32, to: u32| {
        let before = player.shapes_drawn();
        for frame in from..to {
            player.render_frame(f64::from(frame) / 60.0, W, H);
        }
        player.shapes_drawn() - before
    };
    // The fades and the flight end at 3.6 s: the still shape and each shape once.
    assert_eq!(play(&mut player, 0, 216), 19);
    // The wipe changes inside its shape, so that one shape is drawn for every picture.
    assert_eq!(play(&mut player, 219, 243), 24);
    assert_eq!(play(&mut player, 260, 261), 1, "the wiped shape at rest");
    assert_eq!(play(&mut player, 261, 300), 0, "a still slide");
}
