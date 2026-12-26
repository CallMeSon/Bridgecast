//! The deck for the side-by-side check with PowerPoint: our own shapes and the repo's sample
//! video, safe to publish. `PPT_DECK_OUT=<file.pptx>` writes it.

use std::sync::Arc;

use deckcraft_model::anim::Transition;
use deckcraft_model::{
    AnimClass, AnimStart, Animation, ColorRef, Fill, MediaClip, Presentation, Rgba, Shape, ShapeId,
    ShapeKind, Slide, SlideId, TextBody, Xfrm,
};
use ppt_player::Player;

const MISSING_FONT: &str = "Bridgecast No Such Font";

fn sample_video() -> Vec<u8> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/sample-anim.pptx");
    let bytes = std::fs::read(path).expect("read sample-anim.pptx");
    let limits = craft_opc::Limits::new(20_000, 128 << 20, 512 << 20);
    let mut pkg = craft_opc::LazyPackage::open(&bytes, &limits).expect("open fixture zip");
    pkg.read_limited("ppt/media/media1.mp4", 16 << 20)
        .expect("read media1.mp4")
        .expect("media1.mp4 present")
}

fn boxed(id: u32, [x, y, w, h]: [f64; 4], [r, g, b]: [u8; 3], text: &str) -> Shape {
    Shape {
        id: ShapeId(id),
        name: format!("Box {id}"),
        xfrm: Some(Xfrm::new(x, y, w, h)),
        fill: Some(Fill::solid(ColorRef::rgb(Rgba::rgb(r, g, b)))),
        text: (!text.is_empty()).then(|| TextBody::from_text(text)),
        ..Default::default()
    }
}

fn effect(shape: u32, class: AnimClass, name: &str, option: &str, start: AnimStart) -> Animation {
    Animation {
        shape: ShapeId(shape),
        class,
        effect: name.into(),
        option: option.into(),
        start,
        duration_ms: 500,
        ..Default::default()
    }
}

/// Every slide advances by itself, so a video of the deck has fixed times.
fn transition(kind: &str, option: &str, after_ms: u32) -> Transition {
    Transition {
        kind: kind.into(),
        option: option.into(),
        duration_ms: 700,
        advance_on_click: true,
        advance_after_ms: Some(after_ms),
        ..Default::default()
    }
}

fn build() -> Vec<u8> {
    let mut pres = Presentation::default();
    let layout = pres.slides[0].layout;
    let colours: [[u8; 3]; 4] = [[170, 40, 40], [30, 80, 170], [30, 120, 60], [120, 60, 140]];
    // A big block and two small ones at places that differ per slide: a direction shows.
    let page = |number: u32, title: &str| -> Vec<Shape> {
        let colour = colours[number as usize % 4];
        let shift = f64::from(number % 5) * 90.0;
        vec![
            boxed(10, [40.0 + shift, 40.0, 420.0, 130.0], colour, &format!("{number} {title}")),
            boxed(11, [60.0, 250.0 + shift / 3.0, 110.0, 110.0], [220, 160, 20], ""),
            boxed(12, [760.0 - shift, 380.0, 150.0, 90.0], [20, 160, 170], ""),
        ]
    };
    let mut slides: Vec<Slide> = Vec::new();

    // Slide 1: advance on click off, for the hand test.
    slides.push(Slide {
        shapes: page(1, "click off"),
        transition: Some(Transition {
            advance_on_click: false,
            ..transition("none", "", 1000)
        }),
        ..Default::default()
    });

    // Slides 2-16: the transitions, two variants each (the plain Cut is on slide 17).
    for (kind, option) in [
        ("cut", "throughBlack"),
        ("fade", "smoothly"),
        ("fade", "throughBlack"),
        ("push", "l"),
        ("push", "u"),
        ("wipe", "r"),
        ("wipe", "d"),
        ("cover", "l"),
        ("cover", "rd"),
        ("uncover", "r"),
        ("uncover", "u"),
        ("split", "horzOut"),
        ("split", "vertIn"),
        ("zoom", "in"),
        ("zoom", "out"),
    ] {
        let number = slides.len() as u32 + 1;
        slides.push(Slide {
            shapes: page(number, &format!("{kind} {option}")),
            transition: Some(transition(kind, option, 800)),
            ..Default::default()
        });
    }

    // Slide 17: entrance (one of them on click), emphasis, exit and motion path.
    let mut path = effect(12, AnimClass::Path, "pathWave", "", AnimStart::AfterPrevious);
    path.path = Some("M 0 0 L -0.25 -0.3 E".into());
    slides.push(Slide {
        shapes: page(17, "cut, animations"),
        animations: vec![
            effect(10, AnimClass::Entrance, "fade", "", AnimStart::WithPrevious),
            effect(11, AnimClass::Entrance, "fly", "l", AnimStart::OnClick),
            effect(11, AnimClass::Emphasis, "spin", "clockwise", AnimStart::AfterPrevious),
            path,
            effect(10, AnimClass::Exit, "flyOut", "t", AnimStart::AfterPrevious),
        ],
        transition: Some(transition("cut", "", 3000)),
        ..Default::default()
    });

    // Slide 18: text paragraph by paragraph, and a font nobody has.
    let mut shapes = page(18, "paragraphs");
    let mut list = boxed(13, [240.0, 190.0, 480.0, 200.0], [50, 50, 60], "First\nSecond\nThird");
    if let Some(body) = list.text.as_mut() {
        for run in body.paragraphs.iter_mut().flat_map(|p| p.runs.iter_mut()) {
            run.props.font = Some(MISSING_FONT.into());
            run.props.size = Some(36.0);
        }
    }
    shapes.push(list);
    let animations = (0..3)
        .map(|i| Animation {
            paragraph: Some(i),
            ..effect(13, AnimClass::Entrance, "fade", "", AnimStart::AfterPrevious)
        })
        .collect();
    slides.push(Slide {
        shapes,
        animations,
        transition: Some(transition("none", "", 2000)),
        ..Default::default()
    });

    // Slide 19: hidden.
    slides.push(Slide {
        shapes: page(19, "hidden"),
        hidden: true,
        transition: Some(transition("none", "", 800)),
        ..Default::default()
    });

    // Slide 20: a video under a text.
    let video = pres
        .add_media("clip.mp4", "video/mp4", sample_video())
        .expect("add video");
    let clip = Shape {
        id: ShapeId(20),
        name: "Video".into(),
        xfrm: Some(Xfrm::new(160.0, 90.0, 640.0, 360.0)),
        kind: ShapeKind::Media(MediaClip {
            media: video,
            video: true,
            autoplay: true,
            volume: 0.5,
            ..Default::default()
        }),
        ..Default::default()
    };
    slides.push(Slide {
        shapes: vec![clip, boxed(21, [200.0, 380.0, 560.0, 60.0], [20, 20, 30], "20 text over video")],
        transition: Some(transition("fade", "smoothly", 3000)),
        ..Default::default()
    });

    for (i, mut slide) in slides.into_iter().enumerate() {
        slide.id = SlideId(300 + i as u32);
        slide.layout = layout;
        if i == 0 {
            pres.slides[0] = Arc::new(slide);
        } else {
            pres.slides.push(Arc::new(slide));
        }
    }
    pres.fix_next_id();
    deckcraft_pptx::export(&pres).expect("export comparison deck")
}

#[test]
fn comparison_deck_opens_with_its_twenty_slides() {
    let bytes = build();
    let player = Player::from_bytes(&bytes).expect("open comparison deck");
    let report = player.report();
    assert_eq!(report.slide_count, 20);
    assert!(report.slides[18].hidden);
    assert!(
        report.unsupported.iter().any(|u| u.kind == "missing_font"),
        "{:?}",
        report.unsupported
    );
    if let Some(out) = std::env::var_os("PPT_DECK_OUT") {
        std::fs::write(out, &bytes).expect("write comparison deck");
    }
}
