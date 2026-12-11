# Decks

### F-022 Import and library
- Status: active
- Area: decks / import
- Behavior:
  - Create an event (starts empty), import .pptx, .ppt and .pdf by button or drag and drop with per-file progress; reorder (drag, Alt+arrows, menu) and rename decks. Every deck is also converted to PNG slides (1920 px wide) with speaker notes; the PNG is the fallback.
  - Importing never changes the output. An unsupported file shows an error row that a click removes. The drop overlay only appears for files, not for reordering drags.
  - Removing a deck asks "Remove this deck?" inline, and removing the live deck leaves STANDBY, never an image.
  - The import queue runs one conversion at a time. The PowerPoint file is kept as `original.*` and is never modified.
- Code: src/main/import, src/main/import-queue.ts, src/main/library.ts, src/renderer/src/import, src/renderer/src/components/Library.tsx, src/renderer/src/components/DeckPanel.tsx, src/renderer/src/components/DropOverlay.tsx, src/renderer/src/components/ImportFormat.tsx, src/renderer/src/components/deck-row.ts
- Tests:
  - src/main/import-queue.test.ts
  - src/main/import/pptx.test.ts
  - src/main/import/pdf-source.test.ts
  - src/main/library.test.ts
  - src/renderer/src/components/deck-row.test.ts
  - e2e/smoke.mjs › "dropped PDF imported as a 3-slide deck into the active event"
  - e2e/smoke.mjs › "dropped PPTX imported through the queue"
  - e2e/smoke.mjs › "dropping files does not change the output"
  - e2e/smoke.mjs › "inline confirmation "Remove this deck?" (no modal)"
  - e2e/smoke.mjs › "rename from the deck menu saves the new name, slides untouched"
- Manual: docs/test-checklist.md › "Impor"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

### F-023 Native PowerPoint slide show
- Status: windows-only
- Area: decks / playback
- Behavior:
  - A PowerPoint deck plays Native: the real slide show in a window, captured into every output, so animations, video and sound inside slides play; Next walks click steps. The chip says Native · Opening, Ready or Fallback. Windows with PowerPoint, and macOS 13+ with PowerPoint for Mac (see F-027).
  - The window is captured with `desktopCapturer` and its sound comes through a named pipe; the helper `native/ppt-bridge` drives PowerPoint through COM and never kills a `POWERPNT.EXE` it did not start.
  - Implemented and verified with a fake engine (`npm run test:e2e:native`); the PowerPoint bridge, window capture and sound pipe are unverified on a real Windows PC.
- Code: src/main/slideshow, native/ppt-bridge, src/renderer/src/slideshow.ts, src/renderer/src/slideshow-sound.ts, src/renderer/src/components/StreamLayer.tsx, src/renderer/src/components/NativeNotices.tsx
- Tests:
  - src/main/slideshow/manager.test.ts
  - src/main/slideshow/walk.test.ts
  - src/main/slideshow/powerpoint-engine.test.ts
  - e2e/native.mjs › "the native deck chip says Native · Ready"
  - e2e/native.mjs › "take puts the native deck live"
  - e2e/native.mjs › "the 4th Next moves to slide 2 (new take)"
- Manual: docs/test-checklist.md › "Putar PPT asli (native slideshow)"
- Spec: docs/superpowers/specs/2026-10-27-native-slideshow-design.md
- Changed:
  - 2026-10-31 implemented, verified on Linux with a fake engine only
  - 2026-12-05 cursor-free capture through a mirror window (plan 2026-12-05-ppt-mirror-capture.md)
  - 2026-12-11 Bridgecast's own copy of the slide show sound and its controls limited (F-018, F-019)


### F-024 PowerPoint fallback (never black, never desktop)
- Status: windows-only
- Area: decks / playback
- Behavior:
  - If PowerPoint crashes or hangs while live, the output shows the PNG of the same slide (never black, never the desktop) with "PowerPoint is not responding..."; the slide show returns to native once PowerPoint is back (Resume PowerPoint when its session is already open).
  - The bridge is pinged every 1000 ms; 3000 ms without an answer is a hang and starts a background restart.
- Code: src/main/slideshow/manager.ts, src/main/slideshow/engine.ts, src/main/slideshow/fake-engine.ts, src/renderer/src/components/NativeNotices.tsx
- Tests:
  - src/main/slideshow/manager.test.ts
  - e2e/native.mjs › "the fallback warning appears after the engine crashed"
  - e2e/native.mjs › "after the crash the output shows the same slide's PNG"
  - e2e/native.mjs › "the slide show returns to native on the same slide"
- Manual: docs/test-checklist.md › "Putar PPT asli (native slideshow)"
- Spec: docs/superpowers/specs/2026-10-27-native-slideshow-design.md

### F-025 Edit in PowerPoint and Revert
- Status: windows-only
- Area: decks / deck menu
- Behavior:
  - Edit in PowerPoint (deck menu) opens a working copy and re-exports on every save. A save while the deck is live waits ("Changes apply when this deck leaves air.") until it leaves air or Apply now.
  - Revert returns to the imported file; `original.*` is never modified. On macOS Edit in PowerPoint is not available.
- Code: src/main/slideshow/editor.ts, src/main/import/pptx.ts, scripts/export-pptx.ps1
- Tests:
  - src/main/slideshow/editor.test.ts
  - e2e/native.mjs › "a save while live shows "Changes apply when this deck leaves air.""
  - e2e/native.mjs › "original.pptx is never modified"
- Manual: docs/test-checklist.md › "Putar PPT asli (native slideshow)"
- Spec: docs/superpowers/specs/2026-10-27-native-slideshow-design.md

### F-026 Vector and still playback
- Status: active
- Area: decks / playback
- Behavior:
  - A PDF or static deck plays Vector (drawn sharp from the PDF with pdf.js, no animations) or Still images (the PNGs); the chips say Vector and Still images. PDF is never Native. A missing playback value means Still images.
  - A page that cannot be rendered falls back to the PNG of the same slide, never black.
- Code: src/renderer/src/components/PdfLayer.tsx, src/renderer/src/pdf-render.ts, src/renderer/src/components/pdf-doc.ts, src/renderer/src/components/pdf-page.ts, src/shared/playback.ts
- Tests:
  - src/shared/playback.test.ts
  - src/renderer/src/pdf-render.test.ts
  - src/renderer/src/components/pdf-page.test.ts
  - e2e/native.mjs › "a vector deck renders a <canvas> layer on the output"
  - e2e/native.mjs › "a broken source.pdf shows the slide PNG (not black)"
- Manual: docs/test-checklist.md › "Impor"
- Spec: docs/superpowers/specs/2026-10-27-native-slideshow-design.md

### F-027 PowerPoint on macOS
- Status: active
- Area: decks / macOS
- Behavior:
  - A .pptx or .ppt is first converted to PDF in main with Microsoft PowerPoint (exports the PDF itself), else Keynote, else LibreOffice, then imported as a PDF deck. The first import asks for the Automation permission.
  - With PowerPoint for Mac on macOS 13+ the deck is stored as a PowerPoint deck and plays Native through `native/mac-ppt-bridge` (AppleScript drives a windowed slide show, the window is captured and cropped below its title bar, sound comes through ScreenCaptureKit and a Unix socket). Otherwise Vector only.
  - Known gap: PowerPoint's own playback on the Mac is not muted, so it also sounds on the macOS default output, where volume, Mute, Black and KV do not reach it. Screen & System Audio Recording permission is required. Not verified on a real Mac.
- Code: src/main/import/mac-convert.ts, src/main/slideshow/powerpoint-engine.ts, native/mac-ppt-bridge, src/main/platform.ts
- Tests:
  - src/main/import/mac-convert.test.ts
  - src/main/slideshow/powerpoint-engine-mac.test.ts
  - src/main/platform-mac.test.ts
- Manual: docs/test-checklist.md › "PowerPoint on macOS (PowerPoint / Keynote / LibreOffice)"
- Spec: docs/superpowers/specs/2026-11-26-mac-native-slideshow-design.md
- Changed:
  - 2026-11-26 PowerPoint export and Native playback on macOS added

### F-028 PowerPoint decks on Linux (LibreOffice)
- Status: active
- Area: decks / Linux
- Behavior:
  - Linux (X11, or Wayland through Xwayland) plays the same Native, Vector and Still modes through LibreOffice Impress (bridge `native/lo-bridge`, a private PulseAudio sink `pptshare_lo` for its sound, Edit in LibreOffice with a save warning).
  - On Wayland without Xwayland the app says LibreOffice slide shows need X11 and decks play Vector or Still images. A video inside a slide plays its sound but its picture is not captured.
  - Verified only on the dev machine's Linux, not end to end.
- Code: src/main/slideshow/libreoffice-engine.ts, src/main/slideshow/pulse-sink.ts, src/main/import/libreoffice.ts, native/lo-bridge, src/renderer/src/lo-sound.ts
- Tests:
  - src/main/slideshow/libreoffice-engine.test.ts
  - src/main/slideshow/pulse-sink.test.ts
  - src/main/import/libreoffice.test.ts
- Manual: docs/test-checklist.md › "Putar PPT di Linux (LibreOffice)"
- Spec: docs/superpowers/specs/2026-10-27-libreoffice-linux-design.md

### F-029 Video slides and video files
- Status: active
- Area: decks / video
- Behavior:
  - An animated page imported as a folder of `page-NN.png` + `page-NN.mp4` (drop the folder) plays once when it goes live and holds its last frame; Black or KV off shows the end frame again. Video slides carry a play mark in the strip and in Up next.
  - A single MP4, M4V, WebM, MOV or MKV file can be added directly (Add files, drag and drop, New event): one file is one deck with one video slide named after the file, with a poster from a frame near the start. Only H.264 MP4 or WebM play; anything else is refused at import with a message.
  - Audio plays on the HDMI output with an audio device choice and Mute all. A video that is not ready is never shown; the poster shows instead.
- Code: src/main/import/folder.ts, src/main/import/video-file.ts, src/main/import/grab-poster.ts, src/shared/video-file.ts, src/shared/media.ts, src/renderer/src/media-sync.ts, src/renderer/src/media-probe.ts, src/renderer/src/components/MediaBar.tsx
- Tests:
  - src/main/import/folder.test.ts
  - src/main/import/video-file.test.ts
  - src/shared/media.test.ts
  - src/renderer/src/media-sync.test.ts
  - e2e/smoke.mjs › "video slide: first frame differs from the last, then it holds"
  - e2e/smoke.mjs › "dropped folder imported as a 5-slide video deck"
  - e2e/smoke.mjs › "a video stuck pending for 3 s shows its poster, nothing plays"
- Manual: docs/test-checklist.md › "Slide video"
- Spec: docs/superpowers/specs/2026-10-09-video-slides-design.md
- Changed:
  - 2026-11-17 direct video file import (spec 2026-11-17-video-file-import-design.md)

### F-030 Image slides
- Status: active
- Area: decks / import
- Behavior:
  - A PNG, JPG, WebP, GIF, BMP or AVIF file can be added the same way; one image is one deck with one slide, converted to PNG on import (animated images keep their first frame).
- Code: src/shared/image-file.ts, src/renderer/src/import/image.ts, src/main/import/index.ts
- Tests:
  - src/renderer/src/import/image.test.ts
  - src/main/import/index.test.ts
- Manual: docs/test-checklist.md › "Impor"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

### F-038 Deck menu, rename and order
- Status: active
- Area: operator / Decks panel
- Behavior:
  - The three-dots deck menu has Rename, Move up, Move down, Display mode, Sound…, Add section, Prepare… and Remove. F2 renames, Escape cancels, an empty name is refused with a message. Alt+ArrowUp and Alt+ArrowDown reorder the focused deck and keep focus; the order is saved at once ("Order saved").
  - Deck rows animate when a deck moves unless reduced motion is on.
- Code: src/renderer/src/components/DeckPanel.tsx, src/renderer/src/components/deck-row.ts, src/renderer/src/components/StatusTag.tsx
- Tests:
  - src/renderer/src/components/deck-row.test.ts
  - e2e/smoke.mjs › "Alt+ArrowDown reorders the focused deck"
  - e2e/smoke.mjs › "F2 opens rename, Escape cancels it"
  - e2e/smoke.mjs › "an empty name is refused with a message"
- Manual: docs/test-checklist.md › "Library dan event"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
