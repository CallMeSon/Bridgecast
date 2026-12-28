//! What a run costs (all processes in one system call) and what an output window shows.

use crate::capture::win::WgcSession;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use windows::Wdk::System::SystemInformation::{NtQuerySystemInformation, SystemProcessInformation};
use windows::Win32::System::Performance::{
    PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE, PDH_HCOUNTER, PDH_HQUERY, PdhAddEnglishCounterW,
    PdhCollectQueryData, PdhGetFormattedCounterArrayW, PdhOpenQueryW,
};
use windows::core::{PCWSTR, w};

#[derive(Clone)]
pub struct Proc {
    pub parent: u32,
    pub name: String,
    /// Processor cycles so far. Windows' processor seconds are counted by timer tick and miss the
    /// short bursts a picture takes; `ticks` keeps them to compare with older reports.
    cycles: f64,
    ticks: f64,
    private_mb: f64,
}

/// Every process of the PC. The fields the `windows` crate calls reserved are at the offsets every
/// 64-bit Windows since Vista uses.
pub fn processes() -> HashMap<u32, Proc> {
    let mut buf = vec![0u64; 1 << 18];
    loop {
        let bytes = (buf.len() * 8) as u32;
        let mut need = 0;
        // SAFETY: The buffer is as long as said and aligned for the structure.
        let status = unsafe {
            NtQuerySystemInformation(
                SystemProcessInformation,
                buf.as_mut_ptr().cast(),
                bytes,
                &mut need,
            )
        };
        if status.is_ok() {
            break;
        }
        assert!(need > bytes, "process list: {status:?}");
        buf = vec![0; need as usize / 8 + 8192];
    }
    let base = buf.as_ptr().cast::<u8>();
    let mut out = HashMap::new();
    let mut at = 0usize;
    loop {
        // SAFETY: Windows filled the buffer with records linked by their first field.
        let (next, record) = unsafe {
            let read = |o: usize| base.add(at + o).cast::<u64>().read_unaligned();
            let len = base.add(at + 0x38).cast::<u16>().read_unaligned() as usize / 2;
            let text = read(0x40) as *const u16;
            let name = if text.is_null() {
                String::new()
            } else {
                String::from_utf16_lossy(std::slice::from_raw_parts(text, len))
            };
            (
                base.add(at).cast::<u32>().read_unaligned() as usize,
                (
                    read(0x50) as u32,
                    Proc {
                        parent: read(0x58) as u32,
                        name,
                        cycles: read(0x18) as f64,
                        ticks: (read(0x28) + read(0x30)) as f64 / 1e7,
                        private_mb: read(0xC8) as f64 / 1048576.0,
                    },
                ),
            )
        };
        out.insert(record.0, record.1);
        if next == 0 {
            return out;
        }
        at += next;
    }
}

/// `root` and everything it started, directly or not.
pub fn tree(all: &HashMap<u32, Proc>, root: u32) -> Vec<u32> {
    let mut found = vec![root];
    let mut i = 0;
    while i < found.len() {
        let parent = found[i];
        found.extend(all.iter().filter(|(p, x)| x.parent == parent && **p != parent).map(|(p, _)| *p));
        i += 1;
    }
    found
}

pub struct Cost {
    /// Percent of the whole processor, and private megabytes: the app's core, its
    /// browser processes, the page helper with its browser processes, and Windows' compositor.
    pub cpu: [f64; 4],
    /// The first three together by timer tick, and every process of the PC by cycles.
    pub cpu_ticks: f64,
    pub cpu_pc: f64,
    pub private: [f64; 4],
    /// Percent of the 3D, copy and video engines, for the app and helper, and for the compositor.
    /// Empty when Windows gives no counters (no graphics card).
    pub gpu: Vec<(String, f64, f64)>,
}

/// `root` is the app's own process, `helper` the page helper.
pub fn cost(root: u32, helper: u32, time: Duration) -> Cost {
    let mut gpu = Gpu::new();
    let before = processes();
    let start = Instant::now();
    // SAFETY: Every 64-bit processor has the instruction; process cycles are counted in its unit.
    let clock = unsafe { std::arch::x86_64::_rdtsc() };
    let mut gpu_sum: HashMap<(String, bool), f64> = HashMap::new();
    let mut memory = [0.0; 4];
    let mut samples = 0.0;
    let group = |all: &HashMap<u32, Proc>| {
        let page = tree(all, helper);
        let mut of: HashMap<u32, usize> = page.iter().map(|p| (*p, 2)).collect();
        for p in tree(all, root) {
            of.entry(p).or_insert(usize::from(p != root));
        }
        of.extend(all.iter().filter(|(_, x)| x.name == "dwm.exe").map(|(p, _)| (*p, 3)));
        of
    };
    while start.elapsed() < time {
        std::thread::sleep(Duration::from_secs(1));
        let now = processes();
        let of = group(&now);
        for (pid, g) in &of {
            memory[*g] += now[pid].private_mb;
        }
        for (pid, engine, percent) in gpu.sample() {
            if let Some(g) = of.get(&pid) {
                *gpu_sum.entry((engine, *g == 3)).or_default() += percent;
            }
        }
        samples += 1.0;
    }
    let wall = start.elapsed().as_secs_f64();
    let after = processes();
    // SAFETY: As above.
    let cycles = (unsafe { std::arch::x86_64::_rdtsc() } - clock) as f64;
    let cores = std::thread::available_parallelism().map_or(1, usize::from) as f64;
    let mut cpu = [0.0; 4];
    let used = |pid: &u32, of: fn(&Proc) -> f64| of(&after[pid]) - before.get(pid).map_or(0.0, of);
    let mut cpu_ticks = 0.0;
    for (pid, g) in group(&after) {
        cpu[g] += used(&pid, |p| p.cycles) / cycles / cores * 100.0;
        if g < 3 {
            cpu_ticks += used(&pid, |p| p.ticks) / wall / cores * 100.0;
        }
    }
    let cpu_pc = after.keys().filter(|p| **p != 0).map(|p| used(p, |p| p.cycles)).sum::<f64>()
        / cycles
        / cores
        * 100.0;
    let mut engines: Vec<String> = gpu_sum.keys().map(|k| k.0.clone()).collect();
    engines.sort();
    engines.dedup();
    let value = |e: &str, dwm| gpu_sum.get(&(e.to_string(), dwm)).map_or(0.0, |v| v / samples);
    Cost {
        cpu,
        cpu_ticks,
        cpu_pc,
        private: memory.map(|m| m / samples),
        gpu: engines.iter().map(|e| (e.clone(), value(e, false), value(e, true))).collect(),
    }
}

struct Gpu {
    query: PDH_HQUERY,
    counter: PDH_HCOUNTER,
}

impl Gpu {
    fn new() -> Self {
        let mut g = Self { query: PDH_HQUERY::default(), counter: PDH_HCOUNTER::default() };
        // SAFETY: Plain PDH calls; a failure leaves a counter that gives nothing.
        unsafe {
            PdhOpenQueryW(PCWSTR::null(), 0, &mut g.query);
            PdhAddEnglishCounterW(
                g.query,
                w!("\\GPU Engine(*)\\Utilization Percentage"),
                0,
                &mut g.counter,
            );
            PdhCollectQueryData(g.query);
        }
        g
    }

    fn sample(&mut self) -> Vec<(u32, String, f64)> {
        let (mut bytes, mut count) = (0u32, 0u32);
        // SAFETY: PDH says how large the buffer must be; the items lie at its start.
        unsafe {
            PdhCollectQueryData(self.query);
            PdhGetFormattedCounterArrayW(self.counter, PDH_FMT_DOUBLE, &mut bytes, &mut count, None);
            if bytes == 0 {
                return Vec::new();
            }
            let mut buf = vec![0u64; bytes as usize / 8 + 1];
            let items = buf.as_mut_ptr().cast::<PDH_FMT_COUNTERVALUE_ITEM_W>();
            if PdhGetFormattedCounterArrayW(self.counter, PDH_FMT_DOUBLE, &mut bytes, &mut count, Some(items)) != 0 {
                return Vec::new();
            }
            std::slice::from_raw_parts(items, count as usize)
                .iter()
                .filter_map(|i| {
                    let name = i.szName.to_string().ok()?;
                    let pid = name.strip_prefix("pid_")?.split('_').next()?.parse().ok()?;
                    let engine = name.split("engtype_").nth(1)?.to_string();
                    Some((pid, engine, i.FmtValue.Anonymous.doubleValue))
                })
                .collect()
        }
    }
}

pub struct Picture {
    pub w: usize,
    pub h: usize,
    pub bgra: Vec<u8>,
}

impl Picture {
    /// The pixel at a place of the 1920x1080 page.
    pub fn at(&self, x: usize, y: usize) -> [u8; 3] {
        let i = ((y * self.h / 1080) * self.w + x * self.w / 1920) * 4;
        [self.bgra[i + 2], self.bgra[i + 1], self.bgra[i]]
    }

    fn number(&self) -> Option<u16> {
        (0..16).try_fold(0, |n, bit| match self.at(bit * 32 + 16, 16)[1] {
            180.. => Some(n | 1 << bit),
            0..=70 => Some(n),
            _ => None,
        })
    }
}

#[derive(Default)]
struct Seen {
    /// (when, the page's picture number, the click square is white)
    pictures: Vec<(Instant, Option<u16>, bool)>,
    last: Option<Picture>,
    error: Option<String>,
}

/// Looks at a window through Windows' own capture, as the network output does.
pub struct Watch {
    seen: Arc<Mutex<Seen>>,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Watch {
    pub fn start(hwnd: isize) -> Self {
        let seen = Arc::new(Mutex::new(Seen::default()));
        let stop = Arc::new(AtomicBool::new(false));
        let (s, st) = (Arc::clone(&seen), Arc::clone(&stop));
        let thread = std::thread::spawn(move || {
            let mut capture = match WgcSession::start(hwnd) {
                Ok(c) => c,
                Err(e) => {
                    s.lock().unwrap().error = Some(e);
                    return;
                }
            };
            while !st.load(Ordering::SeqCst) {
                match capture.next_frame(Duration::from_millis(100)) {
                    Ok(Some((w, h, bgra, _))) => {
                        let now = Instant::now();
                        let p = Picture { w, h, bgra };
                        let mut s = s.lock().unwrap();
                        s.pictures.push((now, p.number(), p.at(1888, 32)[1] > 128));
                        s.last = Some(p);
                    }
                    Ok(None) => {}
                    Err(e) => {
                        s.lock().unwrap().error = Some(e);
                        return;
                    }
                }
            }
        });
        Self { seen, stop, thread: Some(thread) }
    }

    pub fn square(&self) -> Option<bool> {
        self.seen.lock().unwrap().pictures.last().map(|p| p.2)
    }

    /// When the click square first had this state after `since`.
    pub fn square_since(&self, since: Instant, white: bool) -> Option<Instant> {
        let s = self.seen.lock().unwrap();
        s.pictures.iter().find(|p| p.0 >= since && p.2 == white).map(|p| p.0)
    }

    pub fn numbered(&self) -> bool {
        self.seen.lock().unwrap().pictures.last().is_some_and(|p| p.1.is_some_and(|n| n > 0))
    }

    pub fn last(&self) -> Option<Picture> {
        self.seen.lock().unwrap().last.take()
    }

    pub fn error(&self) -> Option<String> {
        self.seen.lock().unwrap().error.clone()
    }

    /// Page pictures shown per second, page pictures never shown, longest time without a new one.
    pub fn smoothness(&self) -> serde_json::Value {
        let s = self.seen.lock().unwrap();
        let mut news: Vec<(Instant, u16)> = Vec::new();
        let mut back = 0;
        for (t, n, _) in &s.pictures {
            let Some(n) = *n else { continue };
            match news.last() {
                Some(l) if l.1 == n => {}
                Some(l) if n.wrapping_sub(l.1) > 1000 => back += 1,
                _ => news.push((*t, n)),
            }
        }
        let (Some(a), Some(b)) = (news.first(), news.last()) else {
            return serde_json::Value::Null;
        };
        let time = (b.0 - a.0).as_secs_f64();
        let drawn = b.1.wrapping_sub(a.1) as usize + 1;
        let gap = news.windows(2).map(|p| (p[1].0 - p[0].0).as_millis()).max();
        serde_json::json!({
            "per_second": round((news.len() - 1) as f64 / time),
            "page_drew": drawn,
            "lost": drawn - news.len(),
            "went_back": back,
            "unreadable": s.pictures.iter().filter(|p| p.1.is_none()).count(),
            "longest_gap_ms": gap,
        })
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

pub fn round(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// How far a picture is from the page's own snapshot.
pub fn difference(got: &Picture, page: &image::RgbaImage) -> serde_json::Value {
    if (got.w, got.h) != (page.width() as usize, page.height() as usize) {
        return serde_json::json!({ "size": [got.w, got.h], "page": [page.width(), page.height()] });
    }
    let (mut sum, mut squares, mut far) = (0u64, 0u64, 0u64);
    for (g, p) in got.bgra.chunks_exact(4).zip(page.pixels()) {
        let d = [g[2].abs_diff(p.0[0]), g[1].abs_diff(p.0[1]), g[0].abs_diff(p.0[2])];
        sum += d.iter().map(|v| u64::from(*v)).sum::<u64>();
        squares += d.iter().map(|v| u64::from(*v).pow(2)).sum::<u64>();
        far += u64::from(d.iter().any(|v| *v > 24));
    }
    let pixels = (got.w * got.h) as f64;
    let mse = squares as f64 / pixels / 3.0;
    serde_json::json!({
        "mean_difference": round(sum as f64 / pixels / 3.0),
        "pixels_off_percent": round(far as f64 / pixels * 100.0),
        "psnr_db": if mse == 0.0 { serde_json::json!("same") } else { serde_json::json!(round(10.0 * (65025.0 / mse).log10())) },
    })
}
