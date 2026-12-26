//! Slide changes, presses and long sound, on decks written by the tests.

use std::sync::Arc;
use std::time::{Duration, Instant};

use deckcraft_model::anim::Transition;
use deckcraft_model::{
    AnimClass, AnimStart, Animation, ColorRef, Fill, MediaClip, Presentation, Rgba, Shape, ShapeId,
    ShapeKind, Slide, SlideId, Xfrm,
};
use ppt_player::{FrameImage, Player, StepOutcome};

const W: u32 = 320;
const H: u32 = 180;
const COLOURS: [[u8; 3]; 3] = [[220, 40, 40], [40, 90, 220], [40, 200, 80]];

fn transition(kind: &str, option: &str) -> Transition {
    Transition {
        kind: kind.into(),
        option: option.into(),
        duration_ms: 1000,
        advance_on_click: true,
        ..Default::default()
    }
}

/// Three slides, each filled with its own colour.
fn deck() -> Presentation {
    let mut pres = Presentation::default();
    let layout = pres.slides[0].layout;
    let (width, height) = (pres.slide_size.width, pres.slide_size.height);
    for i in 1..3 {
        pres.slides.push(Arc::new(Slide { id: SlideId(200 + i), layout, ..Default::default() }));
    }
    for (i, [r, g, b]) in COLOURS.into_iter().enumerate() {
        Arc::make_mut(&mut pres.slides[i]).shapes.push(Shape {
            id: ShapeId(10 + i as u32),
            name: format!("Fill {i}"),
            xfrm: Some(Xfrm::new(0.0, 0.0, width, height)),
            fill: Some(Fill::solid(ColorRef::rgb(Rgba::rgb(r, g, b)))),
            ..Default::default()
        });
    }
    pres.fix_next_id();
    pres
}

fn set(pres: &mut Presentation, slide: usize, t: Transition) {
    Arc::make_mut(&mut pres.slides[slide]).transition = Some(t);
}

/// An entrance on the slide's own fill shape.
fn animate(pres: &mut Presentation, slide: usize, start: AnimStart) {
    let shape = ShapeId(10 + slide as u32);
    Arc::make_mut(&mut pres.slides[slide]).animations.push(Animation {
        shape,
        class: AnimClass::Entrance,
        effect: "fade".into(),
        start,
        duration_ms: 500,
        ..Default::default()
    });
}

fn open(pres: &Presentation) -> Player {
    Player::from_bytes(&deckcraft_pptx::export(pres).expect("export")).expect("open")
}

fn shows(frame: &FrameImage, slide: usize) -> bool {
    let got = frame.pixel(W / 2, H / 2);
    (0..3).all(|k| got[k].abs_diff(COLOURS[slide][k]) < 8)
}

fn frame(player: &mut Player, t: f64) -> FrameImage {
    player.render_frame(t, W, H)
}

#[test]
fn every_named_transition_runs_from_the_old_slide_to_the_new_one() {
    for (kind, option) in [
        ("fade", "smoothly"),
        ("push", "r"),
        ("wipe", "l"),
        ("cover", "u"),
        ("uncover", "d"),
        ("split", "vertIn"),
        ("zoom", "in"),
        ("cut", "throughBlack"),
    ] {
        let mut pres = deck();
        set(&mut pres, 1, transition(kind, option));
        let mut player = open(&pres);
        let old = frame(&mut player, 0.0);
        assert_eq!(player.next(), StepOutcome::Slide(1));
        assert_eq!(player.transition_secs(), 1.0, "{kind}: length from the file");
        assert_eq!(frame(&mut player, 0.0).to_straight_rgba(), old.to_straight_rgba(), "{kind} 0%");
        for t in [0.25, 0.5, 0.75] {
            let p = frame(&mut player, t).pixel(W / 2, H / 2);
            // Only a through-black transition may show black.
            assert!(option == "throughBlack" || p[..3].iter().any(|c| *c > 30), "{kind} {t}: {p:?}");
        }
        assert!(shows(&frame(&mut player, 1.0), 1), "{kind} 100%");
    }
}

#[test]
fn direction_comes_from_the_file() {
    let mut pres = deck();
    set(&mut pres, 1, transition("push", "r"));
    let mut player = open(&pres);
    frame(&mut player, 0.0);
    player.next();
    frame(&mut player, 0.0);
    // Pushed to the right: the new slide comes in from the left.
    let quarter = frame(&mut player, 0.25);
    assert!(quarter.pixel(2, H / 2)[2] > 200, "{:?}", quarter.pixel(2, H / 2));
    assert!(quarter.pixel(W - 3, H / 2)[0] > 200);
}

#[test]
fn a_press_ends_a_transition_and_counts_as_the_next_press() {
    let mut pres = deck();
    set(&mut pres, 1, transition("push", "l"));
    set(&mut pres, 2, transition("fade", ""));
    let mut player = open(&pres);
    frame(&mut player, 0.0);
    player.next();
    frame(&mut player, 0.0);
    frame(&mut player, 0.3);
    assert_eq!(player.next(), StepOutcome::Slide(2));
    // The next transition starts from the finished slide 2, not from the middle of the push.
    assert!(shows(&frame(&mut player, 0.0), 1));
    assert!(shows(&frame(&mut player, 1.0), 2));
}

#[test]
fn back_and_goto_have_no_transition_and_quick_presses_land_right() {
    let mut pres = deck();
    for i in 0..3 {
        set(&mut pres, i, transition("fade", ""));
    }
    let mut player = open(&pres);
    frame(&mut player, 0.0);
    assert_eq!(player.back(), StepOutcome::None, "back on the first slide");
    assert!(shows(&frame(&mut player, 0.1), 0));
    player.next();
    frame(&mut player, 0.0);
    player.goto(2);
    assert_eq!(player.transition_secs(), 0.0);
    assert!(shows(&frame(&mut player, 0.0), 2), "goto during a transition");
    player.back();
    assert!(shows(&frame(&mut player, 0.0), 1));
    player.goto(0);
    for _ in 0..10 {
        player.next();
        frame(&mut player, 0.0);
    }
    assert!(player.position().ended, "next past the last slide ends the show");
    player.goto(0);
    for _ in 0..2 {
        player.next();
    }
    assert!(shows(&frame(&mut player, 2.0), 2), "presses without a picture between them");
}

#[test]
fn a_slide_advances_by_itself_after_its_animations() {
    let mut pres = deck();
    let timed = Transition { advance_after_ms: Some(200), ..transition("none", "") };
    set(&mut pres, 0, timed);
    animate(&mut pres, 0, AnimStart::WithPrevious);
    let mut player = open(&pres);
    frame(&mut player, 0.0);
    assert_eq!(player.auto_advance(0.3), StepOutcome::None, "the 500 ms entrance still runs");
    frame(&mut player, 0.6);
    assert_eq!(player.auto_advance(0.6), StepOutcome::Slide(1));
    assert_eq!(player.auto_advance(100.0), StepOutcome::None, "slide 2 has no timing");
}

#[test]
fn next_goes_on_from_a_slide_without_advance_on_click() {
    let mut pres = deck();
    set(&mut pres, 0, Transition { advance_on_click: false, ..transition("none", "") });
    animate(&mut pres, 0, AnimStart::OnClick);
    let mut player = open(&pres);
    assert_eq!(player.next(), StepOutcome::PlayStep(0));
    assert_eq!(player.next(), StepOutcome::Slide(1));
}

#[test]
fn hidden_slides_are_skipped_reachable_by_goto_and_reported() {
    let mut pres = deck();
    Arc::make_mut(&mut pres.slides[1]).hidden = true;
    let mut player = open(&pres);
    assert_eq!(player.next(), StepOutcome::Slide(2));
    assert_eq!(player.back(), StepOutcome::Slide(0));
    assert_eq!(player.goto(1), StepOutcome::Slide(1));
    assert!(shows(&frame(&mut player, 0.0), 1));
    let hidden: Vec<bool> = player.report().slides.iter().map(|s| s.hidden).collect();
    assert_eq!(hidden, [false, true, false]);
}

#[test]
fn morph_plays_as_a_fade_and_is_reported() {
    let mut pres = deck();
    set(&mut pres, 1, transition("morph", ""));
    let player = open(&pres);
    let items = player.unsupported();
    assert!(
        items.iter().any(|i| i.kind == "transition" && i.slide == 2 && i.detail.contains("fade")),
        "{items:?}"
    );
}

/// 8 kHz mono 16-bit WAV whose level tells the second: (second % 8 + 1) / 10.
fn long_wav(seconds: u32) -> Vec<u8> {
    const RATE: u32 = 8000;
    let data = seconds * RATE * 2;
    let mut wav = Vec::with_capacity(data as usize + 44);
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(36 + data).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16u32.to_le_bytes());
    wav.extend_from_slice(&[1, 0, 1, 0]);
    wav.extend_from_slice(&RATE.to_le_bytes());
    wav.extend_from_slice(&(RATE * 2).to_le_bytes());
    wav.extend_from_slice(&[2, 0, 16, 0]);
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data.to_le_bytes());
    for i in 0..seconds * RATE {
        let level = ((i / RATE) % 8 + 1) as i16 * 3277;
        let v = if (i / 8) % 2 == 0 { level } else { -level };
        wav.extend_from_slice(&v.to_le_bytes());
    }
    wav
}

/// Waits for the sound at `t` and returns its level.
fn level_at(player: &mut Player, t: f64) -> f32 {
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        let slice = player.audio_at(t, 0.1, 8000);
        let peak = slice.samples.iter().fold(0.0f32, |m, s| m.max(s.abs()));
        if (peak > 0.0 && slice.samples.iter().all(|s| s.abs() > 0.0)) || Instant::now() > deadline {
            return peak;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// A deck whose first slide plays `long_wav(900)` by itself.
fn sound_player(loop_play: bool) -> Player {
    let mut pres = deck();
    let media = pres.add_media("long.wav", "audio/wav", long_wav(900)).expect("add sound");
    Arc::make_mut(&mut pres.slides[0]).shapes.push(Shape {
        id: ShapeId(50),
        name: "Sound".into(),
        xfrm: Some(Xfrm::new(20.0, 20.0, 60.0, 60.0)),
        kind: ShapeKind::Media(MediaClip {
            media,
            video: false,
            autoplay: true,
            volume: 1.0,
            loop_play,
            ..Default::default()
        }),
        ..Default::default()
    });
    pres.fix_next_id();
    open(&pres)
}

/// Is `got` the level `long_wav` has in `second`?
fn near(got: f32, second: u32) -> bool {
    (got - ((second % 8 + 1) as f32 * 0.1)).abs() < 0.02
}

#[test]
fn a_sound_of_fifteen_minutes_plays_to_its_end_in_little_memory() {
    let mut player = sound_player(false);

    let level = level_at(&mut player, 1.2);
    assert!(near(level, 1), "{level}");
    let level = level_at(&mut player, 843.2);
    assert!(near(level, 843), "14 minutes in: {level}");
    assert!(player.audio_memory_bytes() < 30 << 20, "{} bytes", player.audio_memory_bytes());

    // Pause at 843.5 s, resume 100 s later: the sound goes on where it stopped.
    assert!(player.click_shape(50, 843.5));
    assert!(player.audio_at(900.0, 0.1, 8000).samples.iter().all(|s| *s == 0.0));
    assert!(player.click_shape(50, 943.5));
    let level = level_at(&mut player, 945.2);
    assert!(near(level, 845), "after the pause: {level}");
    let level = level_at(&mut player, 998.2);
    assert!(near(level, 898), "the end: {level}");
    println!("sound memory: {} bytes", player.audio_memory_bytes());
}

#[test]
fn a_jump_back_in_a_long_sound_is_heard_again() {
    let mut player = sound_player(false);
    assert!(near(level_at(&mut player, 843.2), 843));
    // A few seconds back (behind the window kept), then far back.
    for second in [840, 101] {
        let start = Instant::now();
        let level = level_at(&mut player, f64::from(second) + 0.2);
        let silent = start.elapsed();
        println!("silent after a jump back to {second} s: {silent:?}");
        assert!(near(level, second), "{second}: {level}");
        assert!(silent < Duration::from_secs(2), "{silent:?}");
    }
}

#[test]
fn a_looping_long_sound_goes_on_across_its_seam() {
    let mut player = sound_player(true);
    assert!(near(level_at(&mut player, 893.0), 893));
    // Played through at five times real time, from 893 s to 15 s into the second round.
    let mut silent = 0;
    for step in 0..220 {
        let t = 893.0 + f64::from(step) * 0.1;
        let slice = player.audio_at(t, 0.1, 8000);
        silent += slice.samples.iter().filter(|s| **s == 0.0).count();
        let second = (t + 0.05) as u32 % 900;
        if step % 10 == 5 {
            let peak = slice.samples.iter().fold(0.0f32, |m, s| m.max(s.abs()));
            assert!(near(peak, second), "{t:.1}: {peak}");
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(silent, 0, "silent samples");
}

#[test]
fn automatic_advance_plays_the_click_steps_that_are_left() {
    let mut pres = deck();
    set(&mut pres, 0, Transition { advance_after_ms: Some(200), ..transition("none", "") });
    animate(&mut pres, 0, AnimStart::OnClick);
    let mut player = open(&pres);
    frame(&mut player, 0.3);
    assert_eq!(player.auto_advance(0.3), StepOutcome::PlayStep(0));
    frame(&mut player, 0.1);
    assert_eq!(player.auto_advance(0.1), StepOutcome::None, "the step still runs");
    frame(&mut player, 0.6);
    assert_eq!(player.auto_advance(0.6), StepOutcome::Slide(1));
}
