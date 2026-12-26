use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;
use std::time::Instant;

use deckcraft_model::{
    AnimClass, AnimStart, Animation, ColorRef, Fill, Presentation, Rgba, Shape, ShapeId, Slide, Xfrm,
};
use ppt_player::{Player, StepOutcome};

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
