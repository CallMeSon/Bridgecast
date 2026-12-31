use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;
use std::time::{Duration, Instant};

use deckcraft_model::{
    AnimClass, AnimStart, Animation, ColorRef, Fill, Geom, Line, MediaClip, Presentation, Rgba,
    Shape, ShapeId, ShapeKind, Slide, TextBody, Xfrm,
};
use ppt_player::{FrameImage, Player, StepOutcome};

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../fixtures")
        .join(name)
}

fn has_non_uniform_pixels(rgba: &[u8]) -> bool {
    let Some(first) = rgba.get(0..4) else { return false };
    rgba.chunks_exact(4).any(|px| px != first)
}

fn rect_shape(id: u32, x: f64, y: f64, rgb: Rgba) -> Shape {
    Shape {
        id: ShapeId(id),
        name: format!("Box {id}"),
        xfrm: Some(Xfrm::new(x, y, 160.0, 160.0)),
        fill: Some(Fill::solid(ColorRef::rgb(rgb))),
        ..Default::default()
    }
}

fn entrance(shape: u32, start: AnimStart, duration_ms: u32) -> Animation {
    Animation {
        shape: ShapeId(shape),
        class: AnimClass::Entrance,
        effect: "fade".into(),
        start,
        duration_ms,
        ..Default::default()
    }
}

fn build_presses_pptx() -> Vec<u8> {
    let mut pres = Presentation::default();
    let layout = pres.slides[0].layout;
    let red = Rgba::rgb(220, 40, 40);
    let blue = Rgba::rgb(40, 90, 220);

    // Slide 1: starts by itself (WithPrevious) -> 0 manual presses.
    {
        let s = Arc::make_mut(&mut pres.slides[0]);
        s.shapes.push(rect_shape(10, 80.0, 120.0, red));
        s.animations.push(entrance(10, AnimStart::WithPrevious, 400));
    }

    // Slide 2: starts on click -> 1 manual press.
    let s2 = Slide {
        id: deckcraft_model::SlideId(202),
        layout,
        shapes: vec![rect_shape(20, 80.0, 120.0, red)],
        animations: vec![entrance(20, AnimStart::OnClick, 400)],
        ..Default::default()
    };

    // Slide 3: starts on click + starts with another (WithPrevious) -> 1 manual press.
    let s3 = Slide {
        id: deckcraft_model::SlideId(203),
        layout,
        shapes: vec![rect_shape(30, 80.0, 120.0, red), rect_shape(31, 360.0, 120.0, blue)],
        animations: vec![
            entrance(30, AnimStart::OnClick, 400),
            entrance(31, AnimStart::WithPrevious, 400),
        ],
        ..Default::default()
    };

    // Slide 4: starts on click + starts after another (AfterPrevious) -> 1 manual press.
    let s4 = Slide {
        id: deckcraft_model::SlideId(204),
        layout,
        shapes: vec![rect_shape(40, 80.0, 120.0, red), rect_shape(41, 360.0, 120.0, blue)],
        animations: vec![
            entrance(40, AnimStart::OnClick, 500),
            entrance(41, AnimStart::AfterPrevious, 500),
        ],
        ..Default::default()
    };

    pres.slides.push(Arc::new(s2));
    pres.slides.push(Arc::new(s3));
    pres.slides.push(Arc::new(s4));
    pres.fix_next_id();
    deckcraft_pptx::export(&pres).expect("export synthetic presses pptx")
}

#[test]
fn presses_cover_auto_click_with_and_after() {
    let bytes = build_presses_pptx();
    let mut player = Player::from_bytes(&bytes).expect("open synthetic pptx");
    assert_eq!(player.slide_count(), 4);

    // Slide 1: starts by itself (0 clicks needed); shape appears without any press.
    assert_eq!(player.position().slide, 0);
    assert_eq!(player.position().steps, 0);
    let s1_t1 = player.render_frame(0.5, 480, 270);
    assert_eq!(s1_t1.pixel(80, 100), [220, 40, 40, 255], "auto-start shape must be visible without press");

    // 1st Next leaves Slide 1 immediately -> Slide 2.
    assert_eq!(player.next(), StepOutcome::Slide(1));
    assert_eq!(player.position().steps, 1);
    let s2_before = player.render_frame(0.0, 480, 270);
    assert_ne!(s2_before.pixel(80, 100), [220, 40, 40, 255], "on-click shape starts hidden");

    // 2nd Next runs Slide 2's click step -> shape appears.
    assert!(matches!(player.next(), StepOutcome::PlayStep(_)));
    let s2_after = player.render_frame(0.5, 480, 270);
    assert_eq!(s2_after.pixel(80, 100), [220, 40, 40, 255]);

    // 3rd Next moves to Slide 3 (OnClick + WithPrevious = 1 click).
    assert_eq!(player.next(), StepOutcome::Slide(2));
    assert_eq!(player.position().steps, 1);
    assert!(matches!(player.next(), StepOutcome::PlayStep(_)));
    let s3_both = player.render_frame(0.5, 480, 270);
    assert_eq!(s3_both.pixel(80, 100), [220, 40, 40, 255], "first shape visible");
    assert_eq!(s3_both.pixel(220, 100), [40, 90, 220, 255], "with-previous shape visible on same click");

    // 5th Next moves to Slide 4 (OnClick + AfterPrevious = 1 click, staggered in time).
    assert_eq!(player.next(), StepOutcome::Slide(3));
    assert_eq!(player.position().steps, 1);
    assert!(matches!(player.next(), StepOutcome::PlayStep(_)));
    let s4_mid = player.render_frame(0.25, 480, 270);
    assert_ne!(s4_mid.pixel(80, 100), [255, 255, 255, 255], "first shape fading in during 0..0.5s");
    assert_eq!(s4_mid.pixel(220, 100), [255, 255, 255, 255], "after-previous shape still hidden at 0.25s");
    let s4_done = player.render_frame(1.1, 480, 270);
    assert_eq!(s4_done.pixel(80, 100), [220, 40, 40, 255], "first shape settled");
    assert_eq!(s4_done.pixel(220, 100), [40, 90, 220, 255], "after-previous shape settled after 1.0s");

    // Final Next ends the show.
    assert_eq!(player.next(), StepOutcome::End);
}

#[test]
fn opens_and_steps_sample_anim_with_exact_click_counts() {
    let mut player = Player::open(&fixture("sample-anim.pptx")).expect("open sample-anim.pptx");
    assert_eq!(player.slide_count(), 6);
    let report = player.report();
    // Slide 1: 3 clicks; Slide 2: 1 click (+ after); Slides 3,4,6: 0; Slide 5: auto video = 0 clicks.
    let steps: Vec<usize> = report.slides.iter().map(|s| s.steps).collect();
    assert_eq!(steps, vec![3, 1, 0, 0, 0, 0]);

    assert!(matches!(player.next(), StepOutcome::PlayStep(_)));
    assert!(matches!(player.next(), StepOutcome::PlayStep(_)));
    assert!(matches!(player.next(), StepOutcome::PlayStep(_)));
    assert_eq!(player.next(), StepOutcome::Slide(1));

    let _ = player.back();
    assert_eq!(player.position().slide, 0);

    let _ = player.goto(5);
    assert_eq!(player.position().slide, 5);
    assert!(has_non_uniform_pixels(&player.render_frame(0.0, 640, 360).to_straight_rgba()));
}

#[test]
fn cached_and_uncached_frames_are_equal_for_every_slide_and_step() {
    for name in ["sample-anim.pptx", "sample-12.pptx", "sample-4x3.pptx"] {
        let mut player = Player::open(&fixture(name)).expect("open fixture");
        let sizes = [(640, 360), (960, 540)];
        for &(w, h) in &sizes {
            player.goto(0);
            for _ in 0..80 {
                let pos = player.position();
                if pos.ended {
                    break;
                }
                let times: &[f64] = if pos.playing_step { &[0.0, 0.25, 1.0] } else { &[0.0] };
                for &t in times {
                    // Pair each cached render immediately with its uncached check so an async
                    // video frame arriving between two calls cannot shift `last_video` under the
                    // first assertion; the second pair also exercises cached video-output hits.
                    for pass in 0..2 {
                        let cached = player.render_frame(t, w, h).to_straight_rgba();
                        let uncached = player.render_frame_uncached(t, w, h).to_straight_rgba();
                        assert_eq!(
                            cached, uncached,
                            "{name} slide {} step {} t={t} size={w}x{h} pass={pass}: cached != uncached",
                            pos.slide + 1,
                            pos.step
                        );
                    }
                }
                if matches!(player.next(), StepOutcome::End | StepOutcome::Exit | StepOutcome::None) {
                    break;
                }
            }
        }
    }
}

#[test]
fn video_slide_operations_do_not_block_and_letterbox_4x3() {
    let mut player = Player::open(&fixture("sample-anim.pptx")).expect("open sample-anim.pptx");
    let t0 = Instant::now();
    player.goto(4); // Slide 5 has embedded MP4
    let enter_ms = t0.elapsed().as_secs_f64() * 1000.0;
    assert!(enter_ms < 500.0, "entering video slide blocked for {enter_ms:.1} ms");

    // First frame immediately returns (poster or decoded frame, never blocking).
    let f0 = player.render_frame(0.0, 640, 360);
    assert!(has_non_uniform_pixels(&f0.to_straight_rgba()));

    // Leaving the slide never waits for the decoder thread.
    let t1 = Instant::now();
    player.goto(5);
    assert!(t1.elapsed().as_secs_f64() * 1000.0 < 100.0);

    // 4:3 fixture still pillarboxes cleanly into 16:9.
    let mut p43 = Player::open(&fixture("sample-4x3.pptx")).expect("open sample-4x3.pptx");
    let frame = p43.render_frame(0.0, 640, 360);
    assert_eq!(frame.pixel(0, 180), [0, 0, 0, 255]);
    assert_eq!(frame.pixel(639, 180), [0, 0, 0, 255]);
    assert!(has_non_uniform_pixels(&frame.to_straight_rgba()));
}

#[test]
fn goto_resets_visited_slide_to_step_zero() {
    let mut player = Player::open(&fixture("sample-anim.pptx")).expect("open sample-anim.pptx");
    assert_eq!((player.position().slide, player.click_index()), (0, 0));

    // Build slide 1 through all 3 clicks, then jump away and back.
    for expected in 1..=3 {
        player.next();
        assert_eq!((player.position().slide, player.click_index()), (0, expected));
    }
    player.goto(2);
    assert_eq!((player.position().slide, player.click_index()), (2, 0));

    // Jumping back to slide 1 must start fresh at step 0 (like PowerPoint's GotoSlide),
    // so Next plays click 1 instead of skipping slide 1's animations into slide 2.
    player.goto(0);
    assert_eq!((player.position().slide, player.click_index()), (0, 0));
    player.next();
    assert_eq!((player.position().slide, player.click_index()), (0, 1));

    // Goto on the current slide also resets it to step 0.
    player.goto(0);
    assert_eq!((player.position().slide, player.click_index()), (0, 0));
    player.next();
    assert_eq!((player.position().slide, player.click_index()), (0, 1));

    // Back from slide 2 still lands on slide 1 as it was left (step 3).
    player.next();
    player.next();
    assert_eq!((player.position().slide, player.click_index()), (0, 3));
    player.next();
    assert_eq!((player.position().slide, player.click_index()), (1, 0));
    player.back();
    assert_eq!((player.position().slide, player.click_index()), (0, 3));
}

fn sample_mp4_bytes() -> Vec<u8> {
    let bytes = std::fs::read(fixture("sample-anim.pptx")).expect("read sample-anim.pptx");
    let limits = craft_opc::Limits::new(20_000, 128 << 20, 512 << 20);
    let mut pkg = craft_opc::LazyPackage::open(&bytes, &limits).expect("open fixture zip");
    pkg.read_limited("ppt/media/media1.mp4", 16 << 20)
        .expect("read media1.mp4")
        .expect("media1.mp4 present in sample-anim.pptx")
}

fn wait_for_pixel(
    player: &mut Player,
    t: f64,
    w: u32,
    h: u32,
    x: u32,
    y: u32,
    pred: impl Fn([u8; 4]) -> bool,
) -> FrameImage {
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        let frame = player.render_frame(t, w, h);
        if pred(frame.pixel(x, y)) || Instant::now() >= deadline {
            return frame;
        }
        std::thread::sleep(Duration::from_millis(15));
    }
}

fn crop_pixels(frame: &FrameImage, x0: u32, y0: u32, x1: u32, y1: u32) -> Vec<[u8; 4]> {
    let mut out = Vec::with_capacity(((x1 - x0) * (y1 - y0)) as usize);
    for y in y0..y1 {
        for x in x0..x1 {
            out.push(frame.pixel(x, y));
        }
    }
    out
}

fn diff_count(a: &[[u8; 4]], b: &[[u8; 4]]) -> usize {
    a.iter()
        .zip(b)
        .filter(|(p, q)| {
            (p[0] as i32 - q[0] as i32).abs()
                + (p[1] as i32 - q[1] as i32).abs()
                + (p[2] as i32 - q[2] as i32).abs()
                > 30
        })
        .count()
}

fn is_yellow(p: [u8; 4]) -> bool {
    p[0] > 180 && p[1] > 180 && p[2] < 90
}

fn is_magenta(p: [u8; 4]) -> bool {
    p[0] > 180 && p[1] < 80 && p[2] > 180
}

fn is_white(p: [u8; 4]) -> bool {
    p[0] > 235 && p[1] > 235 && p[2] > 235
}

#[test]
fn video_respects_z_order_rotation_clip_and_border() {
    let mp4 = sample_mp4_bytes();
    let mut pres = Presentation::default();
    let layout = pres.slides[0].layout;
    let media = pres
        .add_media("clip.mp4", "video/mp4", mp4)
        .expect("add video media");

    // Slide 1: ellipse-clipped autoplay video with thick green border, and a red text box ABOVE it.
    {
        let s = Arc::make_mut(&mut pres.slides[0]);
        s.shapes.push(Shape {
            id: ShapeId(10),
            name: "Styled Video".into(),
            xfrm: Some(Xfrm::new(160.0, 90.0, 640.0, 360.0)),
            geom: Geom::Preset { name: "ellipse".into(), adj: vec![] },
            line: Some(Line::solid(ColorRef::rgb(Rgba::rgb(0, 220, 0)), 16.0)),
            kind: ShapeKind::Media(MediaClip {
                media,
                video: true,
                autoplay: true,
                volume: 0.0,
                duration_ms: 6000,
                ..Default::default()
            }),
            ..Default::default()
        });
        s.shapes.push(Shape {
            id: ShapeId(11),
            name: "Caption Above Video".into(),
            xfrm: Some(Xfrm::new(440.0, 220.0, 120.0, 100.0)),
            fill: Some(Fill::solid(ColorRef::rgb(Rgba::rgb(220, 30, 30)))),
            text: Some(TextBody::from_text("TOP")),
            ..Default::default()
        });
    }

    // Slide 2: wide video rotated 90 degrees so it stands tall vertically.
    let s2 = Slide {
        id: deckcraft_model::SlideId(302),
        layout,
        shapes: vec![Shape {
            id: ShapeId(20),
            name: "Rotated Video".into(),
            xfrm: Some(Xfrm { rot: 90.0, ..Xfrm::new(280.0, 210.0, 400.0, 120.0) }),
            kind: ShapeKind::Media(MediaClip {
                media,
                video: true,
                autoplay: true,
                volume: 0.0,
                duration_ms: 6000,
                ..Default::default()
            }),
            ..Default::default()
        }],
        ..Default::default()
    };
    pres.slides.push(Arc::new(s2));
    pres.fix_next_id();

    let bytes = deckcraft_pptx::export(&pres).expect("export styled video pptx");
    let mut player = Player::from_bytes(&bytes).expect("open styled video pptx");

    // Slide 1 at 480x270 (scale 0.5): video bbox x=[80..400], y=[45..225]; red box x=[220..280], y=[110..160].
    // At u = (180-80)/320 = 0.3125, sample-anim's color-bar MP4 is bright magenta (254, 0, 253).
    let f1 = wait_for_pixel(&mut player, 0.5, 480, 270, 180, 135, is_magenta);
    assert!(
        is_magenta(f1.pixel(180, 135)),
        "decoded video frame must render inside ellipse, got {:?}",
        f1.pixel(180, 135)
    );

    let above_px = f1.pixel(250, 135);
    assert!(
        above_px[0] > 180 && above_px[1] < 80 && above_px[2] < 80,
        "shape/text stacked above playing video must stay visible, got {above_px:?}"
    );

    let border_green = (42..=49).any(|y| {
        let p = f1.pixel(240, y);
        p[1] > 150 && p[0] < 100 && p[2] < 100
    });
    assert!(border_green, "video shape border must remain visible while video plays");

    let outside_ellipse = f1.pixel(86, 51);
    assert!(
        is_white(outside_ellipse),
        "video must be clipped to ellipse frame (bbox corner stays white), got {outside_ellipse:?}"
    );

    // Slide 2: rotated 90 deg around (240, 135) -> vertical span x=[210..270], y=[35..235].
    assert_eq!(player.next(), StepOutcome::Slide(1));
    let f2 = wait_for_pixel(&mut player, 0.5, 480, 270, 240, 135, is_yellow);
    assert!(is_yellow(f2.pixel(240, 135)), "rotated video center must show decoded video");
    let rotated_top = f2.pixel(240, 50);
    assert!(
        !is_white(rotated_top),
        "rotated 90 deg video must extend vertically to (240, 50), got {rotated_top:?}"
    );
    let unrotated_left = f2.pixel(160, 135);
    assert!(
        is_white(unrotated_left),
        "rotated 90 deg video must not paint unrotated horizontal wing (160, 135), got {unrotated_left:?}"
    );
}

#[test]
fn video_continues_across_clicks_without_jumping_back() {
    let mp4 = sample_mp4_bytes();
    let mut pres = Presentation::default();
    let media = pres
        .add_media("clip.mp4", "video/mp4", mp4)
        .expect("add video media");
    {
        let s = Arc::make_mut(&mut pres.slides[0]);
        s.shapes.push(Shape {
            id: ShapeId(10),
            name: "Running Video".into(),
            xfrm: Some(Xfrm::new(40.0, 40.0, 640.0, 360.0)),
            kind: ShapeKind::Media(MediaClip {
                media,
                video: true,
                autoplay: true,
                volume: 1.0,
                duration_ms: 6000,
                ..Default::default()
            }),
            ..Default::default()
        });
        s.shapes.push(Shape {
            id: ShapeId(11),
            name: "Click Text".into(),
            xfrm: Some(Xfrm::new(720.0, 100.0, 180.0, 180.0)),
            fill: Some(Fill::solid(ColorRef::rgb(Rgba::rgb(30, 90, 230)))),
            text: Some(TextBody::from_text("CLICK")),
            ..Default::default()
        });
        s.animations.push(entrance(11, AnimStart::OnClick, 200));
    }
    pres.fix_next_id();

    let bytes = deckcraft_pptx::export(&pres).expect("export video+click pptx");
    let mut player = Player::from_bytes(&bytes).expect("open video+click pptx");

    let f0 = wait_for_pixel(&mut player, 0.0, 480, 270, 180, 110, is_yellow);
    let vid_t0 = crop_pixels(&f0, 20, 20, 340, 200);

    // Advance video smoothly to t = 2.0 s.
    let mut vid_t2 = vid_t0.clone();
    let deadline = Instant::now() + Duration::from_secs(3);
    for step in [0.5, 1.0, 1.5, 2.0] {
        let f = player.render_frame(step, 480, 270);
        vid_t2 = crop_pixels(&f, 20, 20, 340, 200);
        std::thread::sleep(Duration::from_millis(60));
    }
    // The decoder runs on its own thread, so an earlier frame may still be up: the reference is
    // the picture at 2 s once it has stopped changing.
    let mut unchanged_since = Instant::now();
    while (diff_count(&vid_t0, &vid_t2) < 500
        || unchanged_since.elapsed() < Duration::from_millis(400))
        && Instant::now() < deadline
    {
        std::thread::sleep(Duration::from_millis(20));
        let f = player.render_frame(2.0, 480, 270);
        let next = crop_pixels(&f, 20, 20, 340, 200);
        if next != vid_t2 {
            vid_t2 = next;
            unchanged_since = Instant::now();
        }
    }
    assert!(
        diff_count(&vid_t0, &vid_t2) >= 500,
        "video must advance visually from t=0s to t=2s before click"
    );

    // Click to reveal the blue text box; caller resets step_t to 0.0 for the new step.
    assert!(matches!(player.next(), StepOutcome::PlayStep(_)));
    let _ = player.render_frame(0.0, 480, 270);
    std::thread::sleep(Duration::from_millis(120));
    let f_after_click = player.render_frame(0.0, 480, 270);
    let vid_after_click = crop_pixels(&f_after_click, 20, 20, 340, 200);

    let d_from_t2 = diff_count(&vid_after_click, &vid_t2);
    let d_from_t0 = diff_count(&vid_after_click, &vid_t0);
    assert!(
        d_from_t2 < d_from_t0 && d_from_t0 >= 500,
        "video jumped back to t=0 on click! diff(after, t2)={d_from_t2}, diff(after, t0)={d_from_t0}"
    );

    // Advance 1.0 s into the new step: click box is visible AND video has moved on to ~3.0 s.
    let deadline2 = Instant::now() + Duration::from_secs(3);
    let mut f_after_1s = player.render_frame(1.0, 480, 270);
    let mut vid_t3 = crop_pixels(&f_after_1s, 20, 20, 340, 200);
    while diff_count(&vid_t2, &vid_t3) < 500 && Instant::now() < deadline2 {
        std::thread::sleep(Duration::from_millis(20));
        f_after_1s = player.render_frame(1.0, 480, 270);
        vid_t3 = crop_pixels(&f_after_1s, 20, 20, 340, 200);
    }
    let blue_px = f_after_1s.pixel(400, 95);
    assert!(blue_px[2] > 180 && blue_px[0] < 80, "click text box must appear, got {blue_px:?}");
    assert!(
        diff_count(&vid_t2, &vid_t3) >= 500,
        "video must keep advancing after click (t=2s -> t=3s)"
    );
}

#[test]
fn audio_at_never_blocks_waiting_for_decoder() {
    let mp4 = sample_mp4_bytes();
    let mut pres = Presentation::default();
    let media = pres
        .add_media("clip.mp4", "video/mp4", mp4)
        .expect("add audio/video media");
    {
        let s = Arc::make_mut(&mut pres.slides[0]);
        for i in 0..4u32 {
            s.shapes.push(Shape {
                id: ShapeId(10 + i),
                name: format!("Audio {i}"),
                xfrm: Some(Xfrm::new(20.0 + i as f64 * 80.0, 20.0, 60.0, 60.0)),
                kind: ShapeKind::Media(MediaClip {
                    media,
                    video: false,
                    autoplay: true,
                    volume: 0.5,
                    duration_ms: 6000,
                    ..Default::default()
                }),
                ..Default::default()
            });
        }
    }
    pres.fix_next_id();

    let bytes = deckcraft_pptx::export(&pres).expect("export audio pptx");
    let mut player = Player::from_bytes(&bytes).expect("open audio pptx");

    let t0 = Instant::now();
    let slice = player.audio_at(0.0, 0.05, 48_000);
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
    assert_eq!(slice.samples.len(), (0.05 * 48_000.0) as usize * 2);
    assert!(
        elapsed_ms < 15.0,
        "audio_at blocked for {elapsed_ms:.1} ms waiting for background decoder"
    );

    // Once background decode finishes, later audio_at calls join seamlessly with real PCM.
    let deadline = Instant::now() + Duration::from_secs(5);
    let mut got_sound = false;
    while Instant::now() < deadline {
        let s = player.audio_at(1.0, 0.1, 48_000);
        let rms = (s.samples.iter().map(|&v| (v as f64) * (v as f64)).sum::<f64>()
            / s.samples.len().max(1) as f64)
            .sqrt();
        if rms > 0.01 {
            got_sound = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(got_sound, "audio_at must join with non-silent PCM once decoder finishes");
}

#[test]
fn probe_measures_fixtures_at_1920x1080_60fps() {
    let probe = env!("CARGO_BIN_EXE_ppt-player-probe");
    for name in ["sample-anim.pptx", "sample-4x3.pptx", "sample-12.pptx"] {
        let out_dir = std::env::temp_dir().join(format!(
            "ppt-player-bench-{}-{}",
            name.replace('.', "_"),
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&out_dir);
        let status = Command::new(probe)
            .arg(fixture(name))
            .arg("--out")
            .arg(&out_dir)
            .arg("--width")
            .arg("1920")
            .arg("--height")
            .arg("1080")
            .arg("--seconds")
            .arg("10")
            .status()
            .expect("run ppt-player-probe");
        assert!(status.success(), "probe failed on {name}");

        let report_text = std::fs::read_to_string(out_dir.join("report.json")).expect("read report.json");
        let v: serde_json::Value = serde_json::from_str(&report_text).expect("parse report.json");
        assert_eq!(v["cache_mismatch_total"].as_u64(), Some(0), "cache mismatch on {name}");

        eprintln!(
            "BENCH os={} file={} rss_mb={:.1} cpu_1core={:.1}% cpu_all={:.1}% presses={}",
            v["os"].as_str().unwrap_or("?"),
            name,
            v["peak_rss_mb"].as_f64().unwrap_or(0.0),
            v["total_cpu_pct_one_core"].as_f64().unwrap_or(0.0),
            v["total_cpu_pct_all_cores"].as_f64().unwrap_or(0.0),
            v["press_sequence"]
        );
        if let Some(slides) = v["slides_60fps"].as_array() {
            for s in slides {
                eprintln!(
                    "  slide {:02}: first={:.2}ms med={:.2}ms p95={:.2}ms max={:.2}ms >16.7={} >33.3={} distinct={} cpu1={:.1}%",
                    s["slide"].as_u64().unwrap_or(0),
                    s["first_frame_ms"].as_f64().unwrap_or(0.0),
                    s["median_ms"].as_f64().unwrap_or(0.0),
                    s["p95_ms"].as_f64().unwrap_or(0.0),
                    s["max_ms"].as_f64().unwrap_or(0.0),
                    s["over_16_7ms"].as_u64().unwrap_or(0),
                    s["over_33_3ms"].as_u64().unwrap_or(0),
                    s["distinct_frames"].as_u64().unwrap_or(0),
                    s["cpu_pct_one_core"].as_f64().unwrap_or(0.0),
                );
            }
        }
        let _ = std::fs::remove_dir_all(&out_dir);
    }
}
