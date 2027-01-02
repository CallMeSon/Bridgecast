//! Headless diagnostic probe for `ppt-player`.
//!
//! Walks the deck in real show order via `next()`, checks cached vs uncached pixel equality on
//! every slide and step, plays each slide for 10 s of show time at 60 fps (recording first frame,
//! median, p95, slowest, counts over 16.7 ms and 33.3 ms, CPU use and peak RSS), and writes PNGs,
//! an optional WAV sample, and `report.json`. No window, no audio playback, no network.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use ppt_player::{DeckReport, GpuInfo, Player, StepOutcome};
use serde::Serialize;

const TARGET_FPS: f64 = 60.0;

struct Args {
    file: PathBuf,
    out: PathBuf,
    width: u32,
    height: u32,
    seconds_per_slide: f64,
    /// Short unpaced frame count (used by CI's `--bench 3` smoke step).
    bench_frames: Option<usize>,
    /// Write the timed show to standard output instead of measuring, with this wait per press.
    timeline: Option<f64>,
    /// Say where the time of one picture of this slide goes, and stop.
    split: Option<usize>,
    /// Play every transition and animation step from this slide on, and stop.
    steps: Option<usize>,
    /// Extra fonts, as the player takes them.
    fonts: Option<PathBuf>,
    /// Print how the deck's text breaks into lines, and stop.
    lines: bool,
}

/// Opens the deck with the font folder, if one was given.
fn open(args: &Args) -> Result<Player, String> {
    match &args.fonts {
        Some(dir) => Player::open_with_font_dir(&args.file, dir),
        None => Player::open(&args.file),
    }
    .map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct ProbeReport {
    file_name: String,
    os: String,
    logical_cpus: usize,
    gpu: Option<GpuInfo>,
    width: u32,
    height: u32,
    deck: DeckReport,
    press_sequence: Vec<String>,
    cache_checks: Vec<CacheCheck>,
    cache_mismatch_total: usize,
    /// Longest wait for a 3D model to be prepared; the still picture shows during it.
    model_load_ms: f64,
    slides_60fps: Vec<SlidePlaybackStats>,
    transitions: Vec<TransitionStats>,
    /// Decoded sound held after the last slide with sound was measured.
    peak_audio_memory_bytes: usize,
    wav: Option<WavSummary>,
    total_cpu_pct_one_core: Option<f64>,
    total_cpu_pct_all_cores: Option<f64>,
    peak_rss_bytes: Option<u64>,
    peak_rss_mb: Option<f64>,
    peak_gpu_memory_bytes: u64,
    peak_gpu_memory_mb: f64,
}

#[derive(Serialize)]
struct CacheCheck {
    slide: usize,
    step: usize,
    time_secs: f64,
    diff_pixels: usize,
    /// The largest difference of one channel: up to 2 where kept pictures overlap.
    max_diff: u8,
    /// Pixels differing by 2 or more; over `MAX_PIXELS_OFF_BY_2` is a fault.
    pixels_off_by_2: usize,
}

const MAX_PIXELS_OFF_BY_2: usize = 100;

#[derive(Serialize)]
struct SlidePlaybackStats {
    slide: usize,
    first_frame_ms: f64,
    frames: usize,
    show_secs: f64,
    wall_secs: f64,
    min_ms: f64,
    median_ms: f64,
    p95_ms: f64,
    max_ms: f64,
    over_16_7ms: usize,
    over_33_3ms: usize,
    distinct_frames: usize,
    cpu_pct_one_core: Option<f64>,
    cpu_pct_all_cores: Option<f64>,
}

#[derive(Serialize)]
struct TransitionStats {
    slide: usize,
    secs: f64,
    frames: usize,
    /// Includes drawing the new slide at step 0.
    first_frame_ms: f64,
    /// The frames after the first.
    median_ms: f64,
    p95_ms: f64,
    max_ms: f64,
    over_16_7ms: usize,
    over_33_3ms: usize,
}

#[derive(Serialize)]
struct SlideStart {
    slide: usize,
    frame: usize,
}

/// Plays the show by its own timings on one 60 fps clock, as PowerPoint writes a video of it, and
/// writes every frame as raw RGBA to standard output. A slide without an "After" time is pressed
/// every `slide_secs`, later if its animations are still running.
/// `<out>/timeline.json` says at which frame each step starts.
fn write_timeline(args: &Args, slide_secs: f64) -> Result<(), String> {
    let mut player = open(&args)?;
    let mut out = std::io::stdout().lock();
    let mut slide = player.position().slide + 1;
    let mut starts = vec![SlideStart { slide, frame: 0 }];
    player.finish_loading();
    let mut t = 0.0;
    // Half an hour: a deck that never ends must not fill the disk.
    for frame in 0..(1800.0 * TARGET_FPS) as usize {
        let mut outcome = player.auto_advance(t);
        if outcome == StepOutcome::None
            && player.advance_after_secs().is_none()
            && t >= (slide_secs + player.transition_secs()).max(player.busy_secs() + 1.0)
        {
            outcome = player.next();
        }
        match outcome {
            StepOutcome::End | StepOutcome::Exit => break,
            StepOutcome::Slide(next) => {
                t = 0.0;
                player.finish_loading();
                slide = next + 1;
                starts.push(SlideStart { slide, frame });
            }
            StepOutcome::PlayStep(_) => {
                t = 0.0;
                starts.push(SlideStart { slide, frame });
            }
            _ => {}
        }
        let picture = player.render_frame(t, args.width, args.height);
        out.write_all(&picture.to_straight_rgba())
            .map_err(|e| format!("write frame: {e}"))?;
        t += 1.0 / TARGET_FPS;
    }
    let json = serde_json::to_vec(&starts).map_err(|e| e.to_string())?;
    std::fs::write(args.out.join("timeline.json"), json).map_err(|e| format!("write timeline: {e}"))
}

/// Renders the running transition at 60 fps.
fn play_transition(player: &mut Player, args: &Args, slide: usize, paced: bool) -> Option<TransitionStats> {
    let secs = player.transition_secs();
    let frames = (secs * TARGET_FPS).ceil() as usize;
    let start = Instant::now();
    let mut times_ms = Vec::with_capacity(frames);
    for f in 0..frames {
        let t = f as f64 / TARGET_FPS;
        if paced && let Some(wait) = Duration::from_secs_f64(t).checked_sub(start.elapsed()) {
            std::thread::sleep(wait);
        }
        let tf = Instant::now();
        let frame = player.render_frame(t, args.width, args.height);
        times_ms.push(tf.elapsed().as_secs_f64() * 1000.0);
        if f == frames / 2 {
            let _ = std::fs::write(args.out.join(format!("slide-{slide:02}-transition-mid.png")), frame.to_png());
        }
    }
    let first_frame_ms = *times_ms.first()?;
    let mut rest = times_ms.split_off(1);
    rest.sort_by(|a, b| a.total_cmp(b));
    let at = |q: f64| rest.get(((rest.len() as f64 * q).ceil() as usize).saturating_sub(1)).copied().unwrap_or(0.0);
    Some(TransitionStats {
        slide,
        secs,
        frames,
        first_frame_ms,
        median_ms: at(0.5),
        p95_ms: at(0.95),
        max_ms: at(1.0),
        over_16_7ms: rest.iter().filter(|&&t| t > 16.7).count(),
        over_33_3ms: rest.iter().filter(|&&t| t > 33.3).count(),
    })
}

#[path = "ppt-player-probe/split.rs"]
mod split;
#[path = "ppt-player-probe/steps.rs"]
mod steps;

#[derive(Serialize)]
struct WavSummary {
    file: String,
    slide: usize,
    duration_secs: f64,
    sample_rate: u32,
    channels: u16,
    rms: f64,
}

fn parse_args() -> Result<Args, String> {
    let raw: Vec<String> = std::env::args().skip(1).collect();
    if raw.is_empty() {
        return Err("usage: ppt-player-probe <file> --out <folder> [--width 1920] [--height 1080] [--seconds 10]".into());
    }
    let mut file: Option<PathBuf> = None;
    let mut out: Option<PathBuf> = None;
    let mut width = 1920u32;
    let mut height = 1080u32;
    let mut seconds_per_slide = 10.0f64;
    let mut bench_frames: Option<usize> = None;
    let mut timeline: Option<f64> = None;
    let mut split: Option<usize> = None;
    let mut steps: Option<usize> = None;
    let mut fonts: Option<PathBuf> = None;
    let mut lines = false;

    let mut i = 0;
    while i < raw.len() {
        let arg = raw[i].as_str();
        let next = |idx: &mut usize, flag: &str| -> Result<String, String> {
            *idx += 1;
            raw.get(*idx)
                .cloned()
                .ok_or_else(|| format!("missing value for {flag}"))
        };
        match arg {
            "--out" => out = Some(PathBuf::from(next(&mut i, "--out")?)),
            "--width" => width = next(&mut i, "--width")?.parse().map_err(|e| format!("bad --width: {e}"))?,
            "--height" => height = next(&mut i, "--height")?.parse().map_err(|e| format!("bad --height: {e}"))?,
            "--seconds" => seconds_per_slide = next(&mut i, "--seconds")?.parse().map_err(|e| format!("bad --seconds: {e}"))?,
            "--timeline" => timeline = Some(next(&mut i, "--timeline")?.parse().map_err(|e| format!("bad --timeline: {e}"))?),
            "--split" => split = Some(next(&mut i, "--split")?.parse().map_err(|e| format!("bad --split: {e}"))?),
            "--steps" => steps = Some(next(&mut i, "--steps")?.parse().map_err(|e| format!("bad --steps: {e}"))?),
            "--font-dir" => fonts = Some(PathBuf::from(next(&mut i, "--font-dir")?)),
            "--lines" => lines = true,
            "--bench" => bench_frames = Some(next(&mut i, "--bench")?.parse().map_err(|e| format!("bad --bench: {e}"))?),
            other if !other.starts_with("--") && file.is_none() => file = Some(PathBuf::from(other)),
            other => return Err(format!("unknown argument: {other}")),
        }
        i += 1;
    }

    Ok(Args {
        file: file.ok_or("missing input <file>")?,
        out: out.ok_or("missing --out <folder>")?,
        width,
        height,
        seconds_per_slide,
        bench_frames,
        timeline,
        split,
        steps,
        fonts,
        lines,
    })
}

fn main() {
    if let Err(e) = run() {
        eprintln!("ppt-player-probe error: {e}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let args = parse_args()?;
    std::fs::create_dir_all(&args.out).map_err(|e| format!("create out dir: {e}"))?;

    // Fonts, once loaded, serve every later open in this process.
    if args.fonts.is_some() {
        open(&args)?;
    }

    if args.lines {
        return split::lines(&args.file);
    }

    if let Some(slide) = args.split {
        return split::run(&args.file, slide.saturating_sub(1), args.width, args.height);
    }

    if let Some(first) = args.steps {
        return steps::run(&args, first);
    }

    if let Some(slide_secs) = args.timeline {
        return write_timeline(&args, slide_secs);
    }

    let logical_cpus = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);

    // 1. Walk exact press sequence and verify cached == uncached on every slide and step.
    let (deck, press_sequence, cache_checks, model_load_ms) = check_presses_and_cache(&args.file, &args.out, args.width, args.height)?;
    let cache_mismatch_total: usize = cache_checks.iter().map(|c| c.diff_pixels).sum();
    let cache_faults =
        cache_checks.iter().filter(|c| c.max_diff > 2 || c.pixels_off_by_2 > MAX_PIXELS_OFF_BY_2).count();

    // 2. Fresh player for real-order 60 fps playback measurement (exercises next-slide prefetch).
    let mut player = open(&args)?;
    let total_wall_start = Instant::now();
    let total_cpu_start = process_cpu_secs();

    let mut slides_60fps = Vec::new();
    let mut wav_summary: Option<WavSummary> = None;
    let mut transitions = Vec::new();
    let mut peak_audio_memory_bytes = 0usize;
    let mut peak_gpu_memory_bytes = player.gpu_memory_bytes();

    let paced = args.bench_frames.is_none();
    let frames_per_slide = args
        .bench_frames
        .unwrap_or_else(|| (args.seconds_per_slide * TARGET_FPS).round().max(1.0) as usize);

    // Walk slides strictly in show order using next() so prefetched backdrops and 3D models are exercised.
    loop {
        let pos = player.position();
        if pos.ended {
            break;
        }
        let slide_idx = pos.slide;
        let slide_num = slide_idx + 1;
        let click_steps = pos.steps;
        let slide_has_3d = deck.slides.get(slide_idx).is_some_and(|s| s.has_3d);

        let slide_cpu_start = process_cpu_secs();

        // The slide's own clock starts after its transition.
        let lead = player.transition_secs();
        transitions.extend(play_transition(&mut player, &args, slide_num, paced));
        let slide_wall_start = Instant::now();

        // First picture immediately upon entering the slide.
        let t0 = Instant::now();
        let first_frame = player.render_frame(lead, args.width, args.height);
        let first_frame_ms = t0.elapsed().as_secs_f64() * 1000.0;
        peak_gpu_memory_bytes = peak_gpu_memory_bytes.max(player.gpu_memory_bytes());

        let mut prev_sig = sample_signature(&first_frame);
        let mut times_ms = Vec::with_capacity(frames_per_slide);
        times_ms.push(first_frame_ms);
        let mut distinct_frames = 1usize;

        // Capture key 3D pose snapshots in memory and encode PNGs after the timed 60 fps loop.
        let snap_targets: &[f64] = if slide_has_3d && paced {
            &[1.6, 3.3, 5.0, 6.6]
        } else {
            &[]
        };
        let mut snaps: Vec<(f64, ppt_player::FrameImage)> = Vec::new();
        let mut next_snap_idx = 0usize;
        // If the slide has click steps (e.g. Slide 2 video), fire them cleanly across the slide's
        // show window (on a 1-click slide, press immediately after the initial poster frame so the
        // video or animation runs for almost the entire 10 s measurement).
        let click_frames: Vec<usize> = if click_steps == 0 || frames_per_slide <= 1 {
            Vec::new()
        } else if click_steps == 1 {
            vec![1]
        } else {
            let spacing = (frames_per_slide / (click_steps + 1)).max(1);
            (1..=click_steps).map(|k| (k * spacing).min(frames_per_slide - 1)).collect()
        };
        let mut next_click_idx = 0usize;
        let mut step_origin_frame = 0usize;
        let mut mid_frame: Option<ppt_player::FrameImage> = None;

        for f in 1..frames_per_slide {
            if paced {
                let target = Duration::from_secs_f64(f as f64 / TARGET_FPS);
                let elapsed = slide_wall_start.elapsed();
                if target > elapsed {
                    std::thread::sleep(target - elapsed);
                }
            }
            if click_frames.get(next_click_idx).copied() == Some(f) {
                let _ = player.next();
                next_click_idx += 1;
                step_origin_frame = f;
            }
            let step_t = (f - step_origin_frame) as f64 / TARGET_FPS;
            let at = if next_click_idx == 0 { lead + step_t } else { step_t };
            let tf = Instant::now();
            let frame = player.render_frame(at, args.width, args.height);
            let dt_ms = tf.elapsed().as_secs_f64() * 1000.0;
            times_ms.push(dt_ms);
            peak_gpu_memory_bytes = peak_gpu_memory_bytes.max(player.gpu_memory_bytes());
            peak_audio_memory_bytes = peak_audio_memory_bytes.max(player.audio_memory_bytes());

            let sig = sample_signature(&frame);
            if sig != prev_sig {
                distinct_frames += 1;
                prev_sig = sig;
            }
            if mid_frame.is_none() && f == frames_per_slide / 2 {
                mid_frame = Some(frame.clone());
            }
            if let Some(&st) = snap_targets.get(next_snap_idx)
                && step_t + 0.001 >= st
            {
                snaps.push((st, frame));
                next_snap_idx += 1;
            }
        }

        let slide_wall_secs = slide_wall_start.elapsed().as_secs_f64().max(1e-6);
        let slide_cpu_pct = match (slide_cpu_start, process_cpu_secs()) {
            (Some(a), Some(b)) => Some(((b - a).max(0.0) / slide_wall_secs) * 100.0),
            _ => None,
        };

        if let Some(frame) = mid_frame {
            let png_name = format!("slide-{slide_num:02}-play-mid.png");
            let _ = std::fs::write(args.out.join(png_name), frame.to_png());
        }
        for (st, frame) in snaps {
            let ms = (st * 1000.0).round() as u32;
            let png_name = format!("slide-{slide_num:02}-t-{ms:04}ms.png");
            let _ = std::fs::write(args.out.join(png_name), frame.to_png());
        }

        // Capture a 10 s WAV sample on the first slide that produces non-silent audio.
        if wav_summary.is_none() && paced {
            // Sound is decoded a few seconds ahead of what is asked for.
            player.audio_at(0.0, 10.0, 48_000);
            std::thread::sleep(Duration::from_millis(500));
            let slice = player.audio_at(0.0, 10.0, 48_000);
            let level = rms(&slice.samples);
            if level > 1e-5 {
                let wav_name = format!("slide-{slide_num:02}-audio.wav");
                let wav_bytes = encode_wav_i16(&slice.samples, slice.channels, slice.sample_rate);
                std::fs::write(args.out.join(&wav_name), &wav_bytes)
                    .map_err(|e| format!("write wav: {e}"))?;
                wav_summary = Some(WavSummary {
                    file: wav_name,
                    slide: slide_num,
                    duration_secs: 10.0,
                    sample_rate: slice.sample_rate,
                    channels: slice.channels,
                    rms: level,
                });
            }
        }

        let mut sorted = times_ms.clone();
        sorted.sort_by(|a, b| a.total_cmp(b));
        let min_ms = sorted[0];
        let max_ms = sorted[sorted.len() - 1];
        let median_ms = sorted[sorted.len() / 2];
        let p95_idx = ((sorted.len() as f64 * 0.95).ceil() as usize)
            .saturating_sub(1)
            .min(sorted.len() - 1);
        let p95_ms = sorted[p95_idx];
        let over_16_7ms = times_ms.iter().filter(|&&t| t > 16.7).count();
        let over_33_3ms = times_ms.iter().filter(|&&t| t > 33.3).count();

        slides_60fps.push(SlidePlaybackStats {
            slide: slide_num,
            first_frame_ms,
            frames: times_ms.len(),
            show_secs: times_ms.len() as f64 / TARGET_FPS,
            wall_secs: slide_wall_secs,
            min_ms,
            median_ms,
            p95_ms,
            max_ms,
            over_16_7ms,
            over_33_3ms,
            distinct_frames,
            cpu_pct_one_core: slide_cpu_pct,
            cpu_pct_all_cores: slide_cpu_pct.map(|c| c / logical_cpus as f64),
        });

        // Advance past any remaining clicks on this slide to enter the next slide.
        loop {
            let outcome = player.next();
            match outcome {
                StepOutcome::Slide(_) | StepOutcome::End | StepOutcome::Exit | StepOutcome::None => break,
                _ => {}
            }
        }
        if player.position().ended || player.position().slide == slide_idx {
            break;
        }
    }

    let total_wall = total_wall_start.elapsed().as_secs_f64().max(1e-6);
    let total_cpu_pct = match (total_cpu_start, process_cpu_secs()) {
        (Some(a), Some(b)) => Some(((b - a).max(0.0) / total_wall) * 100.0),
        _ => None,
    };
    let rss = peak_rss_bytes();

    let report = ProbeReport {
        file_name: args
            .file
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        os: std::env::consts::OS.into(),
        logical_cpus,
        gpu: player.gpu_info().cloned(),
        width: args.width,
        height: args.height,
        deck,
        press_sequence,
        cache_checks,
        cache_mismatch_total,
        model_load_ms,
        slides_60fps,
        transitions,
        peak_audio_memory_bytes,
        wav: wav_summary,
        total_cpu_pct_one_core: total_cpu_pct,
        total_cpu_pct_all_cores: total_cpu_pct.map(|c| c / logical_cpus as f64),
        peak_rss_bytes: rss,
        peak_rss_mb: rss.map(|b| b as f64 / (1024.0 * 1024.0)),
        peak_gpu_memory_bytes,
        peak_gpu_memory_mb: peak_gpu_memory_bytes as f64 / (1024.0 * 1024.0),
    };

    let json = serde_json::to_string_pretty(&report).map_err(|e| format!("serialize report: {e}"))?;
    std::fs::write(args.out.join("report.json"), json).map_err(|e| format!("write report: {e}"))?;

    if cache_faults > 0 {
        return Err(format!("cache mismatch: {cache_faults} pictures over the limit"));
    }
    Ok(())
}

fn check_presses_and_cache(
    file: &Path,
    out_dir: &Path,
    width: u32,
    height: u32,
) -> Result<(DeckReport, Vec<String>, Vec<CacheCheck>, f64), String> {
    let mut player = Player::open(file).map_err(|e| e.to_string())?;
    let mut model_load_ms = 0.0f64;
    let deck = player.report();
    let mut presses = Vec::new();
    let mut checks = Vec::new();

    let pos0 = player.position();
    if !pos0.ended {
        presses.push(format!("slide {}", pos0.slide + 1));
    }

    let mut step_counter = 0usize;
    let max_presses = player.slide_count().saturating_mul(50).max(20);
    for _ in 0..max_presses {
        let pos = player.position();
        if pos.ended {
            break;
        }
        let slide_num = pos.slide + 1;
        // Both renders and the step PNG must see the live model, not the still picture.
        let load = Instant::now();
        player.finish_loading();
        model_load_ms = model_load_ms.max(load.elapsed().as_secs_f64() * 1000.0);
        let sample_times: &[f64] = if pos.playing_step { &[0.0, 0.25] } else { &[0.0] };
        for &t in sample_times {
            // Past a transition: the slide itself is checked.
            let at = t + player.transition_secs();
            let cached = player.render_frame(at, width, height);
            let uncached = player.render_frame_uncached(at, width, height);
            let diffs = pixel_diffs(&cached.to_straight_rgba(), &uncached.to_straight_rgba());
            checks.push(CacheCheck {
                slide: slide_num,
                step: step_counter,
                time_secs: t,
                diff_pixels: diffs.iter().filter(|&&d| d > 0).count(),
                max_diff: diffs.iter().copied().max().unwrap_or(0),
                pixels_off_by_2: diffs.iter().filter(|&&d| d >= 2).count(),
            });
            if t == 0.0 {
                let png_name = format!("slide-{slide_num:02}-step-{step_counter:02}.png");
                std::fs::write(out_dir.join(png_name), cached.to_png())
                    .map_err(|e| format!("write png: {e}"))?;
            }
        }

        match player.next() {
            StepOutcome::Slide(s) => {
                step_counter = 0;
                presses.push(format!("slide {}", s + 1));
            }
            StepOutcome::PlayStep(_) => {
                step_counter += 1;
                presses.push(format!("step {step_counter} (slide {slide_num})"));
            }
            StepOutcome::End => {
                presses.push("end".into());
                break;
            }
            StepOutcome::Exit | StepOutcome::None => break,
            StepOutcome::FinishStep(_) | StepOutcome::StepBack(_) => {}
        }
    }

    Ok((deck, presses, checks, model_load_ms))
}

fn sample_signature(frame: &ppt_player::FrameImage) -> Vec<[u8; 4]> {
    let mut sig = Vec::with_capacity(144);
    for gy in 0..9u32 {
        let y = (frame.height * (2 * gy + 1)) / 18;
        for gx in 0..16u32 {
            let x = (frame.width * (2 * gx + 1)) / 32;
            sig.push(frame.pixel(x.min(frame.width.saturating_sub(1)), y.min(frame.height.saturating_sub(1))));
        }
    }
    sig
}

/// The largest channel difference of each pixel.
fn pixel_diffs(a: &[u8], b: &[u8]) -> Vec<u8> {
    a.chunks_exact(4)
        .zip(b.chunks_exact(4))
        .map(|(pa, pb)| pa.iter().zip(pb).map(|(a, b)| a.abs_diff(*b)).max().unwrap_or(0))
        .collect()
}

fn rms(samples: &[f32]) -> f64 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum: f64 = samples.iter().map(|&s| (s as f64) * (s as f64)).sum();
    (sum / samples.len() as f64).sqrt()
}

fn encode_wav_i16(samples: &[f32], channels: u16, sample_rate: u32) -> Vec<u8> {
    let ch = channels.max(1);
    let rate = sample_rate.max(1);
    let data_bytes = (samples.len() * 2) as u32;
    let riff_size = 36u32.saturating_add(data_bytes);
    let byte_rate = rate.saturating_mul(ch as u32).saturating_mul(2);
    let block_align = ch * 2;

    let mut out = Vec::with_capacity(44 + samples.len() * 2);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_size.to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&ch.to_le_bytes());
    out.extend_from_slice(&rate.to_le_bytes());
    out.extend_from_slice(&byte_rate.to_le_bytes());
    out.extend_from_slice(&block_align.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());

    for &s in samples {
        let clamped = if s.is_finite() { s.clamp(-1.0, 1.0) } else { 0.0 };
        let v = (clamped * 32767.0).round() as i16;
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

#[cfg(unix)]
#[repr(C)]
struct TimeVal {
    tv_sec: i64,
    #[cfg(target_os = "macos")]
    tv_usec: i32,
    #[cfg(target_os = "macos")]
    _pad: i32,
    #[cfg(not(target_os = "macos"))]
    tv_usec: i64,
}

#[cfg(unix)]
#[repr(C)]
struct Rusage {
    ru_utime: TimeVal,
    ru_stime: TimeVal,
    ru_maxrss: i64,
    _rest: [i64; 13],
}

#[cfg(unix)]
fn get_rusage() -> Option<Rusage> {
    unsafe extern "C" {
        fn getrusage(who: i32, usage: *mut Rusage) -> i32;
    }
    let mut ru = std::mem::MaybeUninit::<Rusage>::zeroed();
    // SAFETY: RUSAGE_SELF = 0; `ru` is valid stack storage for POSIX `rusage`.
    let rc = unsafe { getrusage(0, ru.as_mut_ptr()) };
    if rc == 0 {
        // SAFETY: `getrusage` succeeded and populated `ru`.
        Some(unsafe { ru.assume_init() })
    } else {
        None
    }
}

#[cfg(unix)]
fn process_cpu_secs() -> Option<f64> {
    let ru = get_rusage()?;
    let u = ru.ru_utime.tv_sec as f64 + ru.ru_utime.tv_usec as f64 * 1e-6;
    let s = ru.ru_stime.tv_sec as f64 + ru.ru_stime.tv_usec as f64 * 1e-6;
    Some(u + s)
}

#[cfg(unix)]
fn peak_rss_bytes() -> Option<u64> {
    let ru = get_rusage()?;
    let raw = u64::try_from(ru.ru_maxrss).ok()?;
    #[cfg(target_os = "macos")]
    return Some(raw);
    #[cfg(not(target_os = "macos"))]
    return Some(raw.saturating_mul(1024));
}

#[cfg(windows)]
fn process_cpu_secs() -> Option<f64> {
    #[repr(C)]
    #[derive(Default)]
    struct FileTime {
        low: u32,
        high: u32,
    }
    impl FileTime {
        fn secs(&self) -> f64 {
            let ticks = ((self.high as u64) << 32) | (self.low as u64);
            ticks as f64 / 10_000_000.0
        }
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentProcess() -> *mut std::ffi::c_void;
        fn GetProcessTimes(
            process: *mut std::ffi::c_void,
            creation: *mut FileTime,
            exit: *mut FileTime,
            kernel: *mut FileTime,
            user: *mut FileTime,
        ) -> i32;
    }
    let (mut c, mut e, mut k, mut u) = (
        FileTime::default(),
        FileTime::default(),
        FileTime::default(),
        FileTime::default(),
    );
    // SAFETY: Win32 API with valid stack pointers.
    let ok = unsafe { GetProcessTimes(GetCurrentProcess(), &mut c, &mut e, &mut k, &mut u) };
    (ok != 0).then(|| k.secs() + u.secs())
}

#[cfg(windows)]
fn peak_rss_bytes() -> Option<u64> {
    #[repr(C)]
    #[allow(non_snake_case)]
    struct ProcessMemoryCounters {
        cb: u32,
        PageFaultCount: u32,
        PeakWorkingSetSize: usize,
        WorkingSetSize: usize,
        QuotaPeakPagedPoolUsage: usize,
        QuotaPagedPoolUsage: usize,
        QuotaPeakNonPagedPoolUsage: usize,
        QuotaNonPagedPoolUsage: usize,
        PagefileUsage: usize,
        PeakPagefileUsage: usize,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentProcess() -> *mut std::ffi::c_void;
        fn K32GetProcessMemoryInfo(
            process: *mut std::ffi::c_void,
            counters: *mut ProcessMemoryCounters,
            cb: u32,
        ) -> i32;
    }
    let mut counters = ProcessMemoryCounters {
        cb: std::mem::size_of::<ProcessMemoryCounters>() as u32,
        PageFaultCount: 0,
        PeakWorkingSetSize: 0,
        WorkingSetSize: 0,
        QuotaPeakPagedPoolUsage: 0,
        QuotaPagedPoolUsage: 0,
        QuotaPeakNonPagedPoolUsage: 0,
        QuotaNonPagedPoolUsage: 0,
        PagefileUsage: 0,
        PeakPagefileUsage: 0,
    };
    // SAFETY: Win32 API with valid stack-allocated struct of matching `cb` size.
    let ok = unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut counters, counters.cb) };
    (ok != 0).then_some(counters.PeakWorkingSetSize as u64)
}
