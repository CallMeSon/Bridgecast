# How the PPT player works

## How a `.pptx` file is built

A `.pptx` file is a ZIP archive (OPC / ECMA-376) of XML parts and binary media:

- **`ppt/presentation.xml`** — slide size (in EMU; 12 700 EMU = 1 pt) and ordered `p:sldIdLst`.
- **`ppt/theme/themeN.xml`** — color scheme (`dk1`, `lt1`, `accent1`..`accent6`), major/minor font scheme (e.g. Century Gothic in the Ion theme) and fill/line/effect style matrices.
- **`ppt/slideMasters/` and `ppt/slideLayouts/`** — background, shared graphics, color maps (`clrMap`) and placeholder geometry/text styles inherited by slides.
- **`ppt/slides/slideN.xml`** — slide shapes (`p:sp`, `p:pic`, `p:grpSp`, `p:graphicFrame`), each inheriting missing transform, fill and typography from its layout and master placeholder chain.
- **`p:timing`** — hierarchical SMIL-like timing tree:
  - `mainSeq` holds click-driven steps (`clickEffect`) plus automatic `withEffect` / `afterEffect` animations (entrance, emphasis, exit, motion paths, and `mediacall` commands such as `playFrom(0.0)`).
  - `interactiveSeq` holds shape-triggered sequences (e.g. clicking a video shape runs `togglePause`).
  - `p:video` / `p:audio` (`p:cMediaNode`) store volume, loop, rewind and play-across-slides flags.
- **`p:transition`** — slide transition kind, direction, duration and advance rules.
- **`ppt/media/`** — embedded images, audio, video (MP4/H.264/AAC), and 3D assets (`.glb`).
- **`am3d:model3d`** — PowerPoint 3D models live inside `<mc:AlternateContent>`: `<mc:Choice Requires="am3d">` holds `<p:graphicFrame>...<am3d:model3d>` (camera, model transform, ambient/point lights, `<a3danim:embedAnim>`), while `<mc:Fallback>` holds a static `<p:pic>` poster image for readers that do not support 3D.

## How the new player draws a 3D model

`src/model3d/` reads the camera, placement, lights and animation timing from the slide, and draws the
embedded GLB with `wgpu` into a transparent picture that sits at the model's place in the shape
order, like a video. The model is prepared in the background when its slide is next or current, and
released when the slide is farther away. Until it is ready, without a usable graphics device, after a
lost device, or for a model this player cannot draw, the file's stored still picture shows and the
deck report names the reason. The light strength is fitted to that still picture, which PowerPoint's
own 3D renderer drew.

Windows without a real graphics driver offers software graphics only. It crashes inside
`d3d10warp.dll` while it compiles a shader, which would end a show, so there the player does not draw
3D models: it shows their still picture and reports it when the file opens. The tests on GitHub's
Windows runners draw with it all the same, one test at a time: in parallel it crashed in 16 of 75
runs, one at a time in none of 75.

## Presses, slides and transitions

1. **Next** (Space, Right, clicker) finishes a playing animation, else starts the next click step, else goes to the next slide that is not hidden.
   "Advance on mouse click" off changes nothing: Next is the operator's button, not a click on the slide.
2. A slide with an "After" time advances by itself once that time has passed and its animations have ended. The host asks with `auto_advance` on every picture.
3. Going forward to a slide plays that slide's `p:transition`: from the last picture shown (video and 3D model held still) to the new slide before any animation. Its video, sound and animations start when it ends. A press during it ends it and counts as the next press. **Back** and **goto** have no transition.
4. **Back** undoes the last click step, else shows the previous visible slide as it was left. **Goto** also reaches hidden slides and starts the target slide fresh at step 0, like PowerPoint's `GotoSlide`.
5. A click on a shape with its own sequence (a video's pause) runs it without advancing.

The transition effects are DeckCraft's (`transition_frame`: which part of which picture goes where).
`src/transition.rs` draws them on all cores, because DeckCraft's own compositor runs on one core and
is too slow at 1920x1080. A kind DeckCraft does not know plays as a fade.

Morph is drawn by DeckCraft too: `morph_frame` pairs the shapes of the two slides and says where each
is, and `render_blend` draws that picture (`src/morph.rs`). We give it the old slide as it was left
(shapes its animations hid are gone, moved ones stay moved) and leave out the new slide's shapes that
wait for their click. The first picture is the old slide's last one. If DeckCraft cannot draw a
picture, the rest of that Morph is a fade and the deck report says so.

A shape without a partner does not cross-fade in PowerPoint, and neither do two shapes DeckCraft
pairs whose text differs: the old one is gone at a quarter of the Morph, the new one appears from 43%
on, while a pair's box keeps moving. DeckCraft fades over the whole Morph, so we set those opacities
ourselves. Pairs with the same text, and words or characters that morph, stay as DeckCraft has them.

Measured: the opacity on PowerPoint's video of four Morphs of one deck, 2 seconds each. Not measured:
moving pairs, the backdrop, names with `!!`, and other Morph lengths. The deck of `tests/morph.rs`
(`PPT_MORPH_DECK_OUT=<file.pptx>`) holds those cases for a later PowerPoint run.

Unlike PowerPoint: a video or 3D model holds its still picture until the Morph ends, and a table or
chart is drawn again at each size (both reported per slide). A transparency, size or turn an emphasis
animation left on the old slide is not carried into the Morph.

## How a slide is drawn

The background with the master and layout graphics is one picture. `src/layers.rs` draws the slide's
shapes into kept pictures over it: the shapes that are not animated in runs, each animated top-level
shape alone. A picture of a moving step draws only what changed:

- A shape that only moves or fades keeps its picture at rest; it is placed, in whole pixels, with its
  opacity.
- A shape that changes inside (wipe, growing, spinning, colour, text by paragraph, or a moving
  picture that reaches the slide edge) is drawn again, that shape only.

The next slide's background and shapes are drawn in the background, so its first picture only puts
them together.

`render_frame_uncached` draws every shape in one go. Both ways may differ by up to 2 (of 255) per
channel, in at most 100 pixels of a picture; a test and the probe fail above that. Measured at
1920x1080: the test's slide has about 2,000 pixels off by 1 and 1 or 2 off by 2; of 161 checked
pictures of two real decks, one reaches 2, in 32 pixels. The likely cause (not proven): a kept picture
is rounded in its own buffer and again when laid on the slide, and where the soft edges or shadows of
two pictures overlap, the two roundings add up.

## Entrances that uncover a shape

Split, Circle, Box, Diamond, Plus and Wipe show a shape through a soft-edged opening that grows (or,
on the way out, shrinks). `src/cover.rs` draws that as a mask on the shape's kept picture, so the
shape is drawn once, and one that also moves, turns or grows keeps doing so. DeckCraft draws most of
these as a crop and a fade; its timeline is given a wipe in their place, whose crop carries the
timing and is replaced by the mask.

Measured in PowerPoint's own 1080p video of one deck: the front moves evenly (no speeding up) from
just outside the shape to just past it, and the soft edge is a fixed share of the box: 7.2 % for
Split (Vertical Out and Vertical In, boxes 324 and 561 pixels wide, fit error 0.000), 10 % for Circle
In (one shape 1648 x 112), 17 % for Wipe from the top (one bar 58 pixels high). **Not measured:**
horizontal splits, Circle Out, Box, Diamond, Plus (their edge is the circle's), wipes from the other
sides, and every exit.

Blinds, Checkerboard, Dissolve, Random Bars, Strips, Wedge and Wheel are still played as a simple
stand-in, and so is a Split, Circle, Box, Diamond or Plus that builds a text paragraph by paragraph.
The report before the show names each, with its slide.

Which way a Split goes is read from PowerPoint's `presetSubtype`: 21 Vertical In, 26 Horizontal In,
37 Vertical Out, 42 Horizontal Out. craft-pptx names 21 and 26 the other way round, so its name is not
used. A Split written without the number gets it from its `barn(...)` filter. 21 and 37 were checked
against files PowerPoint wrote; 26 and 42 have not been seen in one.

### Known differences from PowerPoint

- A line of text can break one word earlier or later than in PowerPoint.
- A Split Out entrance that is one long automatic step was seen about three pictures ahead of
  PowerPoint's video half way through. It ends the same.

## SVG pictures

PowerPoint can keep a picture, most often an icon, as an SVG with no PNG beside it, and DeckCraft
draws nothing there. `src/svg.rs` draws each such SVG once when the deck is opened, with `resvg`
(with `usvg` and `tiny-skia`, Apache-2.0 or MIT; the licence texts are in `library-licences` beside
the probe), into a PNG at the largest size any shape shows it at 1920x1080, at most 4096 pixels on
the long side. The file is not changed. Crop, rotation, effects and animation work as for any
picture, and a picture that has a PNG beside its SVG is shown from the PNG, as before.

No font is loaded, so text inside an SVG is not drawn, and a file or address the SVG names is not
read. A damaged SVG, one over 1 MB or one that takes more than five seconds is left empty. The report
before the show names the slide and the picture in each of these cases.

## Fonts

Text uses the fonts embedded in the file and those installed on the computer. A font folder
(`Player::open_with_font_dir`, `--font-dir` in the probe) adds the files a client sends along, or
ones the computer keeps elsewhere; the deck report marks those `from_font_folder`. A family found
nowhere is drawn in a stand-in and reported as `missing_font`, which names both.

A font that is installed, embedded in the file or in the font folder always comes first. Builds made
with `CRAFT_FONTS_DIR` (the GitHub build is) also carry open stand-ins, 20 files, 7.4 MB, all under
the SIL Open Font License 1.1; the licence texts are in `font-licences` beside the probe.
`tools/fetch-fonts.py` fetches them at pinned versions and checks their hashes; none is in the
repository.

| asked for | stand-in |
|---|---|
| Calibri | Carlito (same line breaks) |
| Arial, Times New Roman, Courier New | Liberation Sans, Serif, Mono (same line breaks) |
| Cambria | Caladea (same line breaks) |
| Aptos, Aptos Display | Carlito (close, not the same) |

Carlito stands in for Aptos because it broke the fewest lines differently on a real deck: 15 of 189
paragraphs against 20 for Arial's widths and 39 for Inter. The player renames those two names in the
opened deck only; the file keeps them. Aptos Narrow, Mono and Serif are not matched and follow
DeckCraft's own list. No Chinese or Japanese font is carried: such text needs a font installed on the
computer, embedded in the file or in the font folder, and shows as empty boxes without one.

## How sound is decoded

`src/audio_stream.rs` decodes with `symphonia` in a background thread, a few seconds ahead of the
play position. A sound up to 12 MB of samples stays in memory whole. A longer one keeps a window and
its first 10 seconds, so a loop or restart goes on without a gap. Jumping back further decodes again
from the start, so positions stay exact to the sample.

## The helper program

`ppt-player-host` (`src/bin/ppt-player-host/`) runs the player in its own windowless process so a
crash, stack overflow or memory spike in a deck never ends Bridgecast during a show. It speaks the
same UTF-8 JSON-lines protocol on stdin and stdout as `native/ppt-bridge` (`open`, `start`, `next`,
`prev`, `goto`, `close`, `ping`, `setVolume`, `restoreVolume`; layout commands succeed as no-ops;
`edit` replies `unknown`). Stderr carries diagnostics only.

It also provides a one-shot `ppt-player-host export <file> <outDir> <width>` mode for importing
`.pptx` files without Microsoft PowerPoint: it renders every slide at rest (no animation state) to
`<outDir>/_export/SlideN.png`, prints one JSON line matching `scripts/export-pptx.ps1` (`width`,
`height`, `notes`, `clicks`, `hidden`, `isStatic`, empty `pdf`) plus `report` (the plain-English
operator notices from `inspect::operator_report`), and exits. Errors go to stderr as `CODE: detail`
(`NOTFOUND`, `PASSWORD`, `OLDFORMAT` for legacy `.ppt`/`.pps`, `OPEN`, `EXPORT`). Every
`UnsupportedItem` carries its own plain-English `operator` line where it is created (omitted for
implementation notes the audience cannot see, such as chart/table redraws during Morph);
`operator_report` only sorts and deduplicates those lines per slide.

`open` accepts `"hold": true`, which draws picture 1 at time 0 and holds the deck clock (no video,
sound, automatic animation or automatic advance) until `start` or the first `next`, `prev` or
`goto`. `setVolume` (`volume` 0..1, `muted`) and `restoreVolume` scale the PCM samples across all
open decks over a 10 ms linear ramp (avoiding clicks) and answer `"applied": "samples"`.

Each open deck runs on its own thread with its own `Player`. The stdin reader thread answers `ping`
directly unless any deck thread has been stuck in an operation for more than 5 seconds. A panic in
one deck is caught, reported as an `error` event for that deck, and leaves its last picture readable
while other open decks keep playing. Next on the last click of the last visible slide and Prev on
the first slide at step 0 change nothing and keep the current picture. A still slide draws nothing
and sends nothing; moving slides (transitions, animations, videos, 3D models) draw up to 60 pictures
per second. Closing stdin ends all open decks, deletes their shared memory files and sockets, and
exits within 2 seconds.

### Shared memory for pictures

Each open deck owns one `memmap2` temporary file — in `/dev/shm` on Linux, in the user temp folder
with `FILE_ATTRIBUTE_TEMPORARY` on Windows, owner-only (`0600`) on Unix, and deleted on `close` and
exit. `open` returns its path as `pictures` and writes the first picture before answering.

- **Header (64 bytes, little-endian `u32`):** `[0]` version (`1`), `[1]` width, `[2]` height,
  `[3]` places (`3`), `[4]` number of the newest picture, `[5]` place of the newest picture (`0..3`),
  remaining bytes zero.
- **Places:** 3 contiguous buffers of `width * height * 4` bytes immediately after the header,
  straight BGRA8, no row gaps, top row first.
- **Reader rule:** the helper always writes a place that is not the newest, stores `place` with
  release order and `number` with sequentially consistent (at least release) order, and then emits a
  `picture` event (`deckId`, `number`). A reader loads `number` (`Acquire`), then `place`
  (`Acquire`), copies that place, fences, loads `number` again (`Acquire`), and throws the copy away
  if `number` moved on by 2 or more (`n2.wrapping_sub(n1) >= 2`). Because there are 3 places, the
  helper cannot overwrite a place while `number` is still within 1 of what the reader saw first.

### Sound pipe

Each open deck serves raw interleaved little-endian float32 PCM at 48 kHz, 2 channels, over a
Windows named pipe (`\\.\pipe\bridgecast-ppt-audio-<pid>-<n>`) or a Unix domain socket on Linux and
macOS (`audio: "pipe"`, `audioPipe` in the `open` reply). The thread that writes the pipe also mixes
the sound, in blocks of 10 ms, each when it is due. So it goes on while the deck's thread draws a
picture, however long that takes, and a reader that falls behind never slows the pictures.

- **Time:** both threads follow one slide clock. Sound is sent 20 to 30 ms ahead of it. What is more
  than 100 ms late (the computer stood still, or nobody read) is left out, so sound and picture stay
  together. Silence is not sent ahead.
- **A press:** the stdin thread ends the sound that the press ends before it hands the press on,
  because the deck's thread may still be drawing. A clip that goes on over a click plays through it.
  A clip that the press starts is heard from its beginning once the first picture is out.

## In the app

On Windows, the Tauri app plays native `.pptx` decks with `ppt-player-host.exe` instead of
Microsoft PowerPoint when Settings sets `pptPlayer` to `"bridgecast"` (taking effect from the next
start; once the choice is saved, a pop-up offers "Restart now" or "Later", also on air, where it
warns that restarting stops the output) or when `BRIDGECAST_PPT_PLAYER=1` is set (PowerPoint stays the default and its code paths do
not change when it is selected). The executable is resolved with
`bundled_file("ppt-player/ppt-player-host.exe", "native/ppt-player/target/release/ppt-player-host.exe")`,
runs in tests without `PPT_ENGINE_REAL`, and skips `stage::init` because the player opens no window.

- **One engine (`tauri/src-tauri/src/slideshow/powerpoint.rs`):** `PowerPointEngine` drives either
  `ppt-bridge.exe` (`HelperKind::PowerPoint`) or `ppt-player-host.exe` (`HelperKind::Player`). The
  player mode uses its own operator error texts (`PLAYER_TEXTS`), skips PowerPoint's
  `run_restore_audio`, and returns `window_id() == None` so the manager's window map, `follow`, and
  stage placement leave player decks untouched.
- **Import without PowerPoint (`import.rs`, `library.rs`):** When `engine_name == "player"`,
  `export_pptx_one_at_a_time` runs `ppt-player-host.exe export` instead of
  `scripts/export-pptx.ps1` and shares the same queue, timeout, PNG ordering and `stage_deck` path.
  Imported decks use `native` playback even when static (no PDF is exported). Non-empty operator
  notices are saved as `playerReport` on the deck and shown as an import warning (`"<n> things look
  different from PowerPoint. See Deck settings."`). Legacy `.ppt` files report `OLDFORMAT`; when
  PowerPoint is chosen and missing (`NOAPP`), the message suggests choosing the Bridgecast player
  in Settings.
- **Pre-show report (`powerpoint.rs`, `output.rs`, `library.rs`, `App.tsx`):** `playerReport` is
  saved at import and updated silently during `open` when missing or changed (for decks imported
  earlier with PowerPoint) without reloading pictures or disturbing the deck on air; when a player
  deck becomes `ready` on `slideshow:status`, the operator window reloads deck metadata so Deck
  settings shows the report without a restart.
- **Edit refusal (`editor.rs`, `editor_real.rs`):** While the player runs, Edit is hidden in the
  menu and `DeckEditor::edit` refuses immediately with `"Editing needs PowerPoint. Choose
  PowerPoint in Settings and restart Bridgecast."` without copying or watching any file.
- **Installer bundling (`tauri.package.conf.json`, `library-licences.py`, `.github/workflows/tauri-installer.yml`):**
  The release helper is built with `CRAFT_FONTS_DIR` (open stand-in fonts only) and packaged at
  `ppt-player/ppt-player-host.exe` alongside one combined licence file `ppt-player/LICENSES.txt`
  (Symphonia MPL-2.0 with source URLs, SVG libraries, `epaint_default_fonts`, stand-in font OFL-1.1
  texts, and crate inventory).
- **Pictures (`player_frames.rs`, `frames.rs`, `lib.rs`):** `PictureMemory` maps each deck's shared
  memory file read-only via `CreateFileMappingW` / `MapViewOfFile` and checks the 64-byte header
  (`version == 1`, `width > 0`, `height > 0`, `places == 3`, exact byte length) before reading.
  `FrameHub` wakes a reader thread per deck on each `picture` event, copies the newest slot into its
  3-place hub ring, discards torn copies if the picture number moved on by 2 or more, and polls at
  4 ms while a layer is behind (100 ms otherwise) so a late-answering layer never stays on a
  second-last picture. `stream_open` starts no window capture and returns `None` as soon as the
  first picture is ready; `picture_paths` outlives idle reaping so reopening a layer restores the
  newest picture immediately without waiting for a new event.
- **Sound (`sound.rs`):** `SlideSound` stores each open player deck's pipe in `deck_pipes` beside
  PowerPoint's single pipe and routes the pipe belonging to `program.shown.deckId`, removing a
  deck's entry when its session ends. Volume, mute, Black and KV flow through the existing
  `set_sound` path into `setVolume` / `restoreVolume`, which ramp the helper's PCM samples over
  10 ms without adding a second gain stage in the app.
- **Preloaded decks (`manager.rs`):** player `open` requests pass `"hold": true` so a deck prepared
  in advance renders slide 1 at time 0 and holds its clock until `drive_now` calls
  `EngineSession::start()` once the deck goes on air (or on the first `next`, `prev` or `goto`).
- **Crash recovery & E2E (`e2e/tauri-player.mjs`):** a deck `error` event, helper crash or hang
  falls back to the exported slide PNG and restarts the helper in the background through the same
  manager path as PowerPoint, verified end to end by the `real ppt player` CI job.

### Press-to-picture latency

Measured on GitHub's GPU-less `windows-latest` runners (22 presses — 11 `next` + 11 `prev` — on
`fixtures/sample-12.pptx` at 1920x1080) using test-only single-clock timestamps
(`#[cfg(feature = "e2e")]` + `PPT_PRESS_TRACE=1`, compiled out of normal builds):

| Stage (median / max) | Full suite, screencast ON (`westus3` / `eastus2`) | One deck alone, screencast ON (`westus3` / `eastus2`) | One deck alone, screencast OFF (`westus3` / `eastus2`) |
|---|---|---|---|
| Press to `next`/`prev` leaving app | 6.7 / 22.9 ms · 6.8 / 30.7 ms | 6.1 / 30.3 ms · 6.6 / 10.1 ms | 6.1 / 8.5 ms · 6.1 / 11.4 ms |
| Command to helper `picture` event | 11.5 / 52.4 ms · 30.8 / 87.7 ms | 11.3 / 22.5 ms · 26.1 / 48.2 ms | 9.7 / 26.5 ms · 22.4 / 66.7 ms |
| `picture` event to hub copy (`put_picture`) | 1.5 / 20.0 ms · 2.7 / 30.4 ms | 1.9 / 15.5 ms · 3.1 / 45.0 ms | 1.3 / 5.1 ms · 2.0 / 13.9 ms |
| Hub copy to `PostWebMessageAsString` | 0.2 / 1.9 ms · 0.3 / 12.5 ms | 0.4 / 6.5 ms · 0.6 / 7.3 ms | 0.3 / 6.7 ms · 0.9 / 9.2 ms |
| Message to WebGL drawn (`texSubImage2D`+`drawArrays`) | -0.4 / 6.0 ms · 1.8 / 13.6 ms | 0.5 / 7.1 ms · 1.3 / 14.8 ms | 0.2 / 1.7 ms · 1.4 / 5.0 ms |
| WebGL drawn to composited frame (screencast) | 24.4 / 42.6 ms · 32.6 / 44.9 ms | 28.1 / 40.8 ms · 37.2 / 61.4 ms | — |
| **Total press to WebGL drawn (`paint`)** | **20.8 / 60.4 ms · 52.0 / 97.1 ms** | **23.0 / 50.1 ms · 41.1 / 94.0 ms** | **18.8 / 36.3 ms · 34.1 / 79.8 ms** |
| **Total press to composited frame (`compositor`)** | **47.1 / 80.7 ms · 80.6 / 117.2 ms** | **50.1 / 78.5 ms · 78.7 / 147.4 ms** | — |

- Same-run `FakeEngine` (`<img>` slides, no helper render or WebGL upload): `32.0 ms` med / `45.2 ms`
  max (`westus3`) and `29.1 ms` med / `52.4 ms` max (`eastus2`).
- Bridgecast's own glue (`press -> cmd` + `event -> copy` + `copy -> sent` + `sent -> drawn`) takes
  ~8–10 ms median; each press sends and draws the picture once per window (`main` + `output`).
- Roughly half of the screencast total (`24–37 ms` median, plus `~4–7 ms` CPU contention on `paint`
  and higher copy/render tails) is the GPU-less runner's SwiftShader CPU WebGL compositor and CDP
  1920x1080 PNG screencast encoding. On heavily contended Azure VMs (seen on `eastus`, where app
  startup itself ran 2x slower), CPU starvation across `ppt-player-host`, both 1920x1080 SwiftShader
  canvases and CDP PNG encoding can push screencast totals over 200 ms even though `FakeEngine`
  stays ~29 ms.
- Repairs kept from the breakdown: `ppt-player-host` sends `reply_ok` before it makes sound
  (cutting `replyToPicEvent` lag from `4.35 ms` to `1.14 ms`; sound has its own thread since #270). The `manager.rs` sync/walk
  experiments were reverted because they saved only 1–2 ms median while duplicating engine-call and
  session rules on the shared PowerPoint path.

## How Bridgecast plays PowerPoint today vs the new player

Today Bridgecast drives an external presentation application in a real window and captures that
window and its system audio into Bridgecast's outputs (`docs/subsystems/native-slideshow.md`):

- **Windows today (`native/ppt-bridge`):** C# helper drives Microsoft PowerPoint over COM, places a
  windowed slide show sized to the canvas, captures a parked DWM/WGC mirror window (cursor-free),
  and captures PowerPoint's audio via WASAPI process loopback into a named pipe.
- **Linux today (`native/lo-bridge`):** Python helper drives LibreOffice Impress over UNO, captures
  its X11 window (requires X11/Xwayland), and routes sound through a private PulseAudio null sink.
  Known gap: LibreOffice opens embedded slide video in a separate window that is not captured.
- **macOS today (`native/mac-ppt-bridge`):** Swift helper drives Microsoft PowerPoint for Mac via
  AppleScript, crops the captured window below its title bar, and reads audio via ScreenCaptureKit.
  Not field-verified on a real Mac; PowerPoint still plays aloud on the default output.

The **new Rust PPT player (`native/ppt-player`)** removes the external app and window capture
entirely: it parses `.pptx` directly in Rust (using DeckCraft's pure-Rust crates), advances the
slide/animation timeline in memory, rasterizes frames directly to RGBA buffers at Bridgecast's
exact canvas size, composites decoded video frames, and produces synchronized PCM audio samples
directly for Bridgecast's mixer and HDMI/OMT/NDI outputs.

## Comparison

| Aspect | Windows (`ppt-bridge`) | Linux (`lo-bridge`) | macOS (`mac-ppt-bridge`) | New Rust PPT player (planned) |
|---|---|---|---|---|
| External app required | Microsoft PowerPoint | LibreOffice Impress + python3-uno | Microsoft PowerPoint for Mac | **None** |
| Window / screen capture | DWM/WGC mirror of real window | X11 window capture (no pure Wayland) | ScreenCaptureKit (needs permission) | **None** (direct RGBA frames) |
| Mouse pointer risk | Needs parked mirror window | Window capture | Window capture | **Zero** (no window) |
| Embedded video in slide | Full PowerPoint playback | Audio only; video picture missing | PowerPoint for Mac | Pure-Rust H.264/HEVC/VP9/AV1 decode into slide buffer |
| Sound routing | WASAPI loopback (no boost >100%) | Private PulseAudio sink | ScreenCaptureKit (leaks to default speaker) | Direct PCM samples into Bridgecast mixer (full gain/mute/Black/KV control) |
| 3D models (`am3d`) | Native PowerPoint | Fallback image only | Native PowerPoint | Animated, drawn by `wgpu`; still picture if it cannot |
| Pre-show compatibility check | None (relies on PowerPoint) | Missing font warnings on import | None | Explicit `unsupported()` report (slide + kind) before take |
| Availability | Windows only (kept as option) | Linux only | macOS 13+ only | **Linux, macOS and Windows** |
