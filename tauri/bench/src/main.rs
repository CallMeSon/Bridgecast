//! Runs all four benchmark targets and writes `results.json` in this crate's directory.
//!
//! Usage (from `tauri/bench/`):
//!   cargo run --release
//!   cargo run --release -- --warmup 1 --iterations 5

use bridgecast_bench::{broadcast, frames, library, stats, thumbnails};
use serde::Serialize;
use std::path::Path;
use std::time::Instant;

#[derive(Serialize)]
struct Results {
    generated_at_unix: u64,
    machine: stats::Machine,
    method: Method,
    broadcast: Vec<broadcast::BroadcastCase>,
    frames: Vec<frames::FramesCase>,
    library: Vec<library::LibraryCase>,
    thumbnails: thumbnails::ThumbnailResult,
    total_wall_seconds: f64,
}

#[derive(Serialize)]
struct Method {
    warmup_runs: usize,
    measured_iterations: usize,
    stats_definition: &'static str,
    p95_definition: &'static str,
    allocation_metric: &'static str,
    simulated_limits: &'static str,
}

fn arg_usize(name: &str, default: usize) -> usize {
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        if a == name {
            return args
                .next()
                .and_then(|v| v.parse().ok())
                .unwrap_or_else(|| panic!("invalid value for {name}"));
        }
    }
    default
}

fn main() {
    let warmup = arg_usize("--warmup", 1);
    let iterations = arg_usize("--iterations", 5);
    assert!(warmup <= 5, "warmup too high");
    assert!(iterations >= 5, "at least 5 measured iterations required");

    let start = Instant::now();
    let machine = stats::machine();
    eprintln!(
        "Machine: {} | {} logical CPUs | {:.2} GB RAM | {} | {}",
        machine.cpu_caption,
        machine.logical_cpus,
        machine.ram_gb.unwrap_or(0.0),
        machine.rustc,
        machine.os
    );
    eprintln!("warmup={warmup} iterations={iterations}");

    eprintln!("\n[1/4] Program state broadcast");
    let broadcast = broadcast::benchmark(warmup, iterations);
    eprintln!("\n[2/4] Frame pacing & multi-window delivery");
    let frames = frames::benchmark(warmup, iterations);
    eprintln!("\n[3/4] Library metadata I/O");
    let library = library::benchmark(warmup, iterations);
    eprintln!("\n[4/4] Thumbnail generation");
    let thumbnails = thumbnails::benchmark(warmup, iterations);

    let results = Results {
        generated_at_unix: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs(),
        machine,
        method: Method {
            warmup_runs: warmup,
            measured_iterations: iterations,
            stats_definition: "Release build; unmeasured warmup then >=5 measured iterations; min/median/p95/max/mean across iterations.",
            p95_definition: "Linear interpolation on sorted iteration samples at rank 0.95*(n-1).",
            allocation_metric: "CountingAllocator (System delegate) counts alloc/realloc calls and requested bytes on the measuring thread.",
            simulated_limits: "No WGC, WebView2, HDMI, or real display calls. UTF-16 encoding stands in for PostWebMessageAsString; frame timing uses a virtual clock executing real per-tick CPU/memory work. Thumbnail disk write excluded.",
        },
        broadcast,
        frames,
        library,
        thumbnails,
        total_wall_seconds: start.elapsed().as_secs_f64(),
    };

    let out = Path::new(env!("CARGO_MANIFEST_DIR")).join("results.json");
    let text = serde_json::to_string_pretty(&results).expect("serialize results");
    std::fs::write(&out, text).expect("write results.json");
    eprintln!(
        "\nWrote {} ({:.1} s total)",
        out.display(),
        results.total_wall_seconds
    );
}
