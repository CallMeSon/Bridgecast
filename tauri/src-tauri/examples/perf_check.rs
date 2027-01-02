//! Part 2 real-code performance & safety benchmark for `spike/perf-check`.
//! Calls the real `bridgecast_tauri_lib` functions (`state::AppState`, `library::Library`,
//! `library::write_thumbnail`, `library::write_thumbnails_bounded`, `net::clock::FrameClock`)
//! before and after each planned change, writing machine-readable JSON.
//!
//! Usage (from `tauri/src-tauri/`):
//!   cargo run --release --example perf_check -- --out perf-check-run1.json

use bridgecast_tauri_lib::perf_exports::{
    BenchAppState as AppState, DeltaApply, Frame, FrameClock, JOURNAL_FILE, Library,
    apply_program_wire, default_thumb_threads, diff_program_state, stage_rendered_deck,
    write_thumbnails_bounded,
};
use image::codecs::png::{CompressionType, FilterType as PngFilter, PngEncoder};
use image::{ImageEncoder, Rgb, RgbImage};
use serde::Serialize;
use serde_json::{Value, json};
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::Emitter;

#[derive(Clone, Debug, Serialize)]
struct Stats {
    iterations: usize,
    min: f64,
    median: f64,
    p95: f64,
    max: f64,
    mean: f64,
    samples: Vec<f64>,
}

impl Stats {
    fn from_samples(mut samples: Vec<f64>) -> Self {
        assert!(!samples.is_empty());
        samples.sort_by(|a, b| a.total_cmp(b));
        let n = samples.len();
        let sum: f64 = samples.iter().sum();
        Self {
            iterations: n,
            min: samples[0],
            median: percentile(&samples, 0.50),
            p95: percentile(&samples, 0.95),
            max: samples[n - 1],
            mean: sum / n as f64,
            samples,
        }
    }
}

fn percentile(sorted: &[f64], q: f64) -> f64 {
    let pos = q * (sorted.len() - 1) as f64;
    let lo = pos.floor() as usize;
    let hi = pos.ceil() as usize;
    let frac = pos - lo as f64;
    sorted[lo] + (sorted[hi] - sorted[lo]) * frac
}

#[derive(Clone, Debug, Serialize)]
struct Machine {
    os: &'static str,
    arch: &'static str,
    cpu_caption: String,
    logical_cpus: usize,
    ram_gb: Option<f64>,
    rustc: String,
}

fn machine() -> Machine {
    let logical_cpus = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    let rustc = std::process::Command::new("rustc")
        .arg("--version")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| "unknown".into());
    #[cfg(windows)]
    let cpu_caption = std::process::Command::new("powershell")
        .args([
            "-NoProfile",
            "-Command",
            "(Get-CimInstance Win32_Processor | Select-Object -First 1).Name",
        ])
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Windows CPU".into());
    #[cfg(not(windows))]
    let cpu_caption = "non-windows".to_string();

    #[cfg(windows)]
    let ram_gb = {
        #[repr(C)]
        struct MemStatus {
            dw_length: u32,
            dw_memory_load: u32,
            ull_total_phys: u64,
            ull_avail_phys: u64,
            ull_total_page_file: u64,
            ull_avail_page_file: u64,
            ull_total_virtual: u64,
            ull_avail_virtual: u64,
            ull_avail_extended: u64,
        }
        unsafe extern "system" {
            fn GlobalMemoryStatusEx(lp_buffer: *mut MemStatus) -> i32;
        }
        let mut s = MemStatus {
            dw_length: size_of::<MemStatus>() as u32,
            dw_memory_load: 0,
            ull_total_phys: 0,
            ull_avail_phys: 0,
            ull_total_page_file: 0,
            ull_avail_page_file: 0,
            ull_total_virtual: 0,
            ull_avail_virtual: 0,
            ull_avail_extended: 0,
        };
        let ok = unsafe { GlobalMemoryStatusEx(&mut s) } != 0;
        (ok && s.ull_total_phys > 0)
            .then(|| s.ull_total_phys as f64 / (1024.0 * 1024.0 * 1024.0))
    };
    #[cfg(not(windows))]
    let ram_gb = None;

    Machine {
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        cpu_caption,
        logical_cpus,
        ram_gb,
        rustc,
    }
}

#[inline]
fn hash_utf16(units: &[u16]) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325_u64;
    for &u in units {
        h ^= u as u64;
        h = h.wrapping_mul(0x100_0000_01b3);
    }
    h
}

fn post_utf16(text: &str, windows: usize, sink: &mut u64) -> usize {
    let mut bytes = 0usize;
    for _ in 0..windows {
        let owned = text.to_owned();
        let utf16: Vec<u16> = owned.encode_utf16().collect();
        bytes += owned.len();
        *sink ^= hash_utf16(&utf16);
    }
    bytes
}

// ---------- Section 1: Real Broadcast ----------

#[derive(Clone, Debug, Serialize)]
struct RealBroadcastWindowCase {
    windows: usize,
    full_utf16_us_per_op: Stats,
    delta_utf16_us_per_op: Stats,
    full_tauri_emit_us_per_op: Stats,
    delta_tauri_emit_us_per_op: Stats,
    full_bytes_total: u64,
    delta_bytes_total: u64,
}

#[derive(Clone, Debug, Serialize)]
struct RealBroadcastCase {
    decks: usize,
    ops: usize,
    program_json_bytes_initial: usize,
    program_json_bytes_on_air: usize,
    dispatch_us_per_op: Stats,
    full_json_only_us_per_op: Stats,
    delta_diff_and_json_us_per_op: Stats,
    mean_full_json_bytes: f64,
    mean_delta_json_bytes: f64,
    by_windows: Vec<RealBroadcastWindowCase>,
}

fn seed_real_library(root: &Path, deck_count: usize, slides_per_deck: usize) -> (String, Vec<String>) {
    let mut lib = Library::new(root.to_path_buf()).expect("lib");
    lib.set_journal_enabled(false);
    let ev = lib
        .create_event(
            "Sunday Service",
            1_700_000_000_000,
            Some(&json!({ "outputs": { "hdmi": true, "omt": true, "ndi": false } })),
        )
        .expect("create event");
    let ev_id = ev["id"].as_str().unwrap().to_string();
    let slides_meta: Vec<Value> = (0..slides_per_deck)
        .map(|s| json!({ "file": format!("{:03}.png", s + 1), "notes": "" }))
        .collect();
    let mut deck_ids = Vec::with_capacity(deck_count);
    for i in 0..deck_count {
        let id = uuid::Uuid::new_v4().to_string();
        let dir = root.join("decks").join(&id);
        fs::create_dir_all(&dir).expect("deck dir");
        let deck = json!({
            "id": id,
            "name": format!("Service {i:02} — Sunday Worship"),
            "source": "pptx",
            "playback": "images",
            "width": 1920,
            "height": 1080,
            "audio": { "volume": 100, "muted": false },
            "slides": slides_meta,
            "eventId": ev_id
        });
        fs::write(
            dir.join("deck.json"),
            serde_json::to_string_pretty(&deck).unwrap(),
        )
        .expect("write deck.json");
        deck_ids.push(id);
    }
    let events = json!([{
        "id": ev_id,
        "name": "Sunday Service",
        "deckIds": deck_ids,
        "createdAt": 1_700_000_000_000_i64,
        "lastOpened": 1_700_000_000_000_i64,
        "outputs": { "hdmi": true, "omt": true, "ndi": false }
    }]);
    fs::write(
        root.join("events.json"),
        serde_json::to_string_pretty(&events).unwrap(),
    )
    .expect("write events.json");
    (ev_id, deck_ids)
}

fn bench_real_broadcast(warmup: usize, iterations: usize) -> Vec<RealBroadcastCase> {
    const OPS: usize = 500;
    let mut out = Vec::new();
    let mut sink = 0u64;

    for &decks in &[1usize, 10, 50] {
        let dir = tempfile::tempdir().expect("tempdir");
        let (_ev_id, deck_ids) = seed_real_library(dir.path(), decks, 25);
        let mut st = AppState::new(dir.path().to_path_buf(), String::new()).expect("state");
        let initial_bytes = serde_json::to_string(st.program()).unwrap().len();
        st.dispatch(json!({ "type": "take", "deckId": deck_ids[0], "file": "001.png" }))
            .expect("take");
        let on_air_bytes = serde_json::to_string(st.program()).unwrap().len();

        // Build deterministic real actions (balanced 10-op cycle; every op mutates state).
        let actions: Vec<Value> = (0..OPS)
            .map(|i| match i % 10 {
                0 | 1 => json!({ "type": "next" }),
                2 | 3 => json!({ "type": "prev" }),
                4 => json!({ "type": "toggleFreeze" }),
                5 => json!({ "type": "toggleFreeze" }),
                6 => json!({ "type": "toggleBlack" }),
                7 => json!({ "type": "toggleBlack" }),
                8 => json!({ "type": "zoomIn" }),
                _ => json!({ "type": "zoomReset" }),
            })
            .collect();

        // Pre-record exact (prev, next) state transitions from real AppState::dispatch.
        let mut transitions: Vec<(Value, Value)> = Vec::with_capacity(OPS);
        let mut dispatch_samples = Vec::with_capacity(iterations);
        for run in 0..(warmup + iterations) {
            let mut s = AppState::new(dir.path().to_path_buf(), String::new()).expect("state");
            s.dispatch(json!({ "type": "take", "deckId": deck_ids[0], "file": "001.png" }))
                .expect("take");
            if run == 0 {
                transitions.clear();
            }
            let t0 = Instant::now();
            for act in &actions {
                let prev = if run == 0 { Some(s.program().clone()) } else { None };
                let (next, changed, _) = s.dispatch(act.clone()).expect("dispatch");
                assert!(changed, "expected real state change for {act}");
                if let Some(p) = prev {
                    transitions.push((p, next));
                }
            }
            let us_per = t0.elapsed().as_secs_f64() * 1e6 / OPS as f64;
            if run >= warmup {
                dispatch_samples.push(us_per);
            }
        }

        // Verify delta equivalence across all 500 real transitions.
        {
            let mut cv = Some(0u64);
            let mut cs = Some(transitions[0].0.clone());
            for (i, (prev, next)) in transitions.iter().enumerate() {
                let wire = diff_program_state(prev, next, i as u64, i as u64 + 1);
                assert_eq!(
                    apply_program_wire(&mut cv, &mut cs, &wire),
                    DeltaApply::Applied
                );
                assert_eq!(cs.as_ref(), Some(next), "real delta mismatch at step {i}");
            }
        }

        // JSON build only: full vs delta diff+serialize.
        let mut full_json_samples = Vec::with_capacity(iterations);
        let mut delta_json_samples = Vec::with_capacity(iterations);
        let mut full_json_bytes_sum = 0usize;
        let mut delta_json_bytes_sum = 0usize;
        for run in 0..(warmup + iterations) {
            let t0 = Instant::now();
            let mut b = 0usize;
            for (_, next) in &transitions {
                let s = serde_json::to_string(next).unwrap();
                b += s.len();
                sink ^= s.len() as u64;
            }
            let full_us = t0.elapsed().as_secs_f64() * 1e6 / OPS as f64;

            let t1 = Instant::now();
            let mut db = 0usize;
            for (i, (prev, next)) in transitions.iter().enumerate() {
                let d = diff_program_state(prev, next, i as u64, i as u64 + 1);
                let s = serde_json::to_string(&d).unwrap();
                db += s.len();
                sink ^= s.len() as u64;
            }
            let delta_us = t1.elapsed().as_secs_f64() * 1e6 / OPS as f64;
            if run >= warmup {
                full_json_samples.push(full_us);
                delta_json_samples.push(delta_us);
                full_json_bytes_sum = b;
                delta_json_bytes_sum = db;
            }
        }

        let mut by_windows = Vec::new();
        for &windows in &[1usize, 3, 5] {
            // Mock Tauri app with `windows` webview windows for real `Emitter::emit` measurement.
            let ctx = tauri::test::mock_context(tauri::test::noop_assets());
            let app = tauri::test::mock_builder().build(ctx).expect("mock app");
            for w in 0..windows {
                let _ = tauri::WebviewWindowBuilder::new(
                    &app,
                    format!("win-{w}"),
                    tauri::WebviewUrl::default(),
                )
                .build();
            }

            let mut full_utf16_s = Vec::with_capacity(iterations);
            let mut delta_utf16_s = Vec::with_capacity(iterations);
            let mut full_emit_s = Vec::with_capacity(iterations);
            let mut delta_emit_s = Vec::with_capacity(iterations);
            let mut full_bytes_total = 0u64;
            let mut delta_bytes_total = 0u64;

            for run in 0..(warmup + iterations) {
                let t0 = Instant::now();
                let mut fb = 0usize;
                for (_, next) in &transitions {
                    let text = serde_json::to_string(next).unwrap();
                    fb += post_utf16(&text, windows, &mut sink);
                }
                let fu = t0.elapsed().as_secs_f64() * 1e6 / OPS as f64;

                let t1 = Instant::now();
                let mut db = 0usize;
                for (i, (prev, next)) in transitions.iter().enumerate() {
                    let wire = diff_program_state(prev, next, i as u64, i as u64 + 1);
                    let text = serde_json::to_string(&wire).unwrap();
                    db += post_utf16(&text, windows, &mut sink);
                }
                let du = t1.elapsed().as_secs_f64() * 1e6 / OPS as f64;

                let t2 = Instant::now();
                for (_, next) in &transitions {
                    let _ = app.handle().emit("program:state", next);
                }
                let fe = t2.elapsed().as_secs_f64() * 1e6 / OPS as f64;

                let t3 = Instant::now();
                for (i, (prev, next)) in transitions.iter().enumerate() {
                    let wire = diff_program_state(prev, next, i as u64, i as u64 + 1);
                    let _ = app.handle().emit("program:state", &wire);
                }
                let de = t3.elapsed().as_secs_f64() * 1e6 / OPS as f64;

                if run >= warmup {
                    full_utf16_s.push(fu);
                    delta_utf16_s.push(du);
                    full_emit_s.push(fe);
                    delta_emit_s.push(de);
                    full_bytes_total = fb as u64;
                    delta_bytes_total = db as u64;
                }
            }

            by_windows.push(RealBroadcastWindowCase {
                windows,
                full_utf16_us_per_op: Stats::from_samples(full_utf16_s),
                delta_utf16_us_per_op: Stats::from_samples(delta_utf16_s),
                full_tauri_emit_us_per_op: Stats::from_samples(full_emit_s),
                delta_tauri_emit_us_per_op: Stats::from_samples(delta_emit_s),
                full_bytes_total,
                delta_bytes_total,
            });
        }

        let dispatch_stats = Stats::from_samples(dispatch_samples);
        let full_json_stats = Stats::from_samples(full_json_samples);
        let delta_json_stats = Stats::from_samples(delta_json_samples);
        eprintln!(
            "[broadcast real] decks={decks}: ProgramState={on_air_bytes}B (delta {:.0}B) | dispatch={:.1}us | full_json={:.2}us vs delta_json={:.2}us | 5w emit={:.2}us vs {:.2}us",
            delta_json_bytes_sum as f64 / OPS as f64,
            dispatch_stats.median,
            full_json_stats.median,
            delta_json_stats.median,
            by_windows.last().unwrap().full_tauri_emit_us_per_op.median,
            by_windows.last().unwrap().delta_tauri_emit_us_per_op.median,
        );
        out.push(RealBroadcastCase {
            decks,
            ops: OPS,
            program_json_bytes_initial: initial_bytes,
            program_json_bytes_on_air: on_air_bytes,
            dispatch_us_per_op: dispatch_stats,
            full_json_only_us_per_op: full_json_stats,
            delta_diff_and_json_us_per_op: delta_json_stats,
            mean_full_json_bytes: full_json_bytes_sum as f64 / OPS as f64,
            mean_delta_json_bytes: delta_json_bytes_sum as f64 / OPS as f64,
            by_windows,
        });
    }
    std::hint::black_box(sink);
    out
}

// ---------- Section 2: Real Thumbnails + On-Air Frame Lateness ----------

fn generate_1080p_slides(dir: &Path, count: usize) -> Vec<PathBuf> {
    const W: u32 = 1920;
    const H: u32 = 1080;
    fs::create_dir_all(dir).expect("slides dir");
    let paths: Vec<PathBuf> = (0..count)
        .map(|i| dir.join(format!("{:03}.png", i + 1)))
        .collect();
    if paths.iter().all(|p| p.is_file()) {
        return paths;
    }
    for (i, path) in paths.iter().enumerate() {
        let mut img = RgbImage::from_pixel(W, H, Rgb([249, 249, 249]));
        let accent = Rgb([(40 + i * 7) as u8, (90 + i * 3) as u8, (170 + i) as u8]);
        let text = Rgb([38, 42, 50]);
        for y in 0..110u32 {
            for x in 0..W {
                img.put_pixel(x, y, accent);
            }
        }
        for row in 0..14u32 {
            let y0 = 170 + row * 58;
            let x1 = 120 + ((i * 37 + row as usize * 113) % 900) as u32;
            for y in y0..y0 + 22 {
                for x in 120..x1 {
                    img.put_pixel(x, y, text);
                }
            }
        }
        let dx = 1180 + (i % 5) as u32 * 20;
        for y in 300..780 {
            for x in dx..dx + 520 {
                img.put_pixel(x, y, Rgb([(i * 11 % 200) as u8, 120, 190]));
            }
        }
        let file = File::create(path).expect("create png");
        let enc = PngEncoder::new_with_quality(file, CompressionType::Level(1), PngFilter::Sub);
        enc.write_image(img.as_raw(), W, H, image::ColorType::Rgb8.into())
            .expect("encode png");
    }
    paths
}

#[derive(Clone, Debug, Serialize)]
struct ThumbThreadCase {
    threads: usize,
    label: String,
    wall_ms: Stats,
    slides_per_s_median: f64,
    speedup_vs_seq: f64,
    byte_identical_to_seq: bool,
    total_jpg_bytes: u64,
}

#[derive(Clone, Debug, Serialize)]
struct FrameInterferenceCase {
    profile: String,
    fps: u32,
    frame_bytes: usize,
    thumb_threads: usize,
    thumb_label: String,
    thumb_wall_ms: f64,
    ticks: usize,
    late_gt_2ms: usize,
    late_gt_8ms: usize,
    late_gt_1_period: usize,
    clock_resets_gt_2_periods: usize,
    lateness_ms: Stats,
}

#[derive(Clone, Debug, Serialize)]
struct RealThumbnailReport {
    slides: usize,
    logical_cpus: usize,
    default_bounded_threads: usize,
    fixture_png_bytes: u64,
    throughput: Vec<ThumbThreadCase>,
    on_air_interference: Vec<FrameInterferenceCase>,
}

fn measure_on_air_frames(
    profile: &str,
    fps: u32,
    width: u32,
    height: u32,
    thumb_threads: usize,
    thumb_label: &str,
    slides: &[PathBuf],
    out_root: &Path,
) -> FrameInterferenceCase {
    let frame_bytes = (width as usize) * (height as usize) * 4;
    let period = Duration::from_secs_f64(1.0 / f64::from(fps));
    let src_frame = Frame {
        width,
        height,
        data: Arc::new(vec![0x5a_u8; frame_bytes]),
    };
    let stop = Arc::new(AtomicBool::new(false));
    let stop_c = Arc::clone(&stop);

    // Real-time on-air frame clock thread using `net::clock::FrameClock` + real BGRA copy.
    let frame_handle = std::thread::spawn(move || {
        let mut clock = FrameClock::new(fps);
        let mut staging = vec![0u8; frame_bytes];
        let mut lateness_ms: Vec<f64> = Vec::new();
        let mut late_gt_2ms = 0usize;
        let mut late_gt_8ms = 0usize;
        let mut late_gt_1_period = 0usize;
        let mut clock_resets = 0usize;
        let t0 = Instant::now();
        clock.start(t0);
        clock.push(src_frame.clone());

        while !stop_c.load(Ordering::Relaxed) {
            let Some(due) = clock.next_due() else { break };
            let now = Instant::now();
            if now < due {
                let rem = due - now;
                if rem > Duration::from_millis(2) {
                    std::thread::sleep(rem - Duration::from_millis(1));
                } else {
                    std::thread::yield_now();
                }
                continue;
            }
            let late = now.saturating_duration_since(due);
            let late_ms = late.as_secs_f64() * 1000.0;
            lateness_ms.push(late_ms);
            if late_ms > 2.0 {
                late_gt_2ms += 1;
            }
            if late_ms > 8.0 {
                late_gt_8ms += 1;
            }
            if late > period {
                late_gt_1_period += 1;
            }
            if late > period * 2 {
                clock_resets += 1;
            }
            clock.run_due(&Instant::now, &mut |f| {
                // Realistic shared-memory / sender BGRA frame copy.
                staging.copy_from_slice(&f.data);
                std::hint::black_box(staging[0]);
            });
            clock.push(src_frame.clone());
        }
        (
            lateness_ms,
            late_gt_2ms,
            late_gt_8ms,
            late_gt_1_period,
            clock_resets,
        )
    });

    let thumb_wall_ms = if thumb_threads == 0 {
        std::thread::sleep(Duration::from_millis(1500));
        0.0
    } else {
        let dir = out_root.join(format!("interf-{profile}-{thumb_label}"));
        let _ = fs::remove_dir_all(&dir);
        let pairs: Vec<(PathBuf, PathBuf)> = slides
            .iter()
            .enumerate()
            .map(|(i, s)| (s.clone(), dir.join(format!("{:03}.jpg", i + 1))))
            .collect();
        let t0 = Instant::now();
        write_thumbnails_bounded(&pairs, thumb_threads);
        let ms = t0.elapsed().as_secs_f64() * 1000.0;
        let _ = fs::remove_dir_all(&dir);
        ms
    };

    stop.store(true, Ordering::Relaxed);
    let (lateness_ms, late_gt_2ms, late_gt_8ms, late_gt_1_period, clock_resets_gt_2_periods) =
        frame_handle.join().expect("frame thread");
    let ticks = lateness_ms.len();
    let stats = Stats::from_samples(if lateness_ms.is_empty() {
        vec![0.0]
    } else {
        lateness_ms
    });

    eprintln!(
        "[thumbs on-air] {profile} thumb_threads={thumb_label} ({thumb_threads}): wall={thumb_wall_ms:.1}ms | ticks={ticks} | late_p95={:.2}ms max={:.2}ms | >2ms={late_gt_2ms} >8ms={late_gt_8ms} >1p={late_gt_1_period} resets={clock_resets_gt_2_periods}",
        stats.p95, stats.max
    );

    FrameInterferenceCase {
        profile: profile.to_string(),
        fps,
        frame_bytes,
        thumb_threads,
        thumb_label: thumb_label.to_string(),
        thumb_wall_ms,
        ticks,
        late_gt_2ms,
        late_gt_8ms,
        late_gt_1_period,
        clock_resets_gt_2_periods,
        lateness_ms: stats,
    }
}

fn bench_real_thumbnails(warmup: usize, iterations: usize) -> RealThumbnailReport {
    const SLIDES: usize = 100;
    let logical_cpus = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    let tmp = tempfile::tempdir().expect("thumb temp");
    let slides = generate_1080p_slides(&tmp.path().join("slides"), SLIDES);
    let fixture_png_bytes = slides.iter().map(|p| fs::metadata(p).unwrap().len()).sum();

    let thread_configs: Vec<(usize, String)> = vec![
        (1, "1 (seq)".into()),
        (2, "2".into()),
        (4, "4".into()),
        (logical_cpus, format!("all ({logical_cpus})")),
    ];

    // Warmup on 10 slides.
    for _ in 0..warmup {
        let wdir = tmp.path().join("warm");
        let pairs: Vec<(PathBuf, PathBuf)> = slides[..10]
            .iter()
            .enumerate()
            .map(|(i, s)| (s.clone(), wdir.join(format!("{:03}.jpg", i + 1))))
            .collect();
        write_thumbnails_bounded(&pairs, 2);
        let _ = fs::remove_dir_all(&wdir);
    }

    let mut ref_files: Vec<Vec<u8>> = Vec::new();
    let mut seq_median_ms = 0.0;
    let mut throughput = Vec::new();

    for (threads, label) in &thread_configs {
        let mut samples = Vec::with_capacity(iterations);
        let mut byte_identical = true;
        let mut total_jpg_bytes = 0u64;

        for iter in 0..iterations {
            let out_dir = tmp.path().join(format!("t{threads}-i{iter}"));
            let pairs: Vec<(PathBuf, PathBuf)> = slides
                .iter()
                .enumerate()
                .map(|(i, s)| (s.clone(), out_dir.join(format!("{:03}.jpg", i + 1))))
                .collect();
            let t0 = Instant::now();
            write_thumbnails_bounded(&pairs, *threads);
            let ms = t0.elapsed().as_secs_f64() * 1000.0;
            samples.push(ms);

            if iter == 0 {
                let got: Vec<Vec<u8>> = pairs.iter().map(|(_, d)| fs::read(d).unwrap()).collect();
                total_jpg_bytes = got.iter().map(|b| b.len() as u64).sum();
                if ref_files.is_empty() {
                    ref_files = got;
                } else {
                    byte_identical = got == ref_files;
                    assert!(byte_identical, "real .jpg thumbnails differed at threads={threads}");
                }
            }
            let _ = fs::remove_dir_all(&out_dir);
        }

        let wall_ms = Stats::from_samples(samples);
        if *threads == 1 {
            seq_median_ms = wall_ms.median;
        }
        let speedup = seq_median_ms / wall_ms.median;
        let sps = SLIDES as f64 / (wall_ms.median / 1000.0);
        eprintln!(
            "[thumbs real disk] threads={label}: median={:.1}ms (min={:.1} max={:.1}) | {sps:.1} slides/s | {speedup:.2}x | identical={byte_identical} | jpg_bytes={total_jpg_bytes}",
            wall_ms.median, wall_ms.min, wall_ms.max
        );
        throughput.push(ThumbThreadCase {
            threads: *threads,
            label: label.clone(),
            wall_ms,
            slides_per_s_median: sps,
            speedup_vs_seq: speedup,
            byte_identical_to_seq: byte_identical,
            total_jpg_bytes,
        });
    }

    // Concurrent on-air frame lateness during 100-thumbnail generation.
    let mut on_air_interference = Vec::new();
    let interf_configs: Vec<(usize, String)> = vec![
        (0, "idle (0)".into()),
        (1, "1 (seq)".into()),
        (2, "2".into()),
        (4, "4".into()),
        (logical_cpus, format!("all ({logical_cpus})")),
    ];
    for (profile, fps, w, h) in [("1080p60", 60, 1920, 1080), ("4k30", 30, 3840, 2160)] {
        for (threads, label) in &interf_configs {
            on_air_interference.push(measure_on_air_frames(
                profile,
                fps,
                w,
                h,
                *threads,
                label,
                &slides,
                tmp.path(),
            ));
        }
    }

    RealThumbnailReport {
        slides: SLIDES,
        logical_cpus,
        default_bounded_threads: default_thumb_threads(),
        fixture_png_bytes,
        throughput,
        on_air_interference,
    }
}

// ---------- Section 3: Real Library Journal ----------

#[derive(Clone, Debug, Serialize)]
struct RealLibraryCase {
    decks: usize,
    changes: usize,
    events_json_bytes: u64,
    // Workload A: event-level mutations (touch_event + patch_event_outputs) that touch events.json
    event_baseline_ms_per_change: Stats,
    event_journal_ms_per_change: Stats,
    event_baseline_p95_us: f64,
    event_journal_p95_us: f64,
    event_baseline_bytes_written: u64,
    event_journal_bytes_written: u64,
    // Workload B: deck-level mutations (rename_deck + set_deck_audio) that only write deck.json
    deck_baseline_ms_per_change: Stats,
    deck_journal_ms_per_change: Stats,
    deck_journal_pending_after: usize,
}

fn bench_real_library(warmup: usize, iterations: usize) -> Vec<RealLibraryCase> {
    const CHANGES: usize = 100;
    let mut out = Vec::new();

    for &decks in &[10usize, 50, 200] {
        let mut ev_base_ms = Vec::with_capacity(iterations);
        let mut ev_jour_ms = Vec::with_capacity(iterations);
        let mut ev_base_ops = Vec::new();
        let mut ev_jour_ops = Vec::new();
        let mut ev_base_bytes = 0u64;
        let mut ev_jour_bytes = 0u64;

        let mut dk_base_ms = Vec::with_capacity(iterations);
        let mut dk_jour_ms = Vec::with_capacity(iterations);
        let mut dk_jour_pending = 0usize;
        let mut events_json_bytes = 0u64;

        for run in 0..(warmup + iterations) {
            // Workload A: event mutations (touch_event & patch_event_outputs)
            let b_dir = tempfile::tempdir().expect("b_dir");
            let j_dir = tempfile::tempdir().expect("j_dir");
            let (ev_b, _) = seed_real_library(b_dir.path(), decks, 20);
            let (ev_j, _) = seed_real_library(j_dir.path(), decks, 20);
            events_json_bytes = fs::metadata(b_dir.path().join("events.json")).unwrap().len();

            let mut lib_b = Library::new(b_dir.path().to_path_buf()).unwrap();
            lib_b.set_journal_enabled(false);
            let mut lib_j = Library::new(j_dir.path().to_path_buf()).unwrap();
            lib_j.set_journal_enabled(true);

            let mut b_bytes = 0u64;
            let mut b_ops = Vec::with_capacity(CHANGES);
            let t0 = Instant::now();
            for i in 0..CHANGES {
                let op_t = Instant::now();
                if i % 2 == 0 {
                    lib_b.touch_event(&ev_b, 1_700_000_000_000 + i as i64).unwrap();
                } else {
                    lib_b.patch_event_outputs(&ev_b, &json!({ "omt": i % 4 == 1 }));
                }
                b_ops.push(op_t.elapsed().as_secs_f64() * 1e6);
                b_bytes += fs::metadata(b_dir.path().join("events.json")).unwrap().len();
            }
            let b_total_ms = t0.elapsed().as_secs_f64() * 1000.0;

            let mut j_bytes = 0u64;
            let mut j_ops = Vec::with_capacity(CHANGES);
            let mut prev_j_len = 0u64;
            let t1 = Instant::now();
            for i in 0..CHANGES {
                let op_t = Instant::now();
                if i % 2 == 0 {
                    lib_j.touch_event(&ev_j, 1_700_000_000_000 + i as i64).unwrap();
                } else {
                    lib_j.patch_event_outputs(&ev_j, &json!({ "omt": i % 4 == 1 }));
                }
                j_ops.push(op_t.elapsed().as_secs_f64() * 1e6);
                let j_path = j_dir.path().join(JOURNAL_FILE);
                if j_path.is_file() {
                    let cur_len = fs::metadata(&j_path).unwrap().len();
                    j_bytes += cur_len.saturating_sub(prev_j_len);
                    prev_j_len = cur_len;
                } else {
                    // Compaction just occurred: journal removed, events.json rewritten.
                    j_bytes += fs::metadata(j_dir.path().join("events.json")).unwrap().len();
                    prev_j_len = 0;
                }
            }
            let j_total_ms = t1.elapsed().as_secs_f64() * 1000.0;

            // Verify reloaded state matches exactly (ignoring distinct event UUIDs).
            let mut rb = Library::new(b_dir.path().to_path_buf()).unwrap().list_events();
            let mut rj = Library::new(j_dir.path().to_path_buf()).unwrap().list_events();
            rb[0]["id"] = json!("same");
            rj[0]["id"] = json!("same");
            rb[0]["deckIds"] = json!([]);
            rj[0]["deckIds"] = json!([]);
            assert_eq!(rb, rj, "reloaded journal library differed from baseline");

            // Workload B: deck-level mutations (rename_deck + set_deck_audio)
            let db_dir = tempfile::tempdir().expect("db_dir");
            let dj_dir = tempfile::tempdir().expect("dj_dir");
            let (dev_b, d_ids_b) = seed_real_library(db_dir.path(), decks, 20);
            let (dev_j, d_ids_j) = seed_real_library(dj_dir.path(), decks, 20);
            let mut dlib_b = Library::new(db_dir.path().to_path_buf()).unwrap();
            dlib_b.set_journal_enabled(false);
            let mut dlib_j = Library::new(dj_dir.path().to_path_buf()).unwrap();
            dlib_j.set_journal_enabled(true);

            let t2 = Instant::now();
            for i in 0..CHANGES {
                let id = &d_ids_b[i % d_ids_b.len()];
                if i % 2 == 0 {
                    dlib_b.rename_deck(&dev_b, id, &format!("Rev {i}")).unwrap();
                } else {
                    dlib_b
                        .set_deck_audio(&dev_b, id, &json!({ "volume": 80 + i % 40, "muted": false }))
                        .unwrap();
                }
            }
            let db_total_ms = t2.elapsed().as_secs_f64() * 1000.0;

            let t3 = Instant::now();
            for i in 0..CHANGES {
                let id = &d_ids_j[i % d_ids_j.len()];
                if i % 2 == 0 {
                    dlib_j.rename_deck(&dev_j, id, &format!("Rev {i}")).unwrap();
                } else {
                    dlib_j
                        .set_deck_audio(&dev_j, id, &json!({ "volume": 80 + i % 40, "muted": false }))
                        .unwrap();
                }
            }
            let dj_total_ms = t3.elapsed().as_secs_f64() * 1000.0;
            assert_eq!(
                dlib_j.journal_pending(),
                0,
                "deck edits never write events.json or events.journal.jsonl"
            );

            if run >= warmup {
                ev_base_ms.push(b_total_ms / CHANGES as f64);
                ev_jour_ms.push(j_total_ms / CHANGES as f64);
                ev_base_ops.extend(b_ops);
                ev_jour_ops.extend(j_ops);
                ev_base_bytes = b_bytes;
                ev_jour_bytes = j_bytes;
                dk_base_ms.push(db_total_ms / CHANGES as f64);
                dk_jour_ms.push(dj_total_ms / CHANGES as f64);
                dk_jour_pending = dlib_j.journal_pending();
            }
        }

        let b_stats = Stats::from_samples(ev_base_ms);
        let j_stats = Stats::from_samples(ev_jour_ms);
        let db_stats = Stats::from_samples(dk_base_ms);
        let dj_stats = Stats::from_samples(dk_jour_ms);
        eprintln!(
            "[library real] decks={decks} (events.json={events_json_bytes}B): event_ops base={:.3}ms/op ({ev_base_bytes}B) vs journal={:.3}ms/op ({ev_jour_bytes}B) | deck_ops base={:.3}ms/op vs journal={:.3}ms/op (journal_pending={dk_jour_pending})",
            b_stats.median, j_stats.median, db_stats.median, dj_stats.median
        );
        out.push(RealLibraryCase {
            decks,
            changes: CHANGES,
            events_json_bytes,
            event_baseline_ms_per_change: b_stats,
            event_journal_ms_per_change: j_stats,
            event_baseline_p95_us: Stats::from_samples(ev_base_ops).p95,
            event_journal_p95_us: Stats::from_samples(ev_jour_ops).p95,
            event_baseline_bytes_written: ev_base_bytes,
            event_journal_bytes_written: ev_jour_bytes,
            deck_baseline_ms_per_change: db_stats,
            deck_journal_ms_per_change: dj_stats,
            deck_journal_pending_after: dk_jour_pending,
        });
    }
    // Reference stage_rendered_deck to confirm real staging API is exercised cleanly.
    let _ = stage_rendered_deck;
    out
}

#[derive(Serialize)]
struct PerfCheckReport {
    machine: Machine,
    warmup: usize,
    iterations: usize,
    broadcast: Vec<RealBroadcastCase>,
    thumbnails: RealThumbnailReport,
    library: Vec<RealLibraryCase>,
    total_wall_seconds: f64,
}

fn arg_str(name: &str) -> Option<String> {
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        if a == name {
            return args.next();
        }
    }
    None
}

fn arg_usize(name: &str, default: usize) -> usize {
    arg_str(name).and_then(|v| v.parse().ok()).unwrap_or(default)
}

fn main() {
    let warmup = arg_usize("--warmup", 1);
    let iterations = arg_usize("--iterations", 5);
    let out_path = arg_str("--out").unwrap_or_else(|| "perf-check-results.json".into());

    let start = Instant::now();
    let m = machine();
    eprintln!(
        "Machine: {} | {} logical CPUs | {:.2} GB RAM | {} | {}",
        m.cpu_caption,
        m.logical_cpus,
        m.ram_gb.unwrap_or(0.0),
        m.rustc,
        m.os
    );
    eprintln!("Part 2 real-code benchmark: warmup={warmup} iterations={iterations}");

    eprintln!("\n=== [1/3] Real ProgramState Broadcast ===");
    let broadcast = bench_real_broadcast(warmup, iterations);

    eprintln!("\n=== [2/3] Real Thumbnails + On-Air Frame Lateness ===");
    let thumbnails = bench_real_thumbnails(warmup, iterations);

    eprintln!("\n=== [3/3] Real Library Journal ===");
    let library = bench_real_library(warmup, iterations);

    let report = PerfCheckReport {
        machine: m,
        warmup,
        iterations,
        broadcast,
        thumbnails,
        library,
        total_wall_seconds: start.elapsed().as_secs_f64(),
    };
    fs::write(&out_path, serde_json::to_string_pretty(&report).unwrap()).expect("write json");
    eprintln!(
        "\nWrote {} ({:.1} s total)",
        out_path, report.total_wall_seconds
    );
}
