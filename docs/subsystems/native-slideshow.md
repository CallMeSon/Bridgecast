# Subsystem: native slideshow

PowerPoint decks can play as the _real_ slide show (animations, transitions, video,
embedded sound), captured into every output. On Linux the same role is played by
LibreOffice Impress, on macOS by PowerPoint for Mac.

## Pieces

| Module                                                               | Responsibility                                                                          |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `src/main/slideshow/manager.ts`                                      | `SlideShowManager`: opens/closes shows from Program state, heartbeats, fallback, resume |
| `src/main/slideshow/engine.ts`                                       | The `SlideShowEngine` interface                                                         |
| `src/main/slideshow/powerpoint-engine.ts`                            | Windows: spawns `ppt-bridge.exe` and speaks JSON lines                                  |
| `src/main/slideshow/libreoffice-engine.ts`                           | Linux: spawns `bridge.py`, drives LibreOffice Impress                                   |
| `src/main/slideshow/fake-engine.ts`                                  | In-memory engine for tests (`PPT_ENGINE_FAKE=1`)                                        |
| `src/main/slideshow/bridge-protocol.ts`                              | JSON-lines parser shared by the helpers                                                 |
| `src/main/slideshow/capture.ts`                                      | Window capture of the show (`desktopCapturer`)                                          |
| `src/main/slideshow/placement.ts`, `win-zorder.ts`                   | Where the show window sits relative to the HDMI output                                  |
| `src/main/slideshow/audio-pipe.ts`                                   | Named-pipe PCM reader (PowerPoint / WebView2 sound)                                     |
| `src/main/slideshow/pulse-sink.ts`                                   | Private PulseAudio sink for LibreOffice sound                                           |
| `src/main/slideshow/editor.ts`                                       | Edit in PowerPoint/LibreOffice, working copy, pending apply, revert                     |
| `src/main/slideshow/display-media.ts`                                | macOS display-media request handling                                                    |
| `src/main/slideshow/walk.ts`                                         | Walking PowerPoint windows                                                              |
| `src/shared/playback.ts`                                             | Playback helpers, `SlideshowStatus`, `engineStates`                                     |
| `src/renderer/src/slideshow.ts`, `slideshow-sound.ts`, `lo-sound.ts` | Renderer hooks for the captured stream and sound                                        |
| `src/renderer/src/components/NativeNotices.tsx`                      | Chips and notices (Opening, Ready, Fallback, Resume)                                    |
| `native/ppt-bridge`, `native/lo-bridge`, `native/mac-ppt-bridge`     | The helpers themselves                                                                  |

## Playback modes

`DeckMeta.playback` decides how a deck plays (`src/shared/playback.ts`):

| Mode     | Meaning                                        | Default for                    |
| -------- | ---------------------------------------------- | ------------------------------ |
| `native` | The real slide show, captured into the outputs | Animated PowerPoint decks      |
| `vector` | Pages drawn sharp from the PDF                 | Static PowerPoint, PDF         |
| `images` | The stored PNG slides                          | Everything else; fallback mode |

A missing field means `images` (old decks). Chips in the deck row: **Native** ·
Opening/Ready/Fallback, **Vector**, **Still images**. The deck menu and Deck settings
switch the mode; `deck:setPlayback` refuses a mode the deck cannot use.

## Manager lifecycle

- The manager keeps one show session per native deck, opened from the committed Program
  state (`shown`).
- `manager.ready()` feeds `AppState`'s engine gate: it must be false whenever the engine
  is down or has fallen back, so a take plays as images instead.
- **Heartbeat**: ping every 1000 ms; 3000 ms without an answer means hung →
  `nativeFallback` (the output shows the slide PNG) and a background restart.
- After navigation, the real show position is dispatched as `enginePosition`, which wins
  over the reducer's guess (after-previous, triggers, clicks in the window).
- Back on a slide with an automatic animation only rewinds it in PowerPoint (step -1, same
  slide). The manager then sends `prev` once more; if the show still stays, its position wins.
  Step -1 counts as step 0 everywhere else.
- After a jump, Back can land on a previous slide that was never shown in this show: PowerPoint
  leaves it unbuilt (step 0), and the label follows. Building it would replay its clicks.
- **Resume** brings the native show back once the engine is healthy again.
- Next/Prev first step through a slide's click animations; Prev lands fully built.

## The helpers

| Helper               | Platform  | What it drives                                                                   |
| -------------------- | --------- | -------------------------------------------------------------------------------- |
| `ppt-bridge.exe`     | Windows   | PowerPoint via COM; windowed show sized to the canvas; mirror window; sound pipe |
| `lo-bridge` (Python) | Linux     | LibreOffice Impress via UNO; X11 window id; private PulseAudio sink              |
| `mac-ppt-bridge`     | macOS 13+ | PowerPoint for Mac via AppleScript; ScreenCaptureKit window + sound              |

They all speak the same JSON-lines protocol (`native/ppt-bridge/README.md` documents it;
the others list their differences). Closing stdin is the shutdown signal.

**PowerPoint ownership:** the Windows bridge never kills a `POWERPNT.EXE` it did not
start (the operator may have their own files open), and it does not auto-kill a hung one
it started either. A foreign PowerPoint is used and left running; its sound is neither
captured nor changed, and the operator is told so.

## Capture

- The show is a real window; main captures `window:<handle>:<n>` with `desktopCapturer`
  and the output renders it through `StreamLayer`.
- The crop of the slide inside the captured window is reported by the helper
  (`slideshow:crop`).
- On Windows the captured window is a **parked DWM-thumbnail mirror** (or WGC mirror),
  never the show window itself, so the mouse pointer never enters the picture. If both
  mirrors fail, the output falls back to the slide PNGs and the operator gets a warning.
- The HDMI window reports `output:settled` when the stream is on screen with its
  transition finished.

## Sound

| Platform | Path                                                                                |
| -------- | ----------------------------------------------------------------------------------- |
| Windows  | WASAPI process loopback of PowerPoint → named pipe → `audio-pipe.ts` → AudioWorklet |
| Linux    | LibreOffice plays into the private PulseAudio sink `pptshare_lo` → app reads it     |
| macOS    | ScreenCaptureKit (PowerPoint only) → Unix socket → AudioWorklet                     |

Volume, mute, Black and KV are applied in the output window when the sound goes through
Web Audio. When the app cannot control the source (`AudioRouteMode` `fallback` or
`device`), boost above 100% does not apply and the UI says so. Known gap on macOS:
PowerPoint also plays its own sound on the default output, which the app cannot silence.

## Edit in PowerPoint / LibreOffice

- The deck menu opens a **working copy** (`edit.<ext>`) in a normal editing window.
- Every save is re-exported into the deck's slides and `source.*`.
- A save of a deck that is **on air** waits: "Changes apply when this deck leaves air",
  with **Apply now** as the explicit override. Revert goes back to `original.*`, which is
  never modified.
- On Linux the editor warns about the save format; on macOS Edit is not available yet.

## Placement and z-order

`placement.ts` decides where the show window sits relative to the HDMI output. While HDMI
is on air, the show is kept directly under the output window (which also makes it
topmost). When the live deck is native and the canvas equals the display's pixel size,
the app puts its own window below the show so the audience sees the real PowerPoint
window; for anything else the app window goes back on top. This keeps the pointer out of
the HDMI picture.

## Failure behavior

| Failure                                 | Result                                                         |
| --------------------------------------- | -------------------------------------------------------------- |
| Engine not ready at take                | That take plays as still images                                |
| Engine crashes/hangs while live         | `nativeFallback`: slide PNG + "PowerPoint is not responding…"  |
| Show window closed by the operator      | `error` event → fallback, until resumed                        |
| Capture mirror unavailable (Windows)    | PNG fallback + warning                                         |
| PowerPoint already open by the operator | Used, never killed; sound may be uncontrolled                  |
| Video inside a slide on Linux           | Its sound plays, its picture is not captured (separate window) |

## Platform status

| Platform | Engine             | Status                                                                                                |
| -------- | ------------------ | ----------------------------------------------------------------------------------------------------- |
| Windows  | PowerPoint         | Implemented; window handling verified with real PowerPoint on Windows 11, the rest unverified by hand |
| Linux    | LibreOffice        | Verified only on the dev machine; see `test-checklist.md`                                             |
| macOS    | PowerPoint for Mac | Built and unit tested; **not run against PowerPoint on a real Mac**                                   |

## Tests

- Unit: `manager.test.ts`, `powerpoint-engine.test.ts`, `libreoffice-engine.test.ts`,
  `bridge-protocol.test.ts`, `capture.test.ts`, `audio-pipe.test.ts`, `placement.test.ts`,
  `walk.test.ts`, `editor.test.ts`, `pulse-sink.test.ts`, `display-media.test.ts`, plus
  `src/shared/playback.test.ts`.
- E2E: `npm run test:e2e:native` (FakeEngine: click steps, crash + fallback to PNG, Edit
  while live, vector PDF decks, broken PDF), `test:e2e:native:win` and
  `native-real-open.mjs` on Windows with real PowerPoint, and
  `xvfb-run -a npx vitest run test/integration` with a real LibreOffice.
- By-hand checks: [`test-checklist.md`](../test-checklist.md), "Putar PPT asli" and
  "Putar PPT di Linux (LibreOffice)".
