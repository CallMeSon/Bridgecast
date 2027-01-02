# Bridgecast Rust/Tauri performance prototype benchmark

Standalone release-mode harness in `tauri/bench/`. Production Rust code under `tauri/src-tauri/src/` and the Electron app were not modified.

## Reproduction

```sh
cd tauri/bench
cargo test --release --offline     # 12 correctness tests
cargo run --release --offline      # full benchmark, writes results.json (~48 s)
# optional: cargo run --release --offline -- --warmup 1 --iterations 7
```

Target dir is inherited from `tauri/.cargo/config.toml` (`C:/Users/PC/.cache/bridgecast-target`). Dependencies: `serde`, `serde_json`, `image` (png+jpeg), `std` for threading.

## Machine (measured by the harness)

| Item | Value |
| --- | --- |
| OS / arch | Windows 11 Pro (`windows`, `x86_64`), NT 10.0.26300.0 |
| CPU | AMD Ryzen 5 5600 6-Core Processor, 12 logical CPUs |
| RAM | 15.92 GB |
| Toolchain | rustc 1.100.0 (2026-11-09), `--release` (`lto = "thin"`, `codegen-units = 1`) |

## Method (measured facts)

- 1 unmeasured warmup run + 5 measured iterations per case, `std::time::Instant`.
- `min`, `median`, `p95`, `max`, `mean` are across iterations; `p95` is linear interpolation at rank `0.95 * (n - 1)` on sorted samples.
- Allocations are counted by `CountingAllocator` (a `System` delegate with a thread-local opt-in counter).
- `% change = (prototype - baseline) / baseline * 100`; negative is faster/smaller.
- Machine-readable detail (every sample, stat, byte and allocation count): `tauri/bench/results.json`.

## Measured results

### 1. Program state broadcast / IPC serialization (1000 broadcasts per iteration)

Baseline: serialize full `ProgramState` (equivalent realistic struct mirroring `program-rs` `S_REDUCE_OUT` / `S_RECONCILE_OUT`, 1/10/50 decks) to JSON, copy + UTF-16 encode for 1/3/5 windows. Prototype: versioned delta patch built at the mutation site + full resync every 32 broadcasts.

| Decks × Windows | Baseline µs/op (median; p95; min–max) | Prototype µs/op (median; p95; min–max) | Δ median | Bytes sent (1000 ops) | Δ bytes | Allocs (1000 ops) |
| --- | --- | --- | --- | --- | --- | --- |
| 1 × 1 | 4.42; 4.70; 3.96–4.75 | 0.58; 0.96; 0.57–0.96 | **−86.9%** | 913,432 → 74,069 | −91.9% | 8,482 → 6,095 |
| 1 × 3 | 9.47; 10.69; 7.60–10.94 | 1.39; 1.80; 1.17–1.88 | **−85.4%** | 2,740,296 → 222,207 | −91.9% | 16,482 → 14,077 |
| 1 × 5 | 12.63; 13.33; 11.68–13.37 | 1.89; 1.94; 1.82–1.96 | **−85.1%** | 4,567,160 → 370,345 | −91.9% | 24,482 → 22,059 |
| 10 × 1 | 13.02; 13.80; 12.77–13.86 | 0.79; 1.00; 0.77–1.04 | **−93.9%** | 3,739,432 → 161,675 | −95.7% | 10,554 → 6,229 |
| 10 × 3 | 28.64; 29.69; 28.41–29.83 | 1.78; 1.98; 1.75–1.99 | **−93.8%** | 11,218,296 → 485,025 | −95.7% | 18,554 → 14,211 |
| 10 × 5 | 41.95; 42.05; 41.66–42.06 | 2.70; 2.76; 2.68–2.77 | **−93.6%** | 18,697,160 → 808,375 | −95.7% | 26,554 → 22,193 |
| 50 × 1 | 50.48; 52.37; 49.48–52.77 | 2.07; 2.14; 1.92–2.15 | **−95.9%** | 16,299,432 → 551,035 | −96.6% | 12,874 → 6,611 |
| 50 × 3 | 115.80; 117.34; 114.98–117.42 | 4.59; 4.73; 4.52–4.75 | **−96.0%** | 48,898,296 → 1,653,105 | −96.6% | 20,874 → 14,593 |
| 50 × 5 | 183.65; 189.74; 181.16–189.94 | 7.29; 7.57; 7.08–7.62 | **−96.0%** | 81,497,160 → 2,755,175 | −96.6% | 28,874 → 22,575 |

**Verdict: better** (−85% to −96% µs/op; 92–97% fewer bytes; 10–49% fewer allocations).

### 2. Frame pacing & multi-window picture delivery (10 s simulated timeline per iteration)

Baseline mirrors `net/clock.rs` (absolute due times, latest-wins, `MAX_LATE_FRAMES = 2`) + `slideshow/frames.rs` (3-place shared-memory triple buffer, `MIN_FRAME_GAP = 16.667 ms`, `ANSWER_LIMIT = 250 ms`, per-viewer `format!` + UTF-16 encode). Prototype: borrow `last` on static repeats (no Arc clone), reusable UTF-16 notification scratch for the whole viewer batch, O(1) 2-slot `free_place` fast path.

| Case × viewers | Baseline wall ms (median; min–max) | Prototype wall ms (median; min–max) | Δ median | p95 tick µs base / proto | Achieved fps* base / proto | Sim. fps (drops) | Bytes copied/s MB base / proto |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1080p30 × 2 | 117.5; 116.6–118.4 | 118.6; 117.6–123.9 | +0.9% | 837 / 852 | 2552 / 2529 | 30.0 (0) | 10,599 / 10,416 |
| 1080p30 × 4 | 118.8; 118.7–128.8 | 117.5; 116.6–122.1 | −1.1% | 871 / 842 | 2525 / 2553 | 30.0 (0) | 10,302 / 10,511 |
| 1080p60 × 2 | 251.3; 235.6–286.7 | 256.6; 239.6–278.8 | +2.1% | 973 / 1021 | 2388 / 2338 | 60.0 (0) | 9,691 / 9,515 |
| 1080p60 × 4 | 266.2; 257.7–278.7 | 270.6; 264.3–290.5 | +1.6% | 1010 / 1065 | 2254 / 2218 | 60.0 (0) | 9,362 / 9,053 |
| 4K30 × 2 | 494.6; 465.0–574.2 | 528.9; 497.5–600.7 | +6.9% | 3825 / 4075 | 607 / 567 | 30.0 (0) | 9,806 / 9,297 |
| 4K30 × 4 | 545.8; 526.1–655.3 | 540.7; 510.7–565.5 | −0.9% | 4539 / 4019 | 550 / 555 | 30.0 (0) | 8,670 / 9,262 |

\* `achieved_fps` = simulated ticks delivered per wall second (CPU headroom of the simulated path), **not** real display fps. Notification count is identical in both variants (300/600/600/1200/300/600); notification traffic is 0.004–0.096 MB/s.

**Verdict: equal** (−1.1% to +6.9%; within run-to-run memory-bandwidth noise). The per-tick cost is dominated by filling a reusable staging buffer and copying it into shared memory (~9–10.6 GB/s aggregate), so removing two Arc clones and per-viewer message allocations does not move wall time.

### 3. Library metadata I/O (100 single-deck changes per iteration)

Baseline mirrors `settings::write_json_atomic`: `to_string_pretty` + unique `.tmp` + `fs::rename` for both `events.json` and the changed `decks/<id>/deck.json` on every change. Prototype: atomic write of only the changed `deck.json` + compact JSONL journal append, with compaction (full `events.json` rewrite + journal truncation) every 32 changes. A test verifies both produce identical effective state (`load_effective` replays the journal).

| Decks | Baseline ms/change (median; min–max; p95/chg) | Prototype ms/change (median; min–max; p95/chg) | Δ median | Bytes written (100 changes) | Δ bytes |
| --- | --- | --- | --- | --- | --- |
| 10 | 1.285; 1.229–1.661; 1855 µs | 1.252; 0.803–1.386; 1878 µs | −2.6% | 414,740 → 382,658 | −7.7% |
| 50 | 1.392; 1.255–1.588; 1841 µs | 1.026; 0.842–1.203; 1424 µs | **−26.3%** | 526,740 → 386,018 | −26.7% |
| 200 | 1.439; 1.183–1.609; 1856 µs | 0.911; 0.827–1.190; 1409 µs | **−36.6%** | 946,740 → 398,618 | −57.9% |

**Verdict: better for ≥50 decks** (−26% to −37%, −27% to −58% bytes), **equal at 10 decks** (−2.6%, within noise; both do 1 atomic deck write, and `events.json` is still small).

### 4. Thumbnail generation (100 × 1920×1080 PNG → 320 px JPEG q80)

Identical `make_thumb` (mirror of `library::write_thumbnail` up to the `.jpg` file write) in both variants; prototype uses `std::thread::scope` chunking across 12 logical CPUs.

| Variant | Wall ms (median; p95; min–max) | Throughput slides/s (median) | Speedup |
| --- | --- | --- | --- |
| Baseline (sequential) | 1253.5; 1301.0; 1219.3–1304.4 | 79.78 | 1.00× |
| Prototype (12 threads) | 264.0; 276.9; 256.9–279.0 | 378.79 | **4.75× (−78.9%)** |

Fixture set: 100 generated 1080p slides, 4,085,895 PNG bytes total (~41 KB/slide). Output bytes are identical between variants (asserted).

**Verdict: better** (4.75× throughput).

## Interpretation (not measured data)

- **Worth a real implementation in `tauri/src-tauri/`:**
  1. **Delta/patch state broadcast** — largest and most consistent win across all 9 configurations, with a proportional reduction in IPC bytes and allocations. Requires the reducer/state owner to expose changed fields plus a version and periodic full resync for late-joining windows.
  2. **Parallel thumbnail generation** — 4.75× with `std::thread` only. Low risk because each slide produces an independent `.jpg` via atomic temp+rename; apply a bounded thread count to avoid starving capture/clock threads on 4K.
  3. **Incremental library metadata** — worthwhile once a library grows past ~50 decks; for tiny libraries the extra journal code buys little. Needs journal replay + compaction correctness work before adoption.
- **Not worth implementing for CPU reasons:** the target-2 frame-path micro-optimizations (Arc-clone avoidance, batched UTF-16 messages, 2-slot `free_place`). The simulated CPU cost is dominated by raw pixel memory bandwidth. They could still matter if real WebView2 `PostWebMessageAsString` latency turns out to be the bottleneck — that requires a live-profile check on real WebView2 windows.

## Harness limits

- No WGC capture, WebView2 / `PostWebMessageAsString`, HDMI, OMT or NDI calls; UTF-16 encoding + a hash sink stands in for WebView2 message marshalling, and frame pacing uses a virtual clock while executing real per-tick CPU/memory work.
- Target 1 uses an equivalent realistic `ProgramState` struct rather than linking `program-rs` (which pulls `napi`/`mimalloc` and defines the state as JS-shaped `serde_json::Value`); the delta prototype assumes the mutation site knows which fields changed.
- Target 2 uses a reusable staging buffer for the simulated capture (real WGC reuses mapped texture memory); the clock's `Arc` holds a 64-byte frame descriptor so Arc-clone behaviour is measured without unrealistic 33 MB per-frame heap churn.
- Target 3 uses an atomic counter for unique `.tmp` names instead of `uuid`, and excludes `crash::crashing()` guard and fsync (matching `settings::write_json_atomic`'s actual I/O). The journal append uses no fsync to stay parity with baseline.
- Target 4 excludes the final `.jpg` atomic disk write from both variants; the PNG fixtures are synthetic slide-like images (4.1 MB total), so decode cost scales with real PNG complexity rather than exact customer slides.
