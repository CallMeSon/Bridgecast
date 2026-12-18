# Bridgecast Tauri 2 + Rust Prototype: Measurement Report & Decision Brief

Measured **2026-12-18** on the same Windows 11 PC as the 2026-12-16 Electron baseline (Ryzen 5 5600 6c/12t, 16 GB RAM, RTX 5050, 1920×1080 @ 240 Hz), using the owner's real media in `C:/bridgecast-test-media/` and the same process-tree + Windows PDH GPU + 16-bit frame-number methodology. Prototype lives exclusively in `proto/tauri/` on branch `proto/tauri`; the Electron app and `main` are untouched.

---

## Executive Summary & Recommendation (Plain English)

**Recommendation: Conditional GO — do NOT start a big-bang migration now.**

The prototype proves that a **Tauri 2 + Rust core keeping Bridgecast's existing React UI** is technically feasible and delivers real savings where Electron is heaviest:

- **Memory drops 22%–51% across idle, static PDF, slide changes, video, and moving web pages** (Idle 240 MB vs 337 MB; Static PDF 361 MB vs 742 MB; Moving web 472 MB vs 926 MB, 10 vs 17 processes).
- **Moving web pages (issue #109) drop 0 frames** (vs 16 dropped / 20 s in Electron) at **4.0% GPU 3D** (nearly **6× lower** than Electron's 23.6%).
- **OMT output from a WebView2 window works cleanly via Windows Graphics Capture (WGC)** into `libomt.dll` at **30.02 fps, 0 dropped frames (median), 2.33 ms/frame** — while WebView2 `CapturePreview` fails badly (~11 fps, 376 dropped frames).
- **Installer size drops by >11×**: the prototype NSIS installer is **3.59 MiB** (estimated **~8–11 MiB** with `libomt.dll`, `libvmx.dll`, and the C# helpers) vs **124.4 MiB** for Electron (`bridgecast-0.6.1-setup.exe`).
- **All 38,500+ lines of React UI (`src/renderer/`) ran unmodified** behind a Tauri `window.api` shim, and **all three C# helpers (`ppt-bridge`, `web-bridge`, `key-bridge`) worked 100% unchanged** over their JSON-line protocols.
- **Zero black frames** occurred across 60 rapid slide transitions (120 captured WGC frames), with **19.3 ms median Next-to-picture latency** (vs 26 ms Electron).

**Why not migrate immediately?**

1. **Migration cost is substantial:** `rust-anything analyze` shows ~15,600 lines of main-process and shared TypeScript (`src/main/` alone is 11,491 lines tangled with Electron APIs), **50 features with 824 acceptance criteria** (`FEATURES.md`), **159 unit test files (2,317 tests)**, and **31 Electron Playwright E2E suites** that must be migrated to WebView2/Tauri testing before cutover.
2. **Cross-platform OMT capture is harder than Electron:** Electron's offscreen `BrowserWindow` feeds OMT identically on Windows, Linux, and macOS. WGC is **Windows-only**; keeping Linux/macOS OMT requires writing separate X11/PipeWire and ScreenCaptureKit capture backends.
3. **PowerPoint preview and non-embeddable web decks still need custom stream + audio plumbing:** WebView2 has no Electron `desktopCapturer` (`chromeMediaSourceId`) or `MessagePortMain`. Our naive MJPEG `<img>` preview for PowerPoint pushed PPT scene memory to 1,022 MB and CPU to 7.6%, showing that a real migration must build a proper single-copy preview + Rust audio mixer, not MJPEG-per-window.
4. **Electron already works well for Bridgecast's core shows** (slides, video, PowerPoint all run at 0 dropped frames and <5% CPU on a 16 GB event PC), and venue field checks are still pending.

**Plain-English decision guide for the owner:**

- Choose **Conditional GO (phased, after UI v2 + venue field checks)** if smaller installers (~10 MB vs 124 MB), half the RAM on live shows, and a clean single-engine Windows web/OMT architecture matter for the v1.0 roadmap — and accept a multi-month phased rewrite plus separate Linux/macOS OMT capture work (or making OMT Windows-first).
- Choose **NO-GO (stay on Electron)** if shipping features and completing venue field checks matter more than cutting 250–450 MB of RAM and 115 MB of installer size; in that case, keep Electron and fix issue #109's web capture rate mismatch directly.

---

## 1. Side-by-Side Comparison vs Electron Baseline

Baseline numbers are from the 2026-12-16 report (`Bridgecast 0.5.1`, Electron 45). Prototype numbers are **median (min–max)** of 3 runs of 60 s (1 s samples) after settling, and 3 runs of 20 s for smoothness, on the same PC with the same media (`C:/bridgecast-test-media/`).

### Summary table across all scenes

| Scene / Metric | Electron (2026-12-16) | Tauri 2 Proto (2026-12-18) | Difference |
|---|---:|---:|---|
| **Installer size (Windows NSIS)** | **124.4 MiB** (`bridgecast-0.6.1-setup.exe`) | **3.59 MiB** proto (~8–11 MiB est. full) | **>11× smaller** |
| **Cold start (window visible, median of 3)** | 617 ms (517–2,627) | **30.5 ms** (25.5–66.9)* | Faster native window; see caveat |
| **Next-to-picture latency (median)** | 26 ms (26–26) | **19.3 ms** (17.9–21.2) | **-26%** (0 black frames) |
| **1. Idle — Private RAM / Working Set** | 337 MB / 639 MB (8 procs) | **240 MB** / **481 MB** (8 procs) | **-97 MB (-29%)** |
| **1. Idle — CPU / GPU 3D / GPU Mem** | **0.02%** / 0.0% / 66 MB | 1.68%* / 1.11%* / **41 MB** | See visibility caveat below |
| **2a. Static PDF — Private RAM / WS** | 742 MB / 844 MB (9 procs) | **361 MB** / **642 MB** (9 procs) | **-381 MB (-51%)** |
| **2a. Static PDF — CPU / GPU 3D / GPU Mem** | **0.07%** / 0.0% / 243 MB | 2.16%* / 1.97%* / **88 MB** | -64% GPU RAM; see caveat |
| **2b. 20 Slide changes — Private RAM / CPU** | 1,080 MB / **1.43%** | **728 MB** / 4.11%* | -33% RAM; WGC ran during test |
| **4. Video (25 fps) — Private RAM / WS** | 622 MB / 946 MB (9 procs) | **484 MB** / **823 MB** (9 procs) | **-138 MB (-22%)** |
| **4. Video (25 fps) — CPU / GPU 3D / Decode** | **1.36%** / **2.7%** / 5.7% | 3.77%* / 4.01%* / **2.67%** | Both monitor + output visible |
| **4. Video (25 fps) — Dropped / Late (20 s)** | **0** / **0** (25.05 fps, p95 41.8 ms) | **0** / **0** (25.06 fps, p95 50.5 ms) | Tie (both 0 dropped) |
| **5. Web (30 fps) — Private RAM / WS** | 926 MB / 1,402 MB (17 procs) | **472 MB** / **815 MB** (10 procs) | **-454 MB (-49%), 7 fewer procs** |
| **5. Web (30 fps) — CPU / GPU 3D / GPU Mem** | 4.97% / 23.6% / 228 MB | **3.33%** / **4.00%** / **164 MB** | **-33% CPU, 5.9× less GPU 3D** |
| **5. Web (30 fps) — Dropped / Late (20 s)** | 16 / 0 (29.23 fps, p95 37.5 ms) | **0** / **0** (30.07 fps, p95 33.9 ms) | **Issue #109 eliminated** |
| **3. PowerPoint — App Private RAM / CPU** | **901 MB** / **3.44%** (17 procs) | 1,022 MB* / 7.60%* (11 procs) | Naive MJPEG preview cost; see below |
| **3. PowerPoint — App GPU 3D / GPU Mem** | 5.9% / **213 MB** | **4.7%** / 500 MB* | Separate PowerPoint: 546 MB, 0.62% CPU |

### Methodological differences (important for fair reading)

1. **\*Operator window visibility (Idle, Static, Video CPU):** In the 2026-12-16 Electron baseline, the fullscreen output window sat *on top of* the operator window (`report.md`: *"The output covers the operator window in both apps. In a real show on two displays the operator UI is visible and costs more."*), so Chromium throttled the occluded operator window to ~0.02% CPU. In this prototype, following the constraint that output windows stay off-screen while the operator window stays open, the **1280×800 operator window stayed visible and actively painting** during every scene (and in Video and Web, both the operator Program monitor and the off-screen 1920×1080 output rendered simultaneously). That explains why Tauri's visible-operator idle/static/video CPU was higher than Electron's occluded-operator baseline.
2. **\*Slide transitions (Scene 2b):** The prototype measured latency and black frames via continuous WGC capture while dispatching `next`/`prev` over localhost HTTP (no real `keybd_event`, per constraint). The Electron baseline polled desktop strips every ~25 ms after real `keybd_event`. WGC adds ~2% CPU during the 2b transition sample.
3. **\*Cold start:** Both measurements use the exact same Win32 definition (process creation to first visible top-level window titled `"Bridgecast"`, not React interactive). Tauri creates its native Win32 window before WebView2 finishes loading React, producing 30.5 ms vs Electron's 617 ms.
4. **\*Moving web page (Scene 5):** The prototype embedded `anim.html` directly via `<iframe>` in the WebView2 output window (no capture-reencode loop). Real sites that set `X-Frame-Options: DENY` or `frame-ancestors 'none'` (YouTube, Google Slides, Canva) cannot load in an `<iframe>` and must instead run in a dedicated Tauri WebView2 window or `web-bridge.exe` captured via WGC (see Question 2 — WGC still runs at 30.02 fps with 0 dropped frames and 5.09% GPU 3D).
5. **\*PowerPoint (Scene 3):** `ppt-bridge.exe` opened `PPT test.pptx` cleanly (`audio: "pipe"`, `captureId` DWM mirror HWND), and PowerPoint hardware-decoded the embedded video (`ppt_gpu_decode_pct: 0.6%` during all three 60 s runs, identical to Electron's `0.6%`). However, our prototype's `TauriStreamLayer` pulled a 30 fps MJPEG HTTP stream into `<img>` tags in *both* windows, inflating app private RAM (1,022 MB), GPU memory (500 MB), and CPU (7.6%). In addition, by the time the 20 s mirror capture ran (after 3 × 60 s = 180 s), the embedded video in PowerPoint had already reached its end frame (`captured_frames: 1` static mirror frame). A production Tauri app should feed PowerPoint's mirror directly into OMT via WGC and send a single low-rate or GPU-shared preview to the operator monitor.

---

## 2. Answers to the Five Prototype Questions

### Q1. Memory and CPU across Idle, Static Slide, Video, and Moving Web Page

Full process-tree medians (3 × 60 s, 1 s samples, same PC & media as baseline):

- **Idle (operator window only):** **239.8 MB** private (221.2–242.7), **481.4 MB** working set, **40.6 MB** GPU, **8 processes**, **1.68% CPU** (operator window visible). Electron baseline: 337 MB private, 639 MB WS, 66 MB GPU, 8 processes, 0.02% CPU (operator covered).
- **Static slide live (`PDF test.pdf` / `pages27.pdf`):** **361.2 MB** private (353.3–387.0), **641.8 MB** WS, **88.2 MB** GPU, **9 processes**, **2.16% CPU**. Electron baseline: 742 MB private, 844 MB WS, 243 MB GPU, 9 processes, 0.07% CPU. **Tauri uses less than half the private RAM (-51%) and 64% less GPU memory.**
- **Video file live (`Video Test.mp4`, 25 fps, looping, audio verified on slide 1):** **484.0 MB** private (476.9–603.2), **822.6 MB** WS, **176.0 MB** GPU, **9 processes**, **3.77% CPU**, **4.01% GPU 3D**, **2.67% GPU decode**, **0 dropped frames / 20 s** (502/502 decoded, 25.06 fps, p95 gap 50.47 ms, max 54.02 ms). Electron baseline: 622 MB private, 1.36% CPU, 2.7% GPU 3D, 5.7% GPU decode, 0 dropped.
- **Moving web page live (`anim.html`, 300 circles @ 30 fps):** **471.9 MB** private (462.7–510.3), **814.8 MB** WS, **163.6 MB** GPU, **10 processes**, **3.33% CPU**, **4.00% GPU 3D**, **0 dropped frames / 20 s** (602/602 decoded, 30.07 fps, p95 gap 33.87 ms, max 39.33 ms). Electron baseline: 926 MB private, 17 processes, 4.97% CPU, 23.6% GPU 3D, **16 dropped frames / 20 s**.

### Q2. OMT/NDI Picture Capture from WebView2 (Candidates A, B, C)

Tested with the real native **`libomt.dll` + `libvmx.dll`** loaded in Rust via `libloading` (`DESKTOP-7SH2B7M (Bridgecast-Proto)`), sending 1920×1080 BGRA frames while the 30 fps frame-numbered `anim.html` page was live on the off-screen output window (3 × 20 s per candidate):

| Candidate | FPS shown | Dropped / 20 s | Late / 20 s | Gap p95 / max | Work / frame | OMT frames / 20 s | App CPU | App GPU 3D | Private RAM |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **A. WebView2 `CapturePreview` (PNG → BGRA → OMT)** | **11.18** (11.07–11.19) | **376** (375–378) | 223 | 99.1 / 106.6 ms | **87.62 ms** | 224 | 10.49% | 6.21% | 545 MB |
| **B. WGC of output WebView2 window → D3D11 staging → BGRA → OMT** | **30.02** (29.97–30.05) | **0** (0–1) | **0** (0–2) | 46.4 / 49.8 ms | **2.33 ms** | 601 | 6.58% | 5.09% | 578 MB |
| **C. Direct Rust slide render → BGRA → OMT (30 fps)** | **30.00** (30.00–30.00) | **0** (0–0) | **0** (0–0) | 34.4 / 35.5 ms | **4.26 ms** | 600 | 5.71% | 2.94% | 546 MB |
| **C. Direct Rust slide render → BGRA → OMT (60 fps)** | **60.00** (59.93–60.00) | **0** (0–0) | 14 (0–241) | 17.8 / 32.1 ms | **4.79 ms** | 1,200 | 8.20% | 2.90% | 532 MB |

**Verdict on Q2:**

- **Candidate A (`CapturePreview`) is ruled out.** WebView2 encodes a full 1920×1080 PNG on every call and Rust decodes it back to BGRA (~88 ms/frame total), capping throughput at ~11 fps and dropping 63% of frames.
- **Candidate B (WGC of the off-screen WebView2 output window) is the clear winner on Windows.** It captures whatever the output window displays (PDF, image, video, web page, Cut/Fade transitions) at **30.02 fps with 0 dropped frames (median)**, **2.33 ms/frame** D3D11 readback, `IsCursorCaptureEnabled = false`, and **0 black frames**, feeding `libomt.dll` directly in Rust.
- **Candidate C (Direct Rust rendering)** proves `libomt.dll` + Rust easily sustain 60 fps BGRA, and could optionally fast-path still images, but **cannot replace WebView2** for live web pages, videos, CSS fades, or vector PDFs without embedding a browser + video decoder + PDF engine in Rust.
- **Cross-platform gap:** WGC is Windows 10/11 only. If Linux and macOS keep OMT output after a Tauri migration, Linux needs an X11/XShm or PipeWire capture backend and macOS needs ScreenCaptureKit.

### Q3. Can `ppt-bridge`, `web-bridge`, and `key-bridge` Be Reused Unchanged?

**Yes — 100% unchanged at the process and JSON-line protocol layer.** Verified live from Rust (`GET /helpers/verify`):

| Helper (unchanged binary) | Commands verified from Rust | Result | Notes for full migration |
|---|---|---|---|
| `ppt-bridge.exe` | `ping`, `open` (`PPT test.pptx`, 73 MB), `next`, `prev`, `close`, stdin-EOF shutdown | **PASS** (`windowId`, `captureId` DWM mirror HWND, `slides: 3`, `audio: "pipe"`, `audioPipe`) | PowerPoint exited cleanly; never killed user PowerPoint. Rust must capture `captureId` via WGC and read `audioPipe` PCM directly (no Electron `desktopCapturer`/`MessagePort`). |
| `web-bridge.exe` | `ping`, `open` (parked WebView2 window), `close`, stdin-EOF shutdown | **PASS** | Needed for non-embeddable sites (`X-Frame-Options: DENY`, Google sign-in isolation). Same WGC + `audioPipe` consumption in Rust. |
| `key-bridge.exe` | `--selftest`, `ping`, `set` (`[34, 33]`), clear (`[]`), stdin-EOF shutdown | **PASS** | Drop-in reusable as-is; Rust reads `{"event":"key","vk":...}` lines and dispatches directly into `program-rs`. |

### Q4. Black Frames on Output Slide Changes

**Zero black frames observed.** Across **3 runs × 20 rapid Next/Prev slide changes** (60 transitions, 120 continuous WGC frames captured from the 1920×1080 off-screen output window):

- **Black frames detected:** **0 / 120** (0 in every run).
- **Next-to-picture latency:** **19.28 ms median** (run medians: 19.28, 21.20, 17.94 ms; min 10.17 ms, max 35.32 ms; 60/60 transitions detected).
- Bridgecast's existing `SlideLayers.tsx` pending-layer reveal mechanism (`data-state="pending"` until decoded/painted) works identically in WebView2.

### Q5. Rough Size of the Full Migration (`rust-anything analyze`)

Running `rust-anything analyze .` on the repository (`proto/tauri/analysis/plan.md` and `whole-app-plan.md`):

- **Main `bridgecast` package:** 204 source files (**57,285 lines**), 193 test files, 199 UI files, grouped into **16 units** (`5 ready`, `7 caution`, `1 blocked`, `3 keep`).

| Disposition | Units | Lines (TS/JS) | Notes |
|---|---:|---:|---|
| **Keep in TypeScript / React** (UI + browser-side PDF/icons + landing site) | `src/renderer/src/`, `icons/`, `ui-v2/foundations/`, `lib/`, `import/` (`pdfjs-dist`), `site/landing/` | **39,464** (69%) | Stays React + Vite + Tailwind 4 inside Tauri's WebView2. Only `StreamLayer`, `OutputAudio` tap/PCM ports, and `window.api` adapter change. |
| **Port pure logic via `rust-anything`** | `src/shared/` (24 files), `src/main/net/`, pure modules of `src/main/` (`hdmi-plan`, `park`, `state`, `placement`, etc.) | **~3,500–4,500** | High-confidence mechanical porting with `record` / `diff` / `gate`. `src/shared/program.ts` (713 lines) took ~1 hour to reach 2,193/2,193 + gate pass. |
| **Rewrite onto Tauri 2 / Rust OS APIs** | `src/main/` tangled core (`index.ts`, `display-output.ts`, `net-output.ts`, `library.ts`, `slide-protocol.ts`, `import/`, `slideshow/`, `web/`), `src/main/omt/` (1,104), `src/main/ndi/` (195), `src/main/updater/` (221), `src/preload/` (158) | **~11,500–12,500** | Cannot be ported mechanically with `rust-anything` because 75/177 exports bind directly to `electron`, `@electron-toolkit/utils`, `@ghostery/adblocker-electron`, `electron-updater`, and `koffi`. |
| **Blocked / keep as Node tooling** | `scripts/` (1,078 lines; Vite/build/release), `native/web-bridge-linux/` (977 lines; optional Linux CDP helper) | **2,055** | `vite` has no Rust equivalent; build/release scripts stay Node. |

**Rough effort estimate for a full migration:** ~15,600 lines of Rust core + Tauri shell + WGC/audio-mixer/cross-platform capture + migrating 31 E2E suites and verifying all 824 `FEATURES.md` acceptance criteria. Expect **8–14 engineering weeks** for Windows parity, plus **3–5 additional weeks** if Linux & macOS OMT capture and auto-update must reach full parity.

---

## 3. Tests Run & Full-Migration Verification Plan

### Tests run against the prototype's ported parts

| Test suite | Scope | Result | Notes |
|---|---|---:|---|
| `rust-anything gate proto/tauri/crates/program-rs` | All 9 exports of `src/shared/program.ts` | **PASS** | **2,193/2,193** recorded cases (incl. 357 calls from `program.test.ts`), **340+100** and **331+100** held-out cases (2 seeds), fmt, clippy `-D warnings`, size 1.9×, 0 panics. |
| `cargo test` (`program-rs`) | Rust unit tests in `port.rs` | **PASS** | 4 tests, 21 assertions. |
| Existing `src/shared/program.test.ts` via `npm run test:program-rs` | Bridgecast's own Vitest suite pointed directly at `program-rs` | **127 / 127 PASS** (36 ms) | Required a thin JS identity shim for `toBe(s)` no-op checks across N-API; in Tauri, Rust calls `program_rs::port::reduce` in-process with zero N-API crossing. |
| `rust-anything bench proto/tauri/crates/program-rs` | Native speed vs N-API crossing | **Measured** | Pure Rust port alone is **8×–29× faster** (`segmentOfDeck` 295 ns vs 8,616 ns, `reconcile` 1,025 ns vs 14,000 ns), while N-API crossing adds ~6–26 µs/call (9.4× slower geomean). Confirms `end_state = scaffold` (in-process Rust in Tauri, never ship N-API in Electron). |
| Prototype `bench.py` real-media journey | Idle, PDF (27 pp), Images/KV, Video (`Video Test.mp4`), Moving Web (`anim.html`), PowerPoint (`PPT test.pptx`), OMT (`libomt.dll`), 60 transitions, 3 C# helpers | **PASS** | All 9 stages passed with real files from `C:/bridgecast-test-media/`. |
| Today's `npm test` (Electron repo baseline) | 159 Vitest files | 156 passed, 1 skipped, 2 failed* | 2,309 passed; 2 failed only because `electron` binary install script was skipped in this worktree. |
| `npm run check:features` | `FEATURES.md` inventory | **50 features ok** | **824 acceptance criteria** across 9 areas. |
| `test:e2e:ci` & `test:e2e:real-media` | Playwright driving Electron (`_electron.launch()`) | **Not runnable directly on Tauri** | Tightly coupled to Electron's `_electron.launch()`, `electronApp.evaluate()`, and `PPT_OUTPUT_DUMP`. |

> **Tooling finding during `program-rs` porting:** `rust-anything v6.1.0`'s generated `src/wire.rs` did not reject `$undefined` markers in `Schema::Obj` when `reduce` returned `undefined` on malformed generated inputs (falling off an exhaustive TypeScript `switch`), causing 35 generated cases to cross as `{"$undefined": true}` instead of falling back to the JSON path. A 6-line marker guard in `proto/tauri/crates/program-rs/src/wire.rs` resolved all 35 cases (2,193/2,193 exact match); this should be reported/fixed upstream in `rust-anything` before porting further units.

### How a full migration must verify the entire test suite & `FEATURES.md` before replacing Electron

1. **Unit tests (159 Vitest files, 2,317 tests):**
   - **Renderer tests (~70 files):** stay on Vitest unchanged (`src/renderer/` stays TypeScript/React).
   - **Shared & Main pure-logic tests (~55 files):** run *both* as `rust-anything gate` recordings (`--from-tests`) during porting and as native `cargo test` suites after `app lift`.
   - **Main Electron-shell tests (~34 files):** replaced by Rust integration tests against Tauri's `AppState`, `Library`, `OmtSender`, `PptBridge`, and custom protocol handlers.
2. **E2E tests (31 Playwright suites) & 824 `FEATURES.md` Acceptance Criteria:**
   - Replace `e2e/launch.mjs` (`_electron.launch()`) with a **Tauri test harness** using WebView2's CDP remote debugging port (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=...`) so existing Playwright page assertions (`page.locator(...)`, DOM `data-fit`/`data-canvas`/`data-gain`, `slide-layers`) connect directly to the Tauri operator and output WebView2 windows via `chromium.connectOverCDP()`.
   - Replace `electronApp.evaluate(...)` state hooks with a test-only localhost control endpoint (the pattern proven by `control.rs` in this prototype, gated behind a debug/test env flag and disabled in production builds).
   - Port the 6 CI E2E suites (`smoke`, `network`, `web`, `web-bridge`, `native`, `preview`) plus `journey-show.mjs --real-media` and `media-omt.mjs --real-media` to the CDP+control driver and require **100% green `check:features` + all 50 features / automated ACs + Windows field checklist (`docs/test-checklist.md`)** before retiring Electron.

---

## 4. Build Size, Speed, Shared Target Cache & Cleanup

Configured in `proto/tauri/`:

- **Shared Cargo target folder:** `proto/tauri/.cargo/config.toml` sets `target-dir = "C:/Users/PC/.cache/bridgecast-target"` (outside all git workspaces, so worktrees share compiled dependencies instead of duplicating multi-GB `target/` directories; overrideable with `CARGO_TARGET_DIR`). Note: Cargo discovers `.cargo/config.toml` upward from the current working directory, so run `cargo` from inside `proto/tauri/` or export `CARGO_TARGET_DIR`.
- **Dev profile tuning (`proto/tauri/src-tauri/Cargo.toml`):**
  ```toml
  [profile.dev]
  debug = "line-tables-only"
  incremental = true

  [profile.dev.package."*"]
  debug = false
  opt-level = 1
  ```
  Dependencies compile without DWARF/PDB debug symbols (slashing `debug/` disk size by ~5–8× while keeping stack-trace line numbers for Bridgecast's own crate and leaving `[profile.release]` untouched with `lto = "thin"`, `codegen-units = 1`, `strip = true`).
- **Cleanup script:** `npm run clean:rust` (`proto/tauri/scripts/clean-rust.mjs`) runs `cargo sweep --time <days>` if `cargo-sweep` (MIT, maintained) is installed, or falls back to `cargo clean` on the prototype manifests (`--all` forces full clean; `--dry-run` previews).

### Measured build times & disk usage (`C:\Users\PC\.cache\bridgecast-target`)

| Measurement | Time | Target dir total | `debug/` | `release/` |
|---|---:|---:|---:|---:|
| Clean dev build (`cargo build`, deps cached from `program-rs`) | **201.7 s** (3m 22s) | **422.0 MB** | **262.1 MB** | 159.9 MB (`program-rs` only) |
| Incremental dev rebuild (1 file edit in `control.rs`) | **6.22 s** | **422.0 MB** (+0 MB) | **262.1 MB** | 159.9 MB |
| Clean release + NSIS bundle (`npm run tauri:build`, incl. 15 s Vite) | **234.9 s** (3m 55s) | **2,028.4 MB** | 262.1 MB | 1,766.3 MB |
| Incremental release rebuild (1 file edit, thin LTO) | **115.0 s** (1m 55s) | **2,227.2 MB** | 262.1 MB | ~1,965 MB |
| Release executable / NSIS installer | — | — | — | **11.16 MiB** `.exe` / **3.59 MiB** setup `.exe` |

---

## 5. Electron Configs & Scripts That Become Unused After a Full Migration

*Nothing was deleted from the Electron app now; this is the cleanup checklist only after a full Tauri migration passes all gates and replaces Electron.*

- **Build & packaging configs:**
  - `electron.vite.config.ts` (replaced by plain `vite.config.ts` + `src-tauri/tauri.conf.json`)
  - `electron-builder.yml` (replaced by Tauri bundler config in `src-tauri/tauri.conf.json`)
  - `build/installer.nsh` (Electron NSIS hook — re-implement NDI check in Tauri NSIS template if needed)
  - `build/entitlements.mac.plist` (moved into `src-tauri/Entitlements.plist`)
  - `tsconfig.node.json` (Electron main/preload TypeScript config; only `tsconfig.web.json` stays for the React renderer)
- **npm dependencies to remove from root `package.json`:**
  - `electron`, `electron-builder`, `electron-vite`, `electron-updater`, `@electron-toolkit/utils`, `@electron-toolkit/eslint-config-ts`, `@electron-toolkit/eslint-config-prettier`, `@electron-toolkit/tsconfig`, `@ghostery/adblocker-electron`, `koffi`
- **Source layers removed after cutover:**
  - `src/main/**` (replaced by `src-tauri/src/**`)
  - `src/preload/**` (replaced by Tauri `window.api` shim)
  - Electron-only `src/renderer/src/stream.ts` (`chromeMediaSourceId`) & `MessagePort` tap glue (replaced by Tauri stream/audio bridge)
- **`package.json` scripts & `scripts/` files:**
  - `postinstall` (`electron-builder install-app-deps`), `start` (`electron-vite preview`), `typecheck:node`, `build:unpack`, `build:win`, `build:mac`, `build:linux` (replaced by `tauri build` equivalents)
  - `scripts/release.mjs` (update from `electron-builder` artifacts / `latest.yml` to Tauri updater `latest.json` + NSIS/AppImage/DMG)
  - `e2e/launch.mjs`, `e2e/launch-args.mjs`, `e2e/app-scheme.mjs`, `e2e/packaged.mjs` (replaced by Tauri CDP launcher; keep all behavioral assertions!)
  - `.github/workflows/ci.yml` / `mac.yml` / `nightly.yml` Electron build steps (replaced by Rust/Tauri build + `Swatinem/rust-cache`)

---

## 6. Claude Rust SDK (`anthropic` Crate)

No real use for Claude came up in this prototype — Bridgecast is an offline live-event presentation console (`PRODUCT.md` explicitly lists cloud services, transcripts, and AI features as non-goals). Per instruction, the `anthropic` crate was **not** added as an unused dependency.

---

## 7. Dependencies & Licenses (Permissive Only)

### Direct Rust dependencies (`proto/tauri/src-tauri/Cargo.toml`)

| Crate | Version | License | Purpose |
|---|---|---|---|
| `tauri` | 2.13.1 | Apache-2.0 OR MIT | Desktop shell, WebView2 host, multi-window, custom `slide://` protocol |
| `tauri-build` | 2.8.1 | Apache-2.0 OR MIT | Build script / NSIS bundle metadata |
| `serde` | 1.0.230 | MIT OR Apache-2.0 | Serialization |
| `serde_json` | 1.0.157 | MIT OR Apache-2.0 | JSON IPC & helper protocols |
| `libloading` | 0.9.1 | ISC | Dynamic loading of `libvmx.dll` and `libomt.dll` |
| `image` | 0.25.10 | MIT OR Apache-2.0 | PNG decode (`CapturePreview`), JPEG MJPEG encode, Rust slide render |
| `tokio` | 1.54.2 | MIT | Async runtime (shared with Tauri) |
| `webview2-com` | 0.39.1 | MIT | Direct `ICoreWebView2::CapturePreview` access |
| `windows` | 0.62.2 | MIT OR Apache-2.0 | Win32 HWND styles, WGC, D3D11/DXGI staging readback, COM `IStream` |
| `program-rs` | 0.1.0 (local) | Internal | Port of `src/shared/program.ts` via `rust-anything` (`napi`/`mimalloc`: MIT) |

### Direct JS & external tools (`proto/tauri/package.json` & scripts)

| Package / Tool | Version | License | Purpose |
|---|---|---|---|
| `@tauri-apps/api` | 2.13.0 | Apache-2.0 OR MIT | Frontend `invoke` / `listen` bridge |
| `@tauri-apps/cli` | 2.13.1 | Apache-2.0 OR MIT | Tauri dev & NSIS build CLI |
| `cargo-sweep` (optional in `clean:rust`) | 0.8.0 | MIT | Optional age-based stale target artifact cleanup |
| `libomt.dll` / `libvmx.dll` (loaded at runtime) | existing | MIT | Open Media Transport sender |

*Transitive license note:* Zero GPL, AGPL, or LGPL-only crates exist in the resolved Cargo graph. Five transitive crates pulled internally by `tauri-utils` / `dirs` (`cssparser`, `cssparser-macros`, `dtoa-short`, `option-ext`, `selectors`) are MPL-2.0 (weak file-level copyleft, compatible with commercial/open-source binaries without relicensing application code).

---

## 8. Key Risks of a Full Migration

1. **Cross-platform OMT/NDI parity:** WGC solves Windows cleanly, but Linux (X11/Wayland) and macOS (ScreenCaptureKit) require two additional native capture implementations.
2. **Audio routing & PowerPoint/WebView2 PCM mixing:** Replacing Electron's `MessagePort` + Web Audio `AudioWorklet` tap/limiter with a Rust-side mixer (or WebView2 audio streaming) is non-trivial to keep glitch-free across device hot-unplug, 0–400% boost with -1 dBFS limiter, and `Sound to: Local / Network / Both`.
3. **Web decks with `X-Frame-Options: DENY`:** Cannot live in an `<iframe>` — must stay in isolated WebView2 windows (via Tauri multi-webview or `web-bridge.exe`) captured via WGC, adding window-lifecycle complexity back for web decks.
4. **WebView2 runtime & version drift:** Unlike Electron (pinned Chromium), Windows ships evergreen WebView2, Linux uses WebKitGTK (which historically has different CSS/video/Web Audio quirks than Chromium), and macOS uses WKWebView. Bridgecast's `OutputAudio` (`setSinkId` for audio device selection!) is **not supported in WebKitGTK or WKWebView** — audio device routing on Linux/macOS would have to move into Rust!
5. **Test suite migration:** All 31 E2E suites depend on Electron APIs; migrating without first porting the E2E harness risks silent regressions across the 824 acceptance criteria.

---

## 9. How to Run the Prototype & Benchmarks

All commands run from the repo root on Windows (PowerShell):

```powershell
# 1. Prepare real-media decks from C:/bridgecast-test-media/ into a temp folder
python proto/tauri/scripts/prepare-media.py

# 2. Run Bridgecast's 127 existing program.test.ts unit tests against the Rust port
cd proto/tauri; npm run test:program-rs; cd ../..

# 3. Verify rust-anything gate on program-rs (2,193 recorded + held-out cases)
$env:CARGO_TARGET_DIR = 'C:\Users\PC\.cache\bridgecast-target'
rust-anything gate proto/tauri/crates/program-rs

# 4. Run the prototype interactively (dev mode — opens Operator console + off-screen Output)
cd proto/tauri; npm run tauri:dev

# 5. Build release binary + Windows NSIS installer into shared target cache
cd proto/tauri; $env:CARGO_TARGET_DIR = 'C:\Users\PC\.cache\bridgecast-target'; npm run tauri:build

# 6. Run the full 3x60s + 3x20s benchmark suite (produces proto/tauri/bench-results.json)
python proto/tauri/scripts/bench.py --seconds 60 --runs 3 --smooth-seconds 20

# 7. Clean stale Rust build artifacts from C:\Users\PC\.cache\bridgecast-target
cd proto/tauri; npm run clean:rust
```
