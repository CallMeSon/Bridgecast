use std::path::PathBuf;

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

#[test]
fn opens_and_steps_sample_anim() {
    let mut player = Player::open(&fixture("sample-anim.pptx")).expect("open sample-anim.pptx");
    assert_eq!(player.slide_count(), 6);
    assert_eq!(player.position().slide, 0);

    let f0 = player.render_frame(0.0, 640, 360);
    assert_eq!((f0.width, f0.height), (640, 360));
    assert!(has_non_uniform_pixels(&f0.to_straight_rgba()));
    assert!(!f0.to_png().is_empty());

    // Step through click animations on slide 1 until advancing to slide 2.
    let mut advanced_slide = false;
    for _ in 0..20 {
        let out = player.next();
        if matches!(out, StepOutcome::Slide(1)) {
            advanced_slide = true;
            break;
        }
    }
    assert!(advanced_slide, "next() must eventually move from slide 0 to slide 1");
    assert_eq!(player.position().slide, 1);

    // Back returns to slide 0.
    let _ = player.back();
    assert_eq!(player.position().slide, 0);

    // Goto jumps directly to the last slide.
    let _ = player.goto(5);
    assert_eq!(player.position().slide, 5);
    let last = player.render_frame(0.0, 640, 360);
    assert!(has_non_uniform_pixels(&last.to_straight_rgba()));
}

#[test]
fn opens_and_renders_sample_12() {
    let mut player = Player::open(&fixture("sample-12.pptx")).expect("open sample-12.pptx");
    assert_eq!(player.slide_count(), 12);

    let report = player.report();
    assert_eq!(report.slide_count, 12);
    assert!(!report.kinds_found.is_empty());

    for i in [0, 5, 11] {
        player.goto(i);
        let frame = player.render_frame(0.0, 640, 360);
        assert!(
            has_non_uniform_pixels(&frame.to_straight_rgba()),
            "slide {i} rendered uniform/blank"
        );
    }
}

#[test]
fn opens_and_letterboxes_sample_4x3() {
    let mut player = Player::open(&fixture("sample-4x3.pptx")).expect("open sample-4x3.pptx");
    assert_eq!(player.slide_count(), 3);
    let (w, h) = player.slide_size();
    let aspect = w / h;
    assert!((aspect - 4.0 / 3.0).abs() < 0.05, "expected 4:3 aspect, got {aspect}");

    // Rendering 4:3 into 16:9 adds black pillarbox bars on the left/right edges.
    let frame = player.render_frame(0.0, 640, 360);
    assert_eq!(frame.pixel(0, 180), [0, 0, 0, 255]);
    assert_eq!(frame.pixel(639, 180), [0, 0, 0, 255]);
    assert!(has_non_uniform_pixels(&frame.to_straight_rgba()));
}

#[test]
fn reports_century_gothic_resolution_on_this_os() {
    let db = deckcraft_fonts::FontDb::global();
    let installed = db.has_family("Century Gothic");
    let face = db.document_face("Century Gothic", "Regular");
    let bold = db.document_face("Century Gothic", "Bold");
    eprintln!(
        "FONT_CHECK os={} installed={} regular={} ({}) bold={} ({})",
        std::env::consts::OS,
        installed,
        face.family,
        face.style,
        bold.family,
        bold.style
    );
    assert!(!face.family.is_empty());
}
