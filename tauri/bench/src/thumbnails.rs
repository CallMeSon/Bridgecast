//! Target 4: Thumbnail generation.
//!
//! Baseline mirrors `write_thumbnail` in `tauri/src-tauri/src/library.rs`: sequential `image::open`
//! decode of 1920x1080 PNG slides, Triangle resize to 320 px wide, `to_rgb8`, JPEG quality 80
//! encode. Prototype runs the identical `make_thumb` function in parallel using `std::thread::scope`
//! chunking (no new dependency). Disk write of the resulting `.jpg` (atomic tmp + rename) is
//! intentionally excluded from both sides so the CPU/decode scaling is visible.

use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType as PngFilter, PngEncoder};
use image::{ImageEncoder, Rgb, RgbImage, imageops::FilterType};
use serde::Serialize;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::time::Instant;

use crate::stats::{Stats, bench_iterations, black_box_u64, hash_bytes};

const SLIDES: usize = 100;
const WIDTH: u32 = 1920;
const HEIGHT: u32 = 1080;
const THUMB_WIDTH: u32 = 320;
const THUMB_QUALITY: u8 = 80;

/// Exact mirror of `library::write_thumbnail`, up to the final `.jpg` file write.
pub fn make_thumb(src: &Path) -> Result<Vec<u8>, String> {
    let img = image::open(src).map_err(|e| format!("failed to decode image: {e}"))?;
    let small = if img.width() > THUMB_WIDTH {
        let h = ((img.height() as u64 * THUMB_WIDTH as u64) / img.width().max(1) as u64).max(1)
            as u32;
        img.resize_exact(THUMB_WIDTH, h, FilterType::Triangle)
    } else {
        img
    };
    let rgb = small.to_rgb8();
    let mut buf = Vec::new();
    let mut enc = JpegEncoder::new_with_quality(&mut buf, THUMB_QUALITY);
    enc.encode_image(&rgb).map_err(|e| e.to_string())?;
    Ok(buf)
}

/// Deterministic, realistic-looking 1080p slide PNGs (flat background, header, text-like bars).
fn generate_fixtures(base: &Path) -> Vec<PathBuf> {
    fs::create_dir_all(base).expect("create fixtures dir");
    let paths: Vec<PathBuf> = (0..SLIDES)
        .map(|i| base.join(format!("{:03}.png", i + 1)))
        .collect();
    if paths.iter().all(|p| p.is_file()) {
        return paths;
    }
    let mut img;
    for (i, path) in paths.iter().enumerate() {
        img = RgbImage::from_pixel(WIDTH, HEIGHT, Rgb([249, 249, 249]));
        let accent = Rgb([(40 + i * 7) as u8, (90 + i * 3) as u8, (170 + i) as u8]);
        let text = Rgb([38, 42, 50]);
        // Header band.
        for y in 0..110u32 {
            for x in 0..WIDTH {
                img.put_pixel(x, y, accent);
            }
        }
        // Title / paragraph bars that vary per slide.
        for row in 0..14u32 {
            let y0 = 170 + row * 58;
            let x1 = 120 + ((i * 37 + row as usize * 113) % 900) as u32;
            for y in y0..y0 + 22 {
                for x in 120..x1 {
                    img.put_pixel(x, y, text);
                }
            }
        }
        // Colored diagram block.
        let dx = 1180 + (i % 5) as u32 * 20;
        for y in 300..780 {
            for x in dx..dx + 520 {
                img.put_pixel(x, y, Rgb([(i * 11 % 200) as u8, 120, 190]));
            }
        }
        let file = File::create(path).expect("create fixture png");
        let enc = PngEncoder::new_with_quality(file, CompressionType::Level(1), PngFilter::Sub);
        enc.write_image(img.as_raw(), WIDTH, HEIGHT, image::ColorType::Rgb8.into())
            .expect("write fixture png");
    }
    paths
}

fn sequential(paths: &[PathBuf]) -> (f64, u64) {
    let start = Instant::now();
    let mut sink = 0u64;
    let mut bytes = 0u64;
    for p in paths {
        let thumb = make_thumb(p.as_path()).expect("thumbnail");
        bytes += thumb.len() as u64;
        sink ^= hash_bytes(&thumb);
    }
    black_box_u64(sink);
    (start.elapsed().as_secs_f64(), bytes)
}

fn parallel(paths: &[PathBuf], threads: usize) -> (f64, u64) {
    let start = Instant::now();
    let chunk_size = paths.len().div_ceil(threads).max(1);
    let results: Vec<Result<Vec<Vec<u8>>, String>> = std::thread::scope(|s| {
        let handles: Vec<_> = paths
            .chunks(chunk_size)
            .map(|chunk| {
                s.spawn(move || {
                    chunk.iter().map(|p| make_thumb(p.as_path())).collect::<Result<Vec<_>, _>>()
                })
            })
            .collect();
        handles.into_iter().map(|h| h.join().expect("worker panicked")).collect()
    });
    let mut sink = 0u64;
    let mut bytes = 0u64;
    for chunk in results {
        for thumb in chunk.expect("thumbnail") {
            bytes += thumb.len() as u64;
            sink ^= hash_bytes(&thumb);
        }
    }
    black_box_u64(sink);
    (start.elapsed().as_secs_f64(), bytes)
}

#[derive(Clone, Debug, Serialize)]
pub struct ThumbnailResult {
    pub slides: usize,
    pub width: u32,
    pub height: u32,
    pub thumb_width: u32,
    pub threads: usize,
    pub baseline_wall_ms: Stats,
    pub prototype_wall_ms: Stats,
    pub baseline_slides_per_s: Stats,
    pub prototype_slides_per_s: Stats,
    pub speedup_from_median: f64,
    pub baseline_thumb_bytes: u64,
    pub prototype_thumb_bytes: u64,
    pub fixture_png_bytes: u64,
}

pub fn benchmark(warmup: usize, iterations: usize) -> ThumbnailResult {
    let base = std::env::temp_dir().join("bridgecast-bench-slides");
    let paths = generate_fixtures(&base);
    assert_eq!(paths.len(), SLIDES);
    let fixture_png_bytes = paths
        .iter()
        .map(|p| fs::metadata(p).unwrap().len())
        .sum::<u64>();
    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1)
        .min(SLIDES);

    // Warmup on a small subset to warm the OS page cache and the encoder.
    let warm = &paths[..10];
    for _ in 0..warmup {
        sequential(warm);
        parallel(warm, threads);
    }

    let base_wall = bench_iterations(0, iterations, || sequential(&paths).0 * 1000.0);
    let proto_wall = bench_iterations(0, iterations, || parallel(&paths, threads).0 * 1000.0);
    let base_sps = Stats::from_samples(base_wall.samples.iter().map(|ms| SLIDES as f64 / (ms / 1000.0)).collect());
    let proto_sps = Stats::from_samples(proto_wall.samples.iter().map(|ms| SLIDES as f64 / (ms / 1000.0)).collect());
    let (_, base_bytes) = sequential(&paths);
    let (_, proto_bytes) = parallel(&paths, threads);
    assert_eq!(base_bytes, proto_bytes, "sequential and parallel thumbnails must be identical");

    let speedup = base_wall.median / proto_wall.median;
    eprintln!(
        "thumbnails 100x1080p: base {:.1} ms ({:.2} slides/s) vs proto {:.1} ms ({:.2} slides/s, {threads} threads), speedup {:.2}x",
        base_wall.median,
        base_sps.median,
        proto_wall.median,
        proto_sps.median,
        speedup
    );

    ThumbnailResult {
        slides: SLIDES,
        width: WIDTH,
        height: HEIGHT,
        thumb_width: THUMB_WIDTH,
        threads,
        baseline_wall_ms: base_wall,
        prototype_wall_ms: proto_wall,
        baseline_slides_per_s: base_sps,
        prototype_slides_per_s: proto_sps,
        speedup_from_median: speedup,
        baseline_thumb_bytes: base_bytes,
        prototype_thumb_bytes: proto_bytes,
        fixture_png_bytes,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sequential_and_parallel_produce_identical_bytes() {
        let base = std::env::temp_dir().join("bridgecast-bench-slides-test");
        let paths = generate_fixtures(&base);
        let seq: Vec<Vec<u8>> = paths[..6]
            .iter()
            .map(|p| make_thumb(p.as_path()).unwrap())
            .collect();
        let par: Vec<Vec<u8>> = std::thread::scope(|s| {
            let a = s.spawn(|| {
                paths[..3]
                    .iter()
                    .map(|p| make_thumb(p.as_path()).unwrap())
                    .collect::<Vec<_>>()
            });
            let b = s.spawn(|| {
                paths[3..6]
                    .iter()
                    .map(|p| make_thumb(p.as_path()).unwrap())
                    .collect::<Vec<_>>()
            });
            let mut out = a.join().unwrap();
            out.extend(b.join().unwrap());
            out
        });
        assert_eq!(seq, par);
        assert_eq!(image::load_from_memory(&seq[0]).unwrap().width(), THUMB_WIDTH);
        let _ = fs::remove_dir_all(&base);
    }
}
