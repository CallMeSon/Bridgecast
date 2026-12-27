//! `--split <slide>`: where the time of one picture of a slide goes, half way through its first
//! animation step. DeckCraft draws the slide's shapes in one call, so each share is the difference
//! between drawing all of them and drawing them without that part.

use std::path::Path;
use std::time::Instant;

use deckcraft_anim::{ShowState, Timeline};
use deckcraft_model::{Presentation, Rgba, Shape, ShapeId, ShapeKind};
use deckcraft_render::{ParaState, RenderOpts, ShapeState, SlidePart};
use ppt_player::Player;

fn ms(mut draw: impl FnMut()) -> f64 {
    let t = Instant::now();
    draw();
    t.elapsed().as_secs_f64() * 1000.0
}

fn median(draw: impl FnMut()) -> f64 {
    let mut draw = draw;
    let mut times: Vec<f64> = (0..5).map(|_| ms(&mut draw)).collect();
    times.sort_by(f64::total_cmp);
    times[2]
}

fn walk(shapes: &mut [Shape], f: &mut dyn FnMut(&mut Shape)) {
    for s in shapes {
        match &mut s.kind {
            ShapeKind::Group { children, .. } => walk(children, f),
            _ => f(s),
        }
    }
}

fn without(pres: &Presentation, slide: usize, f: &dyn Fn(&mut Shape)) -> Presentation {
    let mut pres = pres.clone();
    let mut copy = (*pres.slides[slide]).clone();
    walk(&mut copy.shapes, &mut |s| f(s));
    pres.slides[slide] = std::sync::Arc::new(copy);
    pres
}

/// One line per laid-out line of text: slide, box, paragraph, its characters, width, autofit scale.
pub fn lines(file: &Path) -> Result<(), String> {
    let bytes = std::fs::read(file).map_err(|e| e.to_string())?;
    let pres = deckcraft_pptx::import_report(&bytes).map_err(|e| e.to_string())?.0;
    for slide in 0..pres.slides.len() {
        for (n, text) in deckcraft_render::place_slide(&pres, slide).texts.iter().enumerate() {
            for line in &text.layout.lines {
                let width = line.caret_x.last().zip(line.caret_x.first()).map_or(0.0, |(b, a)| (b - a).abs());
                println!(
                    "{},{n},{},{},{},{width:.2},{:.3}",
                    slide + 1,
                    line.para,
                    line.start,
                    line.end,
                    text.layout.font_scale
                );
            }
        }
    }
    Ok(())
}

pub fn run(file: &Path, slide: usize, width: u32, height: u32) -> Result<(), String> {
    let bytes = std::fs::read(file).map_err(|e| e.to_string())?;
    let pres = deckcraft_pptx::import_report(&bytes).map_err(|e| e.to_string())?.0;
    let s = pres.slides.get(slide).ok_or("no such slide")?.clone();
    let scale = (width as f64 / pres.slide_size.width).min(height as f64 / pres.slide_size.height);
    let threads = std::thread::available_parallelism().map(|n| n.get().min(8) as u16).unwrap_or(0);

    let mut show = ShowState::new(&pres);
    show.goto(&pres, slide);
    if !show.playing {
        show.next(&pres);
    }
    let timeline: Timeline = ShowState::timeline(&pres, slide);
    let t = if show.playing { timeline.step_duration(show.step) * 0.5 } else { 0.0 };
    let (plays, stamps) = (show.trigger_plays(), show.trigger_stamps());
    let state = |id: ShapeId| -> ShapeState {
        let mut st = ShapeState::from(timeline.state_ordered(id, None, show.step, t, &plays, &stamps));
        st.paras = timeline
            .paragraph_targets(id)
            .into_iter()
            .map(|p| (p, ParaState::from(timeline.state_ordered(id, Some(p), show.step, t, &plays, &stamps))))
            .collect();
        st
    };
    let content = |pres: &Presentation, skip: &[ShapeId]| {
        let opts = RenderOpts {
            scale,
            size: Some((width, height)),
            state: Some(&state),
            skip,
            threads,
            ..Default::default()
        };
        std::hint::black_box(deckcraft_render::render_slide_part(pres, slide, SlidePart::Content, &opts));
    };

    let backdrop = ms(|| {
        let opts = RenderOpts { scale, size: Some((width, height)), clear: Some(Rgba::BLACK), threads, ..Default::default() };
        std::hint::black_box(deckcraft_render::render_slide_part(&pres, slide, SlidePart::Backdrop, &opts));
    });
    let cold = ms(|| content(&pres, &[]));

    let mut leaves: Vec<Shape> = Vec::new();
    walk(&mut s.shapes.clone(), &mut |x| leaves.push(x.clone()));
    let all: Vec<ShapeId> = leaves.iter().map(|x| x.id).collect();

    let whole = median(|| content(&pres, &[]));
    let empty = median(|| content(&pres, &all));
    let no_text = without(&pres, slide, &|x| x.text = None);
    let no_effects = without(&pres, slide, &|x| x.effects = None);
    let no_pictures = without(&pres, slide, &|x| {
        if matches!(x.kind, ShapeKind::Picture { .. }) {
            x.kind = ShapeKind::Shape;
            x.fill = None;
            x.style = None;
        }
    });
    let text = whole - median(|| content(&no_text, &[]));
    let effects = whole - median(|| content(&no_effects, &[]));
    let pictures = whole - median(|| content(&no_pictures, &[]));

    // A picture as the show makes it: the backdrop is cached, the content is drawn and mixed over.
    let mut player = Player::open(file).map_err(|e| e.to_string())?;
    player.finish_loading();
    player.goto(slide);
    let first = ms(|| drop(player.render_frame(0.0, width, height)));
    if !player.position().playing_step {
        player.next();
    }
    let mut n = 0;
    let shown = median(|| {
        n += 1;
        std::hint::black_box(player.render_frame(t + f64::from(n) * 0.001, width, height));
    });

    let animated = |id: ShapeId| s.animations.iter().any(|a| a.shape == id);
    println!(
        "slide {}: {} shapes, {} animated, {} animations, step {} at {t:.2} s",
        slide + 1,
        leaves.len(),
        leaves.iter().filter(|x| animated(x.id)).count(),
        s.animations.len(),
        show.step
    );
    println!("first picture: backdrop {backdrop:.1}, content cold {cold:.1}, warm {whole:.1}, player {first:.1} ms");
    println!(
        "one picture {shown:.1} ms: content {whole:.1} (empty canvas {empty:.1}, text {text:.1}, effects {effects:.1}, pictures {pictures:.1}), mixing and the rest {:.1}",
        shown - whole
    );
    for x in &leaves {
        let others: Vec<ShapeId> = all.iter().copied().filter(|&id| id != x.id).collect();
        let kind = if matches!(x.kind, ShapeKind::Picture { .. }) { "picture" } else { "shape" };
        println!(
            "  id {} {kind}{}{}{}: {:.1} ms",
            x.id.0,
            if x.text.as_ref().is_some_and(|t| !t.is_empty()) { " text" } else { "" },
            if x.effects.is_some() { " effects" } else { "" },
            if animated(x.id) { " animated" } else { "" },
            median(|| content(&pres, &others)) - empty
        );
    }
    Ok(())
}
