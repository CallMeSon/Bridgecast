# PPT Player requirements

**Main requirement:** A `.pptx` plays on Linux and macOS like PowerPoint's own slide show, without
Microsoft PowerPoint and without LibreOffice (and can run on Windows too, where real PowerPoint
stays available).

## Who it is for

- **Bridgecast operators on Linux and macOS** who receive client `.pptx` decks for live events and
  have no Microsoft PowerPoint installed (or want zero dependency on LibreOffice Impress or
  PowerPoint for Mac window capture).
- **Bridgecast itself (not a separate product):** an embedded playback engine that turns a `.pptx`
  into rendered frames and synchronized PCM sound for Bridgecast's existing Program bus (HDMI, OMT,
  NDI, operator monitor).

## Stage 1 requirements (initial shippable player)

| ID | Requirement | How to test | Test status |
|---|---|---|---|
| `PPT-01` | Open `.pptx` files and inherit slide backgrounds, masters, layouts, themes, color maps and placeholders accurately. | Render fixture decks and compare against PowerPoint reference frames. | Partial: fixture open/render & cache equivalence tested in `native/ppt-player/tests/fixtures.rs`; PowerPoint pixel parity pending Step 4. |
| `PPT-02` | Render text with theme/run formatting, embedded fonts, installed system fonts and predictable fallback when a font is missing (reporting missing fonts before a show). | Render decks with embedded, installed and missing fonts; check line breaks and pre-show report. | Partial: `missing_font` reporting verified via `ppt-player-probe` & Step 1 CI font check; Stand-in fonts, the Aptos rename and the font folder are automated: `calibri_and_aptos_break_lines_as_carlito_does` (`tests/stand_ins.rs`), `an_aptos_with_a_font_keeps_its_name` (`src/aptos.rs`), `a_missing_font_comes_from_the_font_folder` (`tests/fonts.rs`). |
| `PPT-03` | Render pictures, preset/custom vector shapes, fills, outlines, groups, tables and standard effects (shadows, glow, soft edges) at the requested canvas size with aspect-preserving fit. | Render 16:9 and 4:3 decks at 1920x1080; verify zero blank/corrupt frames and pillarbox/letterbox behavior. | Automated: `cached_and_uncached_frames_are_equal_for_every_slide_and_step`, `video_slide_operations_do_not_block_and_letterbox_4x3`, `probe_measures_fixtures_at_1920x1080_60fps` (`tests/fixtures.rs`). |
| `PPT-04` | Play embedded MP4/H.264/AAC (and WebM/MP3/WAV/Opus) video and audio inside slides, respecting `p:timing` start-on-click, autoplay, click-to-pause/resume (`togglePause`), trim, fade, loop and volume. A video plays at its place in the shape order, with its rotation, frame shape and border, on one clock from slide entry; starting never waits for the decoder. | Drive click-start, pause, resume on a video slide; verify frames match MP4 timestamps and WAV matches MP4 audio in sync. | Automated: shape order, rotation, clock across clicks and non-blocking start (`tests/fixtures.rs`); a 15 minute sound, checked past 14 minutes, after a pause, after a jump back and across a loop, in 19 MB (`tests/transitions.rs`). Sound is decoded in parts; only Opus is still decoded whole and stops after about 12 minutes, which the report says. Heard on the owner's deck. |
| `PPT-05` | Drive click-by-click animation steps (`Next`, `Back`, `Goto`) across entrance, emphasis, exit and motion-path timelines (`OnClick`, `WithPrevious`, `AfterPrevious`, by-paragraph builds) and report exact slide/step position. | Step forward, back and jump across animated fixtures; verify step counts and per-step rendered states. | Automated: click steps (`tests/fixtures.rs`); automatic advance, Next on a slide with advance on click off, hidden slides, first and last slide, quick presses and `goto` during a transition (`tests/transitions.rs`). How PowerPoint treats a press during a transition is open for Step 4. |
| `PPT-06` | Render common slide transitions (Cut, Fade, Push, Wipe, Cover, Uncover, Split, Zoom) cleanly with zero black flash between slides. | Sample transition frames at 0%, 25%, 50%, 75%, 100%; verify no black/desktop frame appears. | Automated: the eight transitions from old to new slide, direction and length from the file (`tests/transitions.rs`, `src/transition.rs`). Morph plays as a fade and is reported. PowerPoint comparison pending Step 4. |
| `PPT-07` | Render the animated 3D GLB model from `am3d:model3d` (camera, transform, ambient/point lights, looping embedded glTF skeletal animation `a3danim:embedAnim`) as used by the owner's test file, falling back to its stored poster picture if 3D rendering is unavailable. | Render Slide 3 at multiple timestamps across the 6.633 s loop; verify motion, lighting and camera match PowerPoint. | Automated on a test model in `src/lib.rs` (`model3d_tests`): pose, loop, transparency, shape order, memory release, no device and lost device. Owner deck: live at 60 fps, matches Office's stored picture at time 0 (see `decision.md`). |
| `PPT-08` | Inspect a deck before a show and report every feature the player cannot play accurately (1-based slide number, kind and detail), including missing fonts, unsupported 3D/OLE/media codecs and lost slides. | Open decks containing unsupported elements; verify `unsupported()` lists every item before take. | Partial: `model3d`, `model3d_animation`, `missing_font` verified on the owner deck and fixtures; `transition` (fade instead) and hidden slides automated. `shown without metal and gloss` is automated (`src/lib.rs`); long Opus sound has no test. A dedicated test for every unsupported kind is pending. |
| `PPT-09` | Keep Bridgecast's "never black, never desktop" guarantee: any decode, render or panic failure holds the last good frame or falls back to the slide PNG and reports an error without crashing Bridgecast. | Feed corrupt/missing media or broken slides; verify non-black fallback and zero process crash. | Partial: video poster hold before first frame tested in `video_slide_operations_do_not_block_and_letterbox_4x3`; corrupt-media fault-injection tests pending Bridgecast integration. |
| `PPT-10` | Sustain real-time frame rate at 1920x1080 on CPU/GPU without starving Bridgecast: 60 fps target (<= 16.7 ms/frame), 30 fps minimum (<= 33.3 ms/frame) for text, animation and video playback. | Benchmark 1920x1080 frame times (median, p95, slowest) across text, animation and video slides. | Automated: `probe_measures_fixtures_at_1920x1080_60fps` (`tests/fixtures.rs`) runs 10 s/slide @ 60 fps on Windows, Linux and macOS CI; `a_moving_step_draws_only_what_changes` (`tests/layers.rs`) counts the shapes drawn per picture; owner deck measured locally (see `decision.md`). |

## Stage 2 requirements (follow-on parity)

| ID | Requirement | How to test |
|---|---|---|
| `PPT-11` | Render embedded charts (bar, column, line, pie, scatter, combo) matching PowerPoint data series, axes and theme colors. | Visual diff against PowerPoint chart fixtures. |
| `PPT-12` | Render SmartArt diagrams (`dgm:*`) faithfully even when a file lacks a pre-rendered fallback drawing. | Visual diff against PowerPoint SmartArt fixtures. |
| `PPT-13` | Support Morph slide transitions (object, word and character morphing) smoothly at 30-60 fps. | Visual diff and timing check on Morph fixtures. Automated so far: ends, middle positions, words and characters and the report (`tests/morph.rs`), picture time printed on GitHub (`tests/morph_timing.rs`); comparison with PowerPoint pending. |
| `PPT-14` | Support broader 3D model features (3D entrance/emphasis/turntable presets, orthographic cameras, directional lights, glTF metallic-roughness + specular-glossiness). | Visual and timing checks on additional PowerPoint 3D fixtures. |

## Out of scope

- Editing `.pptx` files inside Bridgecast (editing stays in PowerPoint/LibreOffice via F-025).
- A standalone presentation app, GUI, presenter view or CLI product for end users.
- Legacy binary `.ppt` playback without conversion (Stage 1 targets OOXML `.pptx`).
- Replacing real Microsoft PowerPoint on Windows (Windows keeps `native/ppt-bridge` available alongside the built-in player).
- Managing HDMI displays, OMT or NDI directly (Bridgecast owns all outputs and audio routing).

## How "like PowerPoint" is measured

1. **Picture difference:** Pixel and structural comparison (e.g. mean absolute error / SSIM plus human visual review) against PNG captures of real Microsoft PowerPoint on Windows at 1920x1080. Layout, colors, line breaks and crop must match closely enough that an operator cannot spot a show-stopping shift.
2. **Animation timing:** Click count per slide, step start/end times, easing curves and final settled positions compared against PowerPoint's slide show timeline (within <= 50 ms on step completion and exact step count parity).
3. **Frame rate:** Render + video-decode + composite time per 1920x1080 frame measured over sustained runs (median, p95 and worst frame). Target: <= 16.7 ms (60 fps); minimum acceptable: <= 33.3 ms (30 fps).
4. **Sound in sync:** Extracted 48 kHz stereo PCM cross-correlated against the source MP4 audio track (offset within +/- 20 ms, matching RMS/volume scaling, silence while paused, clean resume without drift over 180 s).
