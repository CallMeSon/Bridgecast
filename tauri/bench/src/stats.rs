//! Measurement primitives: real allocations, sample statistics, machine info.

use serde::Serialize;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::time::Instant;

/// System allocator with an opt-in, thread-local allocation counter.
/// Tracking is off except inside `AllocScope`, so unmeasured code pays one `Cell::get`.
pub struct CountingAllocator;

thread_local! {
    static TRACKING: Cell<bool> = const { Cell::new(false) };
    static ALLOC_COUNT: Cell<u64> = const { Cell::new(0) };
    static ALLOC_BYTES: Cell<u64> = const { Cell::new(0) };
}

unsafe impl GlobalAlloc for CountingAllocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if TRACKING.with(|t| t.get()) {
            ALLOC_COUNT.with(|c| c.set(c.get() + 1));
            ALLOC_BYTES.with(|b| b.set(b.get() + layout.size() as u64));
        }
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        if TRACKING.with(|t| t.get()) {
            ALLOC_COUNT.with(|c| c.set(c.get() + 1));
            ALLOC_BYTES.with(|b| b.set(b.get() + new_size as u64));
        }
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

/// Counts allocations and requested bytes on the current thread while alive.
pub struct AllocScope {
    prev_tracking: bool,
    prev_count: u64,
    prev_bytes: u64,
}

impl AllocScope {
    pub fn start() -> Self {
        let prev_tracking = TRACKING.with(|t| t.get());
        let prev_count = ALLOC_COUNT.with(|c| c.get());
        let prev_bytes = ALLOC_BYTES.with(|b| b.get());
        ALLOC_COUNT.with(|c| c.set(0));
        ALLOC_BYTES.with(|b| b.set(0));
        TRACKING.with(|t| t.set(true));
        Self {
            prev_tracking,
            prev_count,
            prev_bytes,
        }
    }

    pub fn finish(self) -> (u64, u64) {
        let count = ALLOC_COUNT.with(|c| c.get());
        let bytes = ALLOC_BYTES.with(|b| b.get());
        TRACKING.with(|t| t.set(self.prev_tracking));
        ALLOC_COUNT.with(|c| c.set(self.prev_count));
        ALLOC_BYTES.with(|b| b.set(self.prev_bytes));
        (count, bytes)
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Stats {
    pub iterations: usize,
    pub min: f64,
    pub median: f64,
    pub p95: f64,
    pub max: f64,
    pub mean: f64,
    pub samples: Vec<f64>,
}

impl Stats {
    /// `p95` uses linear interpolation between the nearest ranked samples.
    pub fn from_samples(mut samples: Vec<f64>) -> Self {
        assert!(!samples.is_empty(), "stats require at least one sample");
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
pub struct Machine {
    pub os: &'static str,
    pub arch: &'static str,
    pub cpu_caption: String,
    pub logical_cpus: usize,
    pub ram_gb: Option<f64>,
    pub rustc: String,
}

pub fn machine() -> Machine {
    let logical_cpus = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    Machine {
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        cpu_caption: cpu_caption(),
        logical_cpus,
        ram_gb: total_ram_gb(),
        rustc: rustc_version(),
    }
}

fn rustc_version() -> String {
    let out = std::process::Command::new("rustc")
        .arg("--version")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .unwrap_or_else(|| "unknown".into());
    out.trim().to_string()
}

#[cfg(windows)]
fn cpu_caption() -> String {
    // Registry lookup with no extra crates; falls back to "Windows CPU".
    let out = std::process::Command::new("powershell")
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
    out
}

#[cfg(not(windows))]
fn cpu_caption() -> String {
    std::fs::read_to_string("/proc/cpuinfo")
        .ok()
        .and_then(|s| {
            s.lines()
                .find(|l| l.starts_with("model name"))
                .map(|l| l.split_once(':').map(|(_, v)| v.trim().to_string()))
                .flatten()
        })
        .unwrap_or_else(|| "unknown".into())
}

#[cfg(windows)]
fn total_ram_gb() -> Option<f64> {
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
    let mut status = MemStatus {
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
    let ok = unsafe { GlobalMemoryStatusEx(&mut status) } != 0;
    (ok && status.ull_total_phys > 0).then(|| status.ull_total_phys as f64 / (1024.0 * 1024.0 * 1024.0))
}

#[cfg(not(windows))]
fn total_ram_gb() -> Option<f64> {
    std::fs::read_to_string("/proc/meminfo").ok().and_then(|s| {
        s.lines()
            .find(|l| l.starts_with("MemTotal:"))
            .and_then(|l| l.split_whitespace().nth(1))
            .and_then(|kb| kb.parse::<f64>().ok())
            .map(|kb| kb / (1024.0 * 1024.0))
    })
}

/// Runs `warmup` unmeasured calls, then `iterations` measured calls, returning Stats.
pub fn bench_iterations(
    warmup: usize,
    iterations: usize,
    mut f: impl FnMut() -> f64,
) -> Stats {
    for _ in 0..warmup {
        let _ = f();
    }
    let mut samples = Vec::with_capacity(iterations);
    for _ in 0..iterations {
        samples.push(f());
    }
    Stats::from_samples(samples)
}

/// Sink to make sure the compiler cannot elide measured work.
#[inline(never)]
pub fn black_box_u64(v: u64) {
    std::hint::black_box(v);
}

/// Deterministic 64-bit hash over UTF-16 code units (stands in for a WebView2 message sink).
#[inline]
pub fn hash_utf16(units: &[u16]) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325_u64;
    for &u in units {
        h ^= u as u64;
        h = h.wrapping_mul(0x100_0000_01b3);
    }
    h
}

#[inline]
pub fn hash_bytes(bytes: &[u8]) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325_u64;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x100_0000_01b3);
    }
    h
}

pub fn ms_since(start: Instant) -> f64 {
    start.elapsed().as_secs_f64() * 1000.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stats_ordering_and_percentiles() {
        let s = Stats::from_samples(vec![3.0, 1.0, 2.0, 5.0, 4.0]);
        assert_eq!(s.min, 1.0);
        assert_eq!(s.median, 3.0);
        assert_eq!(s.max, 5.0);
        assert!((s.p95 - 4.8).abs() < 1e-9);
    }

    #[test]
    fn alloc_scope_counts_allocations() {
        let scope = AllocScope::start();
        let v: Vec<u8> = Vec::with_capacity(1234);
        let (count, bytes) = scope.finish();
        assert!(count >= 1);
        assert!(bytes >= 1234);
        drop(v);
    }

    #[test]
    fn hash_is_stable() {
        assert_eq!(hash_utf16(&[65, 66]), hash_utf16(&[65, 66]));
        assert_ne!(hash_utf16(&[65, 66]), hash_utf16(&[66, 65]));
    }
}
