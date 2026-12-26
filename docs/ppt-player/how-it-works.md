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

## How PowerPoint's slide show reacts to clicks

1. Entering a slide plays its `p:transition`, then runs any `WithPrevious` / `AfterPrevious` effects (and auto-playing media) automatically.
2. **Next (Space / Right / clicker Next)** finishes a currently playing animation step, otherwise starts the next `clickEffect` step in `mainSeq` (such as a `playFrom(0.0)` video cue), otherwise advances to the next non-hidden slide.
3. **Click on an interactive shape** (such as a video) runs its `interactiveSeq` (e.g. `togglePause` pauses and resumes playback without advancing the slide).
4. **Back (Left / clicker Prev)** undoes the previous click step, or moves to the previous slide in its built state (skipping auto-first steps so Back never gets stuck on a slide).
5. **Goto** jumps directly to a slide index.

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
