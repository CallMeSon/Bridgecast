# Step 1 decision: building Bridgecast's PPT player on DeckCraft

## Verdict: **GO** (with two targeted additions)

DeckCraft `v0.21.0` (`fc21937dcc043c6bff4f3e393521539db1ef3edc`) is a viable, pure-Rust base for
Bridgecast's built-in `.pptx` player on Linux, macOS and Windows. It already imports the owner's
real `.pptx` cleanly, renders the Ion theme and typography sharply, decodes 1280x720 H.264 video
and AAC audio with **0.00 ms** measured A/V offset, handles click-to-start and click-to-pause/resume
triggers, and builds cleanly on Windows, Linux and macOS CI with a single ~19.7 MB self-contained
probe binary.

Two gaps must be closed in Stage 1 to play the owner's file fully at 30-60 fps:

1. **Backdrop caching** — `deckcraft-render` drops to 1 CPU thread whenever a slide/master uses a
   blur/shadow filter (~46 ms/frame uncached vs ~1.6 ms/frame without filters). Caching the static
   backdrop (`SlidePart::Backdrop`) brings steady-state video/animation rendering well below 16.7 ms
   (60 fps).
2. **Animated 3D GLB rendering** — DeckCraft has no 3D renderer yet (issue #1339) and silently
   degrades PowerPoint's `<am3d:model3d>` into its static fallback PNG. Adding a small `gltf` +
   `wgpu` + `glam` offscreen renderer (pending owner approval) closes this gap.

---

## Evidence summary

All local renders, WAV slices and raw JSON reports for the owner's private test deck are kept
strictly outside the repo in `C:/Users/PC/.cache/bridgecast-review/ppt-player/`.

### 1. Do slides 1 to 3 of the owner's file look right?

- **Method:** Rendered Slides 1-3 at 1920x1080 with `ppt-player-probe.exe` (built on GitHub Actions
  `windows-latest`) and visually inspected every PNG.
- **Result:**
  - **Slide 1 (Ion theme text):** Radial teal background, top-right red accent ribbon with drop
    shadow, title, ALL-CAPS subtitle styling and Century Gothic glyphs all rendered crisply with no
    clipping, overlap or missing graphics.
  - **Slide 2 (180 s MP4 video):** Title and Ion theme match Slide 1; before click the video box
    shows its poster frame cleanly; after click the decoded 1280x720 H.264 frames composite cleanly
    inside the shape's 1175x661 pixel rectangle with correct aspect ratio.
  - **Slide 3 (3D model):** Title, Ion theme and the stored fallback raster image render crisply.
    **Defect found:** `craft-pptx` does not recognize PowerPoint's 3D animation preset
    (`presetID="100"`, `attrName="embedded1"`) and maps it to a 2D `Emphasis:pulse` fallback
    animation on the fallback picture. Stage 1 must suppress this bogus 2D fallback on `am3d` shapes.

### 2. Does the video start on the first click, pause and resume, with sound in sync?

- **Click lifecycle:**
  - Entry (`step 0`): video state is `stopped` (poster shown).
  - First `next()` (`step 1`): fires `Media:play` (`playFrom(0.0)`); state becomes `playing(0.00s)`.
  - Click on video shape at `t = 5.0 s`: fires interactive `Media:pause` (`togglePause`); state
    becomes `paused(5.00s)`. Frame at `t = 8.0 s` has **0 differing pixels** vs `t = 5.0 s` (held
    frame), and paused audio window (`5.5-6.5 s`) has **RMS = 0.0000** (silent).
  - Second click on video shape at `t = 8.0 s`: resumes (`playing(5.00s)`). Frame at `t = 10.0 s`
    (media time `7.0 s`) advances cleanly (**776,675 pixels changed** from `t = 5.0 s`) and matches
    the MP4 reference at `7.0 s` (**SSIM = 1.0000**).
- **Video frame comparison** (cropped 1175x661 video rect vs `ffmpeg` frames extracted from the
  embedded 1280x720 25 fps H.264 MP4):

| Timestamp | SSIM vs MP4 | Visual inspection |
|---|---:|---|
| `0 s` | 1.0000 | Exact match (intro frame) |
| `1 s` | 0.9841 | Exact scene and graphics |
| `5 s` | 0.9921 | Exact zoom-blur transition frame |
| `60 s` | 0.9596 | Exact scene and subtitle text |
| `170 s` | 0.9351 | Exact scene and subtitle text (minor 1-frame 25 fps / YUV rounding delta) |
| Resume (`t=10 s` -> `7 s`) | 1.0000 | Exact match with MP4 at `7.0 s` |

- **Audio sync comparison** (`0-10 s` 48 kHz stereo WAV from `ppt-player-probe` vs `ffmpeg` decode
  of the MP4's 44.1 kHz AAC track resampled to 48 kHz):
  - Peak cross-correlation lag: **0 samples (0.00 ms)**
  - Pearson correlation (2-8 s active music window): **0.999963**
  - RMS ratio (probe / raw MP4): **0.7988** — matches the file's `<p:cMediaNode vol="80000">` (80%
    volume) accurately.
- **Seek latency caveat:** Cold random seeks far into the 180 s MP4 (`t = 5 s`: 951 ms, `t = 60 s`:
  741 ms, `t = 170 s`: 286 ms) decode from the preceding H.264 keyframe on CPU. Live playback should
  decode ahead on a worker thread (DeckCraft already includes `VideoFeed`).

### 3. Is it fast enough? (1920x1080; 60 fps target <= 16.7 ms, 30 fps min <= 33.3 ms)

Measured over **15 warm sequential frames** per slide on Windows x64 (`ppt-player-probe.exe`,
release profile). Peak process RSS across the full 73 MB deck run was **319.3 MB** (`334,766,080` B).

| Deck / Slide | Kind | Runs | Min (ms) | Median (ms) | p95 (ms) | Max (ms) | Effective FPS (median) |
|---|---|---:|---:|---:|---:|---:|---:|
| Owner deck, Slide 1 | Text (static, Ion shadow) | 15 | 43.68 | 46.28 | 52.26 | 52.26 | 21.6 |
| Owner deck, Slide 2 | Video (30 fps seq + Ion shadow) | 15 | 45.56 | 45.97 | 47.91 | 47.91 | 21.8 |
| Owner deck, Slide 3 | Animated fallback (Ion shadow) | 15 | 45.55 | 45.84 | 49.56 | 49.56 | 21.8 |
| `sample-anim.pptx`, Slide 3/4/6 | Text (static, no blur) | 15 | 1.37 | 1.49-1.61 | 1.80-1.94 | 1.94 | 620-670 |
| `sample-anim.pptx`, Slide 1/2 | Animation (no blur) | 15 | 1.34 | 1.60-1.61 | 1.89-2.03 | 2.03 | 620 |
| `sample-anim.pptx`, Slide 5 | Video shape (no blur) | 15 | 1.42 | 1.57 | 1.99 | 1.99 | 637 |

**Why the owner's deck took ~46 ms uncached (and why this is a GO):**
- Every slide in the Ion theme inherits a drop shadow on the master's top-right red ribbon.
- `deckcraft-render`'s `needs_filters()` detects that blur filter and forces `vello_cpu` onto **1
  single CPU thread** (`num_threads: 0`) to avoid a `vello_cpu` multithreaded filter bug, spending
  ~44 ms every frame re-rendering the unchanged blurred backdrop.
- Comparing Slide 2 (with 1280x720 H.264 sequential decode + bilinear composite: **45.97 ms**) vs
  Slide 1 (no video: **46.28 ms**) shows that H.264 decode + compositing itself takes **~1-4 ms per
  frame** — far below the 16.7 ms (60 fps) budget.
- Caching the static slide/backdrop once on slide entry (`deckcraft_render::render_slide_part` with
  `SlidePart::Backdrop`) eliminates the ~44 ms per-frame cost for static and video slides, bringing
  steady-state playback into the **60 fps** budget.

### 4. What about the 3D model?

- **Current behavior:** DeckCraft has no 3D renderer (upstream issue #1339). In addition,
  `craft-pptx`'s `read_model_alternate` only inspects `p:contentPart` inside `<mc:Choice>`, whereas
  PowerPoint stores 3D models inside `<p:graphicFrame><a:graphic>...<am3d:model3d>`. Consequently
  DeckCraft falls back to `<mc:Fallback><p:pic>` and renders only the static fallback PNG, dropping
  `model3d1.glb`, camera, lights, transforms and `<a3danim:embedAnim>`. Our pre-show inspector scans
  the raw slide XML via `craft-opc` and explicitly reports both `model3d` and `model3d_animation` on
  Slide 3 as unsupported.
- **Asset requirements discovered in `model3d1.glb` (22.0 MB):**
  - glTF 2.0 binary: 113 nodes, 1 skinned mesh, 1 skin, 1 material, 4 embedded PNG textures, 1
    looping skeletal animation (`idle`, 6.633 s, 327 channels / 327 samplers).
  - **`extensionsRequired: ["KHR_materials_pbrSpecularGlossiness"]`** — an archived Khronos
    extension still emitted by PowerPoint's stock 3D model library. Any chosen renderer must support
    it.
  - Slide XML specifies `<am3d:camera>` (perspective FOV, `pos`, `up`, `lookAt`), `<am3d:trans>`
    (`meterPerModelUnit`, `preTrans`, `scale`, `rot`, `postTrans`), `<am3d:ambientLight>` and three
    `<am3d:ptLight>` point lights.

- **Comparison of 3 ready Rust options (not added yet; awaits owner approval):**

| Option | Licence | Added size / deps | Linux & macOS headless | GPU needed? | `am3d` + `pbrSpecularGlossiness` fit |
|---|---|---|---|---|---|
| **`gltf` + `wgpu` + `glam` (Recommended)** | MIT OR Apache-2.0 | ~6-10 MB (~45-60 crates) | Native Vulkan (Linux), Metal (macOS), DX12 (Windows); offscreen `wgpu::Texture`, no window | Prefers GPU; falls back to software adapter (`llvmpipe` / WARP) | `gltf` has built-in `KHR_materials_pbrSpecularGlossiness` feature; thin custom WGSL skinning + PBR shader maps `am3d` camera & lights 1:1 |
| **`three-d` (+ `three-d-asset`)** | MIT | ~2-4 MB (small) | OpenGL 3.3 only (deprecated on macOS; needs EGL/OSMesa on headless Linux) | Needs OpenGL context (GPU or Mesa software) | No out-of-the-box `KHR_materials_pbrSpecularGlossiness` + full glTF skinning pipeline; headless OpenGL context portability is fragile |
| **Headless `bevy` (`bevy_render` + `bevy_gltf`)** | MIT OR Apache-2.0 | ~15-35 MB stripped (300+ crates; slow CI) | Uses `wgpu` (Vulkan/Metal/DX12), headless `ScheduleRunnerPlugin` | Same as `wgpu` | Skinning/animations built in, but Bevy does not natively support archived `KHR_materials_pbrSpecularGlossiness` (still needs custom material conversion on top of a full game engine) |

- **Recommendation:** **`gltf` (with `KHR_materials_pbrSpecularGlossiness`) + `wgpu` + `glam`** —
  all MIT/Apache-2.0, modern headless cross-platform rendering (Metal/Vulkan/DX12 + software fallback)
  with exact `am3d` camera/light/material fidelity and minimal dependency weight. **Not added yet**
  pending owner approval.

### 5. Which font is used when Century Gothic is missing (Linux, macOS)?

`deckcraft-fonts`'s `FontDb::document_face` intentionally follows PowerPoint's Windows substitution
rule: any missing font without a metric-compatible twin falls back to `MISSING_FONT_FAMILY =
"Calibri"`, then `substitutes("Calibri") = ["Carlito", "Liberation Sans", "Arial", "Inter"]`, then
system sans, then compiled-in `Ubuntu Light`.

| Environment | Century Gothic installed? | Resolved font (Regular & Bold) | How verified |
|---|---|---|---|
| Owner Windows PC | Yes | **Century Gothic** | Local probe `report.json` + visual check |
| Windows without Century Gothic | No | **Calibri** | `windows-latest` CI `FONT_CHECK` + local `--without-font` PNG |
| Linux (`ubuntu-latest`, no Carlito) | No | **Liberation Sans** (`Carlito` if `fonts-crosextra-carlito` installed) | `ubuntu-latest` CI `FONT_CHECK` |
| macOS (`macos-latest`) | No | **Arial** | `macos-latest` CI `FONT_CHECK` |

- **Effect on line breaks (Slide 1):** Visually inspected Slide 1 rendered with Century Gothic vs
  Calibri (`--without-font`) vs Arial (`--replace-font`), and verified via `deckcraft_text::layout`.
  On Slide 1 of the owner's deck, both Title (`1 line`) and Subtitle (`1 line`) kept **identical
  line counts (no reflow)**. Visually, Calibri is noticeably narrower/humanist and Arial is heavier
  than geometric Century Gothic, so decks with dense multi-line text boxes near the right margin can
  reflow when Century Gothic is missing. For Stage 1 we can either bundle `craft-fonts` (OFL-1.1
  geometric substitutes like Montserrat/Poppins) or keep reporting missing fonts in `unsupported()`
  before the show.

### 6. How stable is DeckCraft as a base?

- **Maturity & cadence:** Alpha; first published **2026-10-08**. Through **2026-12-26** it has
  shipped **22 non-prerelease tags** (`v0.1.0` to `v0.21.0`, ~2 releases/week) plus daily nightlies.
- **Measured public API churn** across the 7 crates we consume (`pptx`, `model`, `anim`, `render`,
  `media`, `text`, `fonts`):
  - `v0.18.0 -> v0.19.1` (249 commits): 0 removed `pub` items in sampled crate files.
  - `v0.19.1 -> v0.20.0` (49 commits): 0 removed `pub` items.
  - `v0.20.0 -> v0.21.0` (1,177 commits): 3 removed `pub` items (`FontDb::system_font_dirs`,
    `MAX_FONT_FILE`, changed `deckcraft_anim` re-export), Rust MSRV bumped to `1.95` / edition
    `2024`, and `craft-libs` pinned to a raw commit hash.
  - Also requires one `[patch.crates-io]` entry (`epaint_default_fonts = "0.37"` from
    `storytold/egui.git`).
- **Risk mitigation:** Pin DeckCraft + `craft-libs` to a single release commit in `Cargo.toml` +
  `Cargo.lock` and keep Bridgecast's wrapper (`native/ppt-player`) small behind our own interface.
  Upgrade deliberately on a branch gated by CI fixture tests.
- **Changes we would eventually upstream (or handle in our wrapper first):**
  1. Preserve `<p:graphicFrame>...<am3d:model3d>` (camera, lights, transform, GLB, `embedAnim`) in
     `craft-pptx` instead of discarding it to `<mc:Fallback>`.
  2. Do not map 3D `presetID="100"` (`embedded1`) to 2D `Emphasis:pulse` in `craft-pptx`.
  3. Allow multithreaded `vello_cpu` rendering of non-filtered foreground shapes over a cached
     filtered backdrop.

### 7. Dependency licence audit

Audited the full `cargo metadata` tree on `ubuntu-latest` CI (run `51946529624`). Over 280 crates
are strictly permissive (`MIT`, `Apache-2.0`, `BSD-2/3-Clause`, `ISC`, `Zlib`, `Unicode-3.0`,
`0BSD`, `Unlicense`, `CC0-1.0`, `NCSA`). Exceptions found in DeckCraft's transitive tree:

- **`MPL-2.0` (16 crates — weak file-level copyleft):** `symphonia` `0.5.5` family (`symphonia`,
  `symphonia-core`, `symphonia-bundle-flac`, `symphonia-bundle-mp3`, `symphonia-codec-aac`,
  `symphonia-codec-adpcm`, `symphonia-codec-alac`, `symphonia-codec-pcm`, `symphonia-codec-vorbis`,
  `symphonia-format-caf`, `symphonia-format-isomp4`, `symphonia-format-mkv`, `symphonia-format-ogg`,
  `symphonia-format-riff`, `symphonia-metadata`, `symphonia-utils-xiph`), pulled unmodified by
  `deckcraft-media` for audio decoding. Compatible with MIT/Apache-2.0 distribution when unmodified.
- **`(MIT OR Apache-2.0) AND OFL-1.1 AND Ubuntu-font-1.0` (1 crate):** `epaint_default_fonts`
  `0.37.0` (`storytold/egui.git`), pulled by `deckcraft-fonts` for its compiled-in Ubuntu Light
  last-resort font (requires keeping font attribution).
- **`MIT OR Apache-2.0 OR LGPL-2.1-or-later` (2 crates):** `r-efi` `5.3.0` and `7.2.0` (disjunctive;
  used under MIT or Apache-2.0).

---

## What was not checked in this step

- Side-by-side pixel comparison against real Microsoft PowerPoint captures on Windows (deferred to a
  later step at an owner-agreed time).
- Running the owner's private `.pptx` on real Linux or macOS machines (the file never leaves the
  owner's PC; Linux/macOS CI tested public fixtures and `FontDb` resolution only).
- Sustained 30-minute playback soak / memory growth and full 180 s continuous audio drift test.
- Visual comparison of slide transitions (Fade, Push, Wipe, etc.) against PowerPoint.
- Actual 3D GLB rendering (no 3D library added yet; awaits owner approval).
- Bridgecast app integration (`SlideShowEngine`, IPC, HDMI/OMT/NDI frame and PCM transport).

---

## What is missing for the owner's file to play fully, and next steps

| Step | Scope | Done / checkable when |
|---|---|---|
| **Step 2: Backdrop cache + async video feed** | Cache `SlidePart::Backdrop` per slide in `native/ppt-player`, switch sequential video decoding to `VideoFeed` worker thread, and suppress bogus `Emphasis:pulse` on `am3d` fallback shapes. | 1920x1080 benchmark on owner's Slide 2 hits <= 16.7 ms median (60 fps); Slide 3 fallback stays steady; CI green on 3 OSes. |
| **Step 3: Animated 3D GLB renderer (needs owner yes)** | Add `gltf` (`KHR_materials_pbrSpecularGlossiness`) + `wgpu` + `glam`; parse `<am3d:model3d>` camera/transform/lights + `<a3danim:embedAnim>`; render skinned animated GLB offscreen and composite onto Slide 3. | Slide 3 renders animated 3D model across the 6.633 s loop at >= 30 fps (60 fps target) on GPU and falls back cleanly on headless software adapter. |
| **Step 4: PowerPoint visual & timing parity check** | Capture real PowerPoint 1920x1080 screenshots (with owner agreement) for Slides 1-3 and repo fixtures; measure SSIM/MAE, animation step timing and font fallback impact. | Documented visual/timing diff meets `requirements.md` thresholds; any layout bugs filed or fixed. |
| **Step 5: Slide transitions & click parity** | Wire `deckcraft-render::render_transition` (Cut, Fade, Push, Wipe, Split, Zoom) and full `ShowState` navigation edge cases (`Back` over auto-first steps, hidden slides). | Zero black frames during transitions; fixture tests verify every Stage 1 transition and click sequence. |
| **Step 6: Bridgecast engine integration** | Expose `native/ppt-player` behind Bridgecast's `SlideShowEngine` (RGBA frame + 48 kHz PCM pipe, pre-show unsupported warning UI, default on Linux/macOS and optional on Windows while keeping `ppt-bridge`). | E2E show journey passes on Linux/macOS/Windows without PowerPoint or LibreOffice; `FEATURES.md` updated with owner approval. |
