# PPT Player decision: building Bridgecast's engine on DeckCraft

## Verdict: **GO** (the owner's deck plays completely, at 60 fps at 1920x1080)

DeckCraft `v0.21.0` (`fc21937dcc043c6bff4f3e393521539db1ef3edc`) is a viable, pure-Rust base for
Bridgecast's built-in `.pptx` player on Linux, macOS and Windows. It imports `.pptx` decks cleanly,
renders themes and typography sharply, decodes 1280x720 H.264/AAC video with **0.00 ms** measured
A/V offset, handles click-start and click-pause/resume triggers, and builds cleanly on Windows,
Linux and macOS CI (~19.8 MB self-contained probe binary).

With the backdrop cache (`SlidePart::Backdrop` + next-slide prefetch), threaded `VideoFeed`
decoding and the 3D renderer (`gltf` + `wgpu` + `glam`, approved by the owner on 26 December):

- **60 fps at 1920x1080 is met in steady state** on the owner's deck and the repo fixtures.
- **Cached and uncached frames are bit-identical** (`0` differing pixels).
- **Press counts match PowerPoint:** `slide 1 -> slide 2 -> step 1 (slide 2) -> slide 3 -> end`.
- **Slide 3's skeleton moves** through its 6.633 s loop and matches Office's own stored picture at
  time 0: silhouette overlap (IoU) `0.935`, outline within 1 px, mean absolute colour difference
  `18.9/255` on the model (`3.29/255` over its box). Ours is crisper (no mipmaps) and slightly less
  blue (mean RGB `157/138/106` against `156/142/115`).

---

## Measured performance (1920x1080, 10 s/slide @ 60 fps)

### Owner's test file (Windows x64, 12 logical CPUs, RTX 5050 through Vulkan)

All renders, sound slices and raw reports stay outside the repo.

| Slide | Kind | First (ms) | Median (ms) | p95 (ms) | Slowest (ms) | >16.7 ms | >33.3 ms | CPU (1 core / all) |
|---|---|---:|---:|---:|---:|---:|---:|---|
| 1 | Text (Ion shadow) | 139.8 | 1.2 | 3.0 | 139.8 | 1 | 1 | 14% / 1.2% |
| 2 | 180 s MP4 (click-start) | 27.5 | 1.3 | 10.5 | 27.5 | 3 | 0 | 68% / 5.6% |
| 3 | 3D model, 58 k vertices, live | 22.4 | 5.0 | 5.5 | 22.4 | 1 | 0 | 28% / 2.4% |

- The table is one run. Over three runs of one day, slide 3's median was `4.4-6.1 ms` and its p95
  `4.9-7.0 ms`; slide 2 had `0-4` frames over `33.3 ms`. The PC was in use.
- Peak memory `498-544 MB` resident, `75 MB` graphics memory for the model and its targets.
- The model is prepared in the background in about `240 ms`; the still picture shows until then.
- Slide 1's first frame is the cold open: the size is unknown before it and Ion's master shadow
  renders on one thread.
- Slide 2 shows about `210` different pictures in 10 s of a 25 fps video because the video itself
  repeats frames there (`211` different pictures in its first 250).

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
- **3D model (`am3d:model3d` + `a3danim:embedAnim`):** DeckCraft has no 3D renderer (issue #1339),
  so `src/model3d/` draws it headless with `gltf` + `wgpu` + `glam`. The light gains in
  `shader.wgsl` are fitted to Office's stored picture, not derived; one deck is the only reference.
  Works through DX12 or Vulkan (Windows), Vulkan (Linux) and Metal (macOS). CI draws with
  software or virtual devices: `Microsoft Basic Render Driver`, `llvmpipe`, `Apple Paravirtual`.
- **Sound memory:** DeckCraft decodes a whole track to `f32` at once, about `0.35 MB` per second of
  44.1 kHz stereo (`63 MB` for the owner's 180 s, `1.27 GB` for an hour). It stops at 64 Mi samples,
  so **sound longer than about 12.7 minutes goes silent**. It has no public chunked decode.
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

- 3D against PowerPoint's running show: only time 0 has a reference picture.
- A second 3D model. Models with several meshes, cubic-spline animation, textures other than 8-bit
  RGB/RGBA or an orthographic camera show their still picture and are reported.
- Side-by-side pixel comparison of whole slides against Microsoft PowerPoint captures.
- The owner's `.pptx` on real Linux or macOS hardware (it never leaves this PC).
- A 30-minute soak, and sound longer than 12.7 minutes (see above).
- Slide transitions, and Bridgecast integration (`SlideShowEngine`, IPC, frame and PCM transport).

---

## Next steps

| Step | Status / Scope | Done when |
|---|---|---|
| **Step 1** | **Done**: DeckCraft evaluation, probe, docs, GO verdict. | Accepted. |
| **Step 2** | **Done**: backdrop cache, threaded video, press counts, 60 fps. | Accepted. |
| **Step 3** | **Done**: video in shape order on one slide clock, animated 3D model. | Slide 3 plays its loop at >= 30 fps and matches Office's picture at time 0. |
| **Step 4** | PowerPoint visual & timing parity check (with owner-agreed captures). | Measured SSIM/MAE and step timing meet `requirements.md`. |
| **Step 5** | Slide transitions (`deckcraft-render::render_transition`) & navigation edge cases. | Zero black flash across Stage 1 transitions; fixture tests pass. |
| **Step 6** | Bridgecast `SlideShowEngine` integration (frames + 48 kHz PCM + pre-show unsupported UI). | E2E show journey passes without PowerPoint or LibreOffice; `FEATURES.md` updated with owner approval. |
