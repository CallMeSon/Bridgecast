//! `--steps <slide>`: plays every transition and animation step from that slide on, from its start
//! to its end at 60 fps, and says whether the picture changes while it runs and whether there is
//! sound. Each step is one line of `<out>/steps.jsonl`, written as soon as it ends, so a crash keeps
//! all the lines before it.

use std::io::Write;
use std::time::{Duration, Instant};

use ppt_player::{Player, StepOutcome};
use serde::Serialize;

use super::{Args, TARGET_FPS, open};

/// How long a picture that never comes to rest (video, repeating animation) is watched.
const ENDLESS_SECS: f64 = 2.0;

#[derive(Serialize)]
struct Step {
    slide: usize,
    /// Click step on the slide; 0 is the slide as it comes in.
    step: usize,
    transition: bool,
    /// An animation runs in this step.
    playing: bool,
    secs: f64,
    frames: usize,
    /// Pictures that differ from the one before, the one before the press included: 0 stands still,
    /// 1 only appears.
    changes: usize,
    /// The player gives a signal that is not silence from the step's start on.
    sound: bool,
    first_frame_ms: f64,
    /// The frames after the first.
    median_ms: f64,
    max_ms: f64,
    over_16_7ms: usize,
}

/// Plays `from..=to` seconds of the current step's clock. `last` is the picture on the screen.
/// With `end` false the picture at `to` belongs to what comes next and is not asked for.
#[allow(clippy::too_many_arguments)]
fn play(
    player: &mut Player,
    args: &Args,
    name: &str,
    from: f64,
    to: f64,
    end: bool,
    last: &mut Vec<u8>,
) -> (usize, usize, Vec<f64>) {
    let span = (to - from).max(0.0) * TARGET_FPS;
    let frames = (span.ceil() as usize + usize::from(end)).max(1);
    // Pictures kept to look at: the first, three on the way, and the last.
    let keep = [0, frames / 4, frames / 2, frames * 3 / 4, frames - 1];
    let mut times_ms = Vec::with_capacity(frames);
    let mut changes = 0;
    let start = Instant::now();
    for i in 0..frames {
        let after = i as f64 / TARGET_FPS;
        if let Some(wait) = Duration::from_secs_f64(after).checked_sub(start.elapsed()) {
            std::thread::sleep(wait);
        }
        let t = if end { (from + after).min(to) } else { from + after };
        let drawing = Instant::now();
        let frame = player.render_frame(t, args.width, args.height);
        times_ms.push(drawing.elapsed().as_secs_f64() * 1000.0);
        let picture = frame.to_straight_rgba();
        changes += usize::from(picture != *last);
        *last = picture;
        if let Some(k) = keep.iter().position(|&k| k == i) {
            let _ = std::fs::write(args.out.join(format!("{name}-{k}.png")), frame.to_png());
        }
    }
    (frames, changes, times_ms)
}

/// Sound is decoded behind the pictures, so silence is asked about once more.
fn sounds(player: &mut Player, from: f64, to: f64) -> bool {
    let mut heard = || {
        let slice = player.audio_at(from, (to - from).max(1.0), 48_000);
        slice.samples.iter().any(|s| s.abs() > 0.001)
    };
    heard() || {
        std::thread::sleep(Duration::from_millis(200));
        heard()
    }
}

fn line(log: &mut std::fs::File, mut step: Step, mut times_ms: Vec<f64>) -> Result<(), String> {
    step.first_frame_ms = times_ms.remove(0);
    times_ms.sort_by(f64::total_cmp);
    step.median_ms = times_ms.get(times_ms.len() / 2).copied().unwrap_or(0.0);
    step.max_ms = times_ms.last().copied().unwrap_or(0.0);
    step.over_16_7ms = times_ms.iter().filter(|&&t| t > 16.7).count();
    let json = serde_json::to_string(&step).map_err(|e| e.to_string())?;
    writeln!(log, "{json}").map_err(|e| format!("write steps.jsonl: {e}"))
}

pub fn run(args: &Args, first: usize) -> Result<(), String> {
    let mut player = open(args)?;
    let deck = serde_json::to_vec(&player.report()).map_err(|e| e.to_string())?;
    std::fs::write(args.out.join("deck.json"), deck).map_err(|e| format!("write deck.json: {e}"))?;
    let mut log = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(args.out.join("steps.jsonl"))
        .map_err(|e| format!("open steps.jsonl: {e}"))?;
    // Only after a crash: the transition into this slide is not played.
    if first > 1 {
        player.goto(first - 1);
    }
    player.finish_loading();

    let mut last = Vec::new();
    let mut step = 0;
    // A deck that never ends must not fill the disk.
    for _ in 0..player.slide_count().saturating_mul(50) {
        let slide = player.position().slide + 1;
        let new = |transition, playing, secs, frames, changes| Step {
            slide,
            step,
            transition,
            playing,
            secs,
            frames,
            changes,
            sound: false,
            first_frame_ms: 0.0,
            median_ms: 0.0,
            max_ms: 0.0,
            over_16_7ms: 0,
        };
        // The slide's own clock starts after its transition.
        let lead = player.transition_secs();
        if lead > 0.0 {
            let name = format!("s{slide:03}-{step:02}-in");
            let (frames, changes, times) = play(&mut player, args, &name, 0.0, lead, false, &mut last);
            line(&mut log, new(true, false, lead, frames, changes), times)?;
        }
        let playing = player.position().playing_step;
        let busy = player.busy_secs().max(lead);
        let until = if player.is_moving(busy) { busy + ENDLESS_SECS } else { busy };
        let name = format!("s{slide:03}-{step:02}");
        let (frames, changes, times) = play(&mut player, args, &name, lead, until, true, &mut last);
        let at_rest = new(false, playing, until - lead, frames, changes);
        line(&mut log, Step { sound: sounds(&mut player, lead, until), ..at_rest }, times)?;

        match player.next() {
            StepOutcome::Slide(_) => {
                step = 0;
                player.finish_loading();
            }
            StepOutcome::PlayStep(_) => step += 1,
            _ => return Ok(()),
        }
    }
    Err("the show did not end".into())
}
