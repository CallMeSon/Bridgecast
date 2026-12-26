//! Headless diagnostic probe for `ppt-player`.
//!
//! Renders every slide and click step to PNG, writes a WAV slice of active media, tests interactive
//! video pause/resume, benchmarks 1920x1080 frame times, and writes one JSON report.
//! No window, no audio playback, no network.

use std::path::{Path, PathBuf};
use std::time::Instant;

use ppt_player::{DeckReport, MediaPlayState, Player, StepOutcome, TextBlockLines, encode_wav_i16, peak_rss_bytes};
use serde::Serialize;

struct Args {
    file: PathBuf,
    out: PathBuf,
    width: u32,
    height: u32,
    times: Vec<f64>,
    wav_start: f64,
    wav_dur: f64,
    bench_runs: usize,
    without_fonts: Vec<String>,
    replace_fonts: Vec<(String, String)>,
}

#[derive(Serialize)]
struct ProbeReport {
    file_name: String,
    width: u32,
    height: u32,
    deck: DeckReport,
    text_lines: Vec<SlideTextLines>,
    captured_frames: Vec<CapturedFrame>,
    video_check: Option<VideoInteractionCheck>,
    wav: Option<WavSummary>,
    benchmarks: Vec<SlideBenchmark>,
    peak_rss_bytes: Option<u64>,
    peak_rss_mb: Option<f64>,
}

#[derive(Serialize)]
struct SlideTextLines {
    slide: usize,
    blocks: Vec<TextBlockLines>,
}

#[derive(Serialize)]
struct CapturedFrame {
    file: String,
    slide: usize,
    step: usize,
    time_secs: f64,
    render_ms: f64,
}

#[derive(Serialize)]
struct VideoInteractionCheck {
    slide: usize,
    shape_id: u32,
    state_before_click: String,
    state_after_click: String,
    state_after_pause: String,
    state_after_resume: String,
    pause_hold_diff_pixels: usize,
    resume_advance_diff_pixels: usize,
    paused_audio_rms: f64,
    playing_audio_rms: f64,
}

#[derive(Serialize)]
struct WavSummary {
    file: String,
    slide: usize,
    start_secs: f64,
    duration_secs: f64,
    sample_rate: u32,
    channels: u16,
    rms: f64,
}

#[derive(Serialize)]
struct SlideBenchmark {
    slide: usize,
    kind: String,
    runs: usize,
    min_ms: f64,
    median_ms: f64,
    p95_ms: f64,
    max_ms: f64,
    runs_ms: Vec<f64>,
}

fn parse_args() -> Result<Args, String> {
    let raw: Vec<String> = std::env::args().skip(1).collect();
    if raw.is_empty() {
        return Err("usage: ppt-player-probe <file> --out <folder> [options]".into());
    }
    let mut file: Option<PathBuf> = None;
    let mut out: Option<PathBuf> = None;
    let mut width = 1920u32;
    let mut height = 1080u32;
    let mut times = vec![0.0, 1.0, 5.0, 60.0, 170.0];
    let mut wav_start = 0.0f64;
    let mut wav_dur = 10.0f64;
    let mut bench_runs = 15usize;
    let mut without_fonts = Vec::new();
    let mut replace_fonts = Vec::new();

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
            "--times" => {
                let s = next(&mut i, "--times")?;
                times = s
                    .split(',')
                    .filter(|p| !p.trim().is_empty())
                    .map(|p| p.trim().parse::<f64>().map_err(|e| format!("bad time '{p}': {e}")))
                    .collect::<Result<Vec<_>, _>>()?;
            }
            "--wav-start" => wav_start = next(&mut i, "--wav-start")?.parse().map_err(|e| format!("bad --wav-start: {e}"))?,
            "--wav-dur" => wav_dur = next(&mut i, "--wav-dur")?.parse().map_err(|e| format!("bad --wav-dur: {e}"))?,
            "--bench" => bench_runs = next(&mut i, "--bench")?.parse().map_err(|e| format!("bad --bench: {e}"))?,
            "--without-font" => without_fonts.push(next(&mut i, "--without-font")?),
            "--replace-font" => {
                let spec = next(&mut i, "--replace-font")?;
                let (from, to) = spec
                    .split_once('=')
                    .ok_or_else(|| format!("--replace-font expects From=To, got '{spec}'"))?;
                replace_fonts.push((from.to_string(), to.to_string()));
            }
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
        times,
        wav_start,
        wav_dur,
        bench_runs,
        without_fonts,
        replace_fonts,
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

    let mut player = Player::open(&args.file).map_err(|e| e.to_string())?;
    for fam in &args.without_fonts {
        player.replace_font_family(fam, "__MissingFont__");
    }
    for (from, to) in &args.replace_fonts {
        player.replace_font_family(from, to);
    }

    let deck = player.report();
    let slide_count = player.slide_count();
    let text_lines: Vec<SlideTextLines> = (0..slide_count)
        .map(|i| SlideTextLines { slide: i + 1, blocks: player.slide_text_lines(i) })
        .collect();

    let mut captured_frames = Vec::new();
    let mut video_check: Option<VideoInteractionCheck> = None;
    let mut wav_summary: Option<WavSummary> = None;

    for slide_idx in 0..slide_count {
        player.goto(slide_idx);
        let slide_num = slide_idx + 1;
        let media_ids = player.media_shapes_on_slide();
        let state_before = media_ids.first().map(|&id| format_media_state(player.media_state(id)));

        // Step 0 (entry state before any click).
        capture_one(
            &mut player,
            &args.out,
            slide_num,
            0,
            0.0,
            args.width,
            args.height,
            &mut captured_frames,
        )?;

        let steps = player.position().steps;
        let mut click_num = 0usize;
        while click_num < steps {
            let outcome = player.next();
            if matches!(outcome, StepOutcome::Slide(_) | StepOutcome::End | StepOutcome::Exit) {
                break;
            }
            click_num += 1;

            let has_active_media = media_ids.iter().any(|&id| player.media_state(id).is_some());
            let sample_times: Vec<f64> = if has_active_media {
                args.times.clone()
            } else {
                vec![0.0, 0.25, 0.5, 1.0]
            };

            for &t in &sample_times {
                capture_one(
                    &mut player,
                    &args.out,
                    slide_num,
                    click_num,
                    t,
                    args.width,
                    args.height,
                    &mut captured_frames,
                )?;
            }

            // Exercise video WAV export + click-pause + click-resume once on the first active media slide.
            if has_active_media && wav_summary.is_none() {
                let slice = player.audio_at(args.wav_start, args.wav_dur, 48_000);
                let wav_bytes = encode_wav_i16(&slice.samples, slice.channels, slice.sample_rate);
                let wav_name = format!("slide-{slide_num:02}-audio.wav");
                std::fs::write(args.out.join(&wav_name), &wav_bytes)
                    .map_err(|e| format!("write wav: {e}"))?;
                let playing_rms = rms(&slice.samples);
                wav_summary = Some(WavSummary {
                    file: wav_name,
                    slide: slide_num,
                    start_secs: args.wav_start,
                    duration_secs: args.wav_dur,
                    sample_rate: slice.sample_rate,
                    channels: slice.channels,
                    rms: playing_rms,
                });

                if let Some(&vid_id) = media_ids.first() {
                    let state_after_click = format_media_state(player.media_state(vid_id));
                    // Pause at t=5.0 s, verify frame stays identical at t=8.0 s and audio is silent.
                    player.click_shape(vid_id, 5.0);
                    let state_after_pause = format_media_state(player.media_state(vid_id));
                    let f_pause_5 = player.render_frame(5.0, args.width, args.height);
                    let f_pause_8 = player.render_frame(8.0, args.width, args.height);
                    std::fs::write(
                        args.out.join(format!("slide-{slide_num:02}-pause-t5.png")),
                        f_pause_5.to_png(),
                    )
                    .map_err(|e| format!("write pause png: {e}"))?;
                    std::fs::write(
                        args.out.join(format!("slide-{slide_num:02}-pause-t8.png")),
                        f_pause_8.to_png(),
                    )
                    .map_err(|e| format!("write pause png: {e}"))?;
                    let pause_diff = diff_pixels(&f_pause_5.to_straight_rgba(), &f_pause_8.to_straight_rgba());
                    let paused_audio = player.audio_at(5.5, 1.0, 48_000);

                    // Resume at t=8.0 s, check frame at t=10.0 s (media_t = 7.0 s).
                    player.click_shape(vid_id, 8.0);
                    let state_after_resume = format_media_state(player.media_state(vid_id));
                    let f_resume_10 = player.render_frame(10.0, args.width, args.height);
                    std::fs::write(
                        args.out.join(format!("slide-{slide_num:02}-resume-t10.png")),
                        f_resume_10.to_png(),
                    )
                    .map_err(|e| format!("write resume png: {e}"))?;
                    let resume_diff = diff_pixels(&f_pause_5.to_straight_rgba(), &f_resume_10.to_straight_rgba());

                    video_check = Some(VideoInteractionCheck {
                        slide: slide_num,
                        shape_id: vid_id,
                        state_before_click: state_before.clone().unwrap_or_else(|| "none".into()),
                        state_after_click,
                        state_after_pause,
                        state_after_resume,
                        pause_hold_diff_pixels: pause_diff,
                        resume_advance_diff_pixels: resume_diff,
                        paused_audio_rms: rms(&paused_audio.samples),
                        playing_audio_rms: playing_rms,
                    });
                }
            }
        }
    }

    // Per-slide render benchmarks at target size.
    let mut benchmarks = Vec::new();
    if args.bench_runs > 0 {
        for slide_idx in 0..slide_count {
            player.goto(slide_idx);
            let media_ids = player.media_shapes_on_slide();
            let has_media = !media_ids.is_empty();
            let has_anim = deck.slides.get(slide_idx).is_some_and(|s| !s.animations.is_empty());
            if has_media || has_anim {
                let _ = player.next();
            }
            let kind = if has_media {
                "video"
            } else if has_anim {
                "animation"
            } else {
                "text_static"
            };
            // Warm up one frame so cold font/decoder init is separate from steady-state frame time.
            let _ = player.render_frame(0.0, args.width, args.height);
            let mut runs_ms = Vec::with_capacity(args.bench_runs);
            for k in 0..args.bench_runs {
                let t = (k as f64 + 1.0) / 30.0;
                let t0 = Instant::now();
                let _ = player.render_frame(t, args.width, args.height);
                runs_ms.push(t0.elapsed().as_secs_f64() * 1000.0);
            }
            let mut sorted = runs_ms.clone();
            sorted.sort_by(|a, b| a.total_cmp(b));
            let min_ms = sorted[0];
            let max_ms = sorted[sorted.len() - 1];
            let median_ms = sorted[sorted.len() / 2];
            let p95_idx = ((sorted.len() as f64 * 0.95).ceil() as usize).saturating_sub(1).min(sorted.len() - 1);
            let p95_ms = sorted[p95_idx];
            benchmarks.push(SlideBenchmark {
                slide: slide_idx + 1,
                kind: kind.into(),
                runs: args.bench_runs,
                min_ms,
                median_ms,
                p95_ms,
                max_ms,
                runs_ms,
            });
        }
    }

    let rss = peak_rss_bytes();
    let report = ProbeReport {
        file_name: args
            .file
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        width: args.width,
        height: args.height,
        deck,
        text_lines,
        captured_frames,
        video_check,
        wav: wav_summary,
        benchmarks,
        peak_rss_bytes: rss,
        peak_rss_mb: rss.map(|b| b as f64 / (1024.0 * 1024.0)),
    };

    let json = serde_json::to_string_pretty(&report).map_err(|e| format!("serialize report: {e}"))?;
    std::fs::write(args.out.join("report.json"), json).map_err(|e| format!("write report: {e}"))?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn capture_one(
    player: &mut Player,
    out_dir: &Path,
    slide_num: usize,
    step_num: usize,
    time_secs: f64,
    width: u32,
    height: u32,
    captured: &mut Vec<CapturedFrame>,
) -> Result<(), String> {
    let t0 = Instant::now();
    let frame = player.render_frame(time_secs, width, height);
    let render_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let t_label = if (time_secs - time_secs.round()).abs() < 1e-6 {
        format!("{}", time_secs.round() as i64)
    } else {
        format!("{time_secs:.2}").replace('.', "_")
    };
    let name = format!("slide-{slide_num:02}-step-{step_num:02}-t{t_label}.png");
    std::fs::write(out_dir.join(&name), frame.to_png()).map_err(|e| format!("write {name}: {e}"))?;
    captured.push(CapturedFrame {
        file: name,
        slide: slide_num,
        step: step_num,
        time_secs,
        render_ms,
    });
    Ok(())
}

fn format_media_state(st: Option<MediaPlayState>) -> String {
    match st {
        None | Some(MediaPlayState::Stopped) => "stopped".into(),
        Some(MediaPlayState::Playing { media_t }) => format!("playing({media_t:.2}s)"),
        Some(MediaPlayState::Paused { media_t }) => format!("paused({media_t:.2}s)"),
    }
}

fn diff_pixels(a: &[u8], b: &[u8]) -> usize {
    a.chunks_exact(4)
        .zip(b.chunks_exact(4))
        .filter(|(pa, pb)| pa != pb)
        .count()
}

fn rms(samples: &[f32]) -> f64 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum: f64 = samples.iter().map(|&s| (s as f64) * (s as f64)).sum();
    (sum / samples.len() as f64).sqrt()
}
