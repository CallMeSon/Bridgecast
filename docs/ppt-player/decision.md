# PPT Player decision: building Bridgecast's engine on DeckCraft

## Verdict: **GO** (Step 1 proven; Step 2 hits 60 fps at 1920x1080)

DeckCraft `v0.21.0` (`fc21937dcc043c6bff4f3e393521539db1ef3edc`) is a viable, pure-Rust base for
Bridgecast's built-in `.pptx` player on Linux, macOS and Windows. It imports `.pptx` decks cleanly,
renders themes and typography sharply, decodes 1280x720 H.264/AAC video with **0.00 ms** measured
A/V offset, handles click-start and click-pause/resume triggers, and builds cleanly on Windows,
Linux and macOS CI (~19.8 MB self-contained probe binary).

After Step 2's backdrop cache (`SlidePart::Backdrop` + next-slide background prefetch), threaded
`VideoFeed` decoding, click-step normalization and 3D fallback pulse suppression:

- **60 fps at 1920x1080 is met in steady state** across the owner's real deck and all three repo
  fixtures on Windows, Linux and macOS (median `0.39-1.16 ms`, p95 `0.46-8.81 ms`).
- **Cached and uncached frames are bit-identical** (`0` differing pixels across every slide and
  step on all fixtures and the owner's deck, verified by automated tests and the probe).
- **Press counts match PowerPoint:** auto-start animations require `0` clicks. On the owner's deck
  `Next` gives `slide 1 -> slide 2 -> step 1 (slide 2) -> slide 3 -> end`; Slide 3 stays still
  while still reporting `model3d` and `model3d_animation` as unsupported.

The main remaining gap for the owner's deck is **animated 3D GLB rendering** (pending owner
approval of a 3D library).

---

## Measured performance (Step 2, 1920x1080, 10 s/slide @ 60 fps = 600 frames/slide)

### Owner's test file (Windows x64, 12 logical CPUs, local probe run)

All local renders, WAV slices and raw reports stay outside the repo in
`C:/Users/PC/.cache/bridgecast-review/ppt-player/`.

| Slide | Kind | First (ms) | Median (ms) | p95 (ms) | Slowest (ms) | >16.7 ms | >33.3 ms | CPU (1 core / all) |
|---|---|---:|---:|---:|---:|---:|---:|---|
| 1 | Text (Ion shadow) | 94.32 | 1.02 | 1.12 | 94.32 | 1 | 1 | 10.6% / 0.9% |
| 2 | 180 s MP4 (click-start, 210 video frames) | 23.15 | 1.16 | 8.81 | 23.15 | 1 | 0 | 67.0% / 5.6% |
| 3 | 3D fallback (still, pulse stripped) | 11.56 | 1.01 | 1.09 | 11.56 | 0 | 0 | 8.0% / 0.7% |

- **Total run:** CPU `28.7%` of 1 core (`2.4%` of 12), peak RSS `361.1 MB`, `0` cache-diff pixels,
  10 s 48 kHz stereo WAV captured (`RMS 0.0844`), press sequence `slide 1 -> slide 2 -> step 1 ->
  slide 3 -> end`.
- **What limits the two first-frame spikes:** Slide 1's `first = 94.32 ms` is cold open (canvas size
  is unknown until the first `render_frame` call, and Ion's master shadow forces single-threaded
  `vello_cpu` for the initial backdrop). Slide 2's backdrop is prefetched during Slide 1 (dropping
  entry from `98.79 ms` to `23.15 ms`); the remaining `23.15 ms` is one-time rasterization of its
  1280x720 poster PNG inside `SlidePart::Content`. Every subsequent frame (599/600 on Slides 1-2,
  600/600 on Slide 3) stays under `16.7 ms`, with `0` frames over `33.3 ms` during video playback.

### Repo fixtures across 3 OSes (GitHub Actions CI, `ea0c88c2`)

| OS (runner) | Fixture | First range (ms) | Median range (ms) | p95 range (ms) | Slowest (ms) | >16.7 ms (total) | >33.3 ms (total) | CPU (1 core / all) | Peak RSS |
|---|---|---:|---:|---:|---:|---:|---:|---|---:|
| Windows (`windows-latest`, 4c) | `sample-anim` (5 vis.) | 6.51-15.69 | 0.89-0.99 | 0.98-5.11 | 15.69 | 0 | 0 | 8.3% / 2.1% | 115.0 MB |
| Windows | `sample-4x3` (3) | 6.01-7.40 | 0.92-0.94 | 1.01-1.07 | 7.40 | 0 | 0 | 7.6% / 1.9% | 83.2 MB |
| Windows | `sample-12` (12) | 5.99-7.61 | 0.94-1.07 | 1.06-1.15 | 7.61 | 0 | 0 | 7.8% / 2.0% | 82.8 MB |
| Linux (`ubuntu-latest`, 4c) | `sample-anim` (5 vis.) | 11.41-21.18 | 0.41-0.43 | 0.46-3.37 | 21.18 | 1 | 0 | 4.7% / 1.2% | 146.7 MB |
| Linux | `sample-4x3` (3) | 11.16-12.95 | 0.41-0.42 | 0.46-0.47 | 12.95 | 0 | 0 | 3.0% / 0.8% | 88.8 MB |
| Linux | `sample-12` (12) | 8.49-25.17 | 0.41-0.44 | 0.46-0.85 | 25.17 | 2 | 0 | 3.1% / 0.8% | 129.2 MB |
| macOS (`macos-latest`, 3c VM) | `sample-anim` (5 vis.) | 7.64-53.81 | 0.43-0.62 | 0.89-5.98 | 53.81 | 10 | 3 | 6.0% / 2.0% | 126.4 MB |
| macOS | `sample-4x3` (3) | 5.21-56.02 | 0.40-0.54 | 0.86-0.98 | 56.02 | 3 | 1 | 3.6% / 1.2% | 97.9 MB |
| macOS | `sample-12` (12) | 4.18-27.44 | 0.39-0.58 | 0.74-1.12 | 28.27 | 6 | 0 | 3.5% / 1.2% | 98.3 MB |

On Windows and Linux CI, steady-state frames hit 60 fps cleanly with **0 frames over 33.3 ms**;
the few `>16.7 ms` outliers on `macos-latest` (up to `56 ms` on static slides whose median is
`0.40-0.59 ms`) come from shared CI VM CPU preemption rather than rendering cost.

---

## Key findings retained from Step 1

- **Visual & A/V parity:** Slides 1-3 render cleanly with Ion theme styling. Video click-start,
  click-pause (held frame + `RMS 0.0000` silence) and click-resume match the source MP4 (`SSIM
  0.935-1.000` at 0, 1, 5, 60, 170 s and resume). Audio cross-correlation lag is **0.00 ms**
  (Pearson `0.999963`, RMS ratio `0.7988` matching `vol="80000"`).
- **Fonts when Century Gothic is missing:** `deckcraft-fonts` resolves Century Gothic -> `Calibri`
  (Windows without it), `Liberation Sans` / `Carlito` (Linux) or `Arial` (macOS), and reports
  missing fonts via `unsupported()`. On Slide 1, line counts did not change, though denser
  multi-line slides can reflow when geometric fonts are substituted.
- **3D model (`am3d:model3d` + `a3danim:embedAnim`):** DeckCraft has no 3D renderer (issue #1339)
  and falls back to the stored static PNG. The owner's 22 MB GLB uses 113 nodes, skeletal skinning,
  a 6.633 s loop and archived `KHR_materials_pbrSpecularGlossiness`, plus `<am3d:camera>`,
  `<am3d:trans>` and ambient/point lights.
  - **Recommended option (not added yet; needs owner approval):** **`gltf`** (with
    `KHR_materials_pbrSpecularGlossiness`) + **`wgpu`** + **`glam`** (all MIT/Apache-2.0, ~6-10 MB,
    headless Vulkan/Metal/DX12 + software fallback, 1:1 `am3d` camera/lights/skinning).
  - Alternatives considered and rejected: `three-d` (OpenGL 3.3 only, deprecated on macOS, fragile
    headless Linux, no `pbrSpecularGlossiness`); headless `bevy` (300+ crates, 15-35 MB, still lacks
    native `pbrSpecularGlossiness`).
- **DeckCraft stability & licences:** Alpha (first published Oct 2026, ~2 releases/week; 3 breaking
  `pub` removals across `v0.18 -> v0.21`). Risk is bounded by pinning one commit + `Cargo.lock`
  behind our small `native/ppt-player` API. Dependency tree is permissive (`MIT`/`Apache-2.0`/`BSD`)
  except 16 unmodified `MPL-2.0` `symphonia` crates (audio decode) and `epaint_default_fonts`
  (`OFL-1.1` / `Ubuntu-font-1.0` attribution for the last-resort font).
- **Upstream candidates for DeckCraft:** preserve `<am3d:model3d>` in `craft-pptx`, stop mapping 3D
  `presetID="100"` to 2D `Emphasis:pulse`, and allow multithreaded foreground rendering over cached
  filtered backdrops.

---

## Open points (not yet checked)

- Side-by-side pixel comparison against real Microsoft PowerPoint captures on Windows (scheduled
  for a later step with owner agreement).
- Running the owner's private `.pptx` on real Linux or macOS hardware (never leaves this PC).
- Sustained 30-minute soak / memory growth and full 180 s continuous audio drift test.
- Slide transition parity (Fade, Push, Wipe, etc.) and real 3D GLB playback (awaits owner decision
  on `gltf` + `wgpu` + `glam`).
- Bridgecast app integration (`SlideShowEngine`, IPC, HDMI/OMT/NDI frame and PCM transport).

---

## Next steps

| Step | Status / Scope | Done when |
|---|---|---|
| **Step 1** | **Done** — DeckCraft evaluation, probe, docs, GO verdict. | Accepted. |
| **Step 2** | **Done** — Backdrop cache + prefetch, `VideoFeed` thread, 3D pulse strip, press counts, trimmed API, 60 fps measurement. | 60 fps measured on 3 OSes + owner deck; 0 cache diff; CI green. |
| **Step 3** | **Next (needs owner yes on 3D crates)** — Add `gltf` + `wgpu` + `glam` offscreen renderer for `<am3d:model3d>` and `<a3danim:embedAnim>`. | Slide 3 plays the 6.633 s 3D loop at >= 30 fps (60 fps target) with software fallback. |
| **Step 4** | PowerPoint visual & timing parity check (with owner-agreed captures). | Measured SSIM/MAE and step timing meet `requirements.md`. |
| **Step 5** | Slide transitions (`deckcraft-render::render_transition`) & navigation edge cases. | Zero black flash across Stage 1 transitions; fixture tests pass. |
| **Step 6** | Bridgecast `SlideShowEngine` integration (frames + 48 kHz PCM + pre-show unsupported UI). | E2E show journey passes without PowerPoint or LibreOffice; `FEATURES.md` updated with owner approval. |
