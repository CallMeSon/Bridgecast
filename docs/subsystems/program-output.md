# Subsystem: Program and output

How the live slide gets from an action to the HDMI picture (and to the operator
monitor), and how the output window behaves on a second display.

## Pieces

| Layer       | Module                                       | Responsibility                                                                                        |
| ----------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Shared core | `src/shared/program.ts`                      | The reducer: `ProgramState`, `Action`, `reduce`, `reconcile`, `pendingTake`, `kvOnAir`, `locateShown` |
| Shared core | `src/shared/sections.ts`                     | Section order, `segmentsOf`, sanitizing                                                               |
| Shared core | `src/shared/zoom.ts`                         | Zoom/pan state and math                                                                               |
| Shared core | `src/shared/media.ts`, `media-seek.ts`       | Media clock for video decks                                                                           |
| Shared core | `src/shared/canvas.ts`                       | Canvas validation, `contentRect`                                                                      |
| Main        | `src/main/state.ts`                          | `AppState`: reducer + live-show gates + air event/KV/canvas                                           |
| Main        | `src/main/display-output.ts`                 | `HdmiOutput`: the fullscreen second-display window                                                    |
| Main        | `src/main/hdmi-plan.ts`                      | Pure placement of that window                                                                         |
| Main        | `src/main/desktop-guard.ts`                  | Linux GNOME guard while HDMI shows                                                                    |
| Renderer    | `src/renderer/src/OutputView.tsx`            | The Program renderer (`#/output`, HDMI and network roles)                                             |
| Renderer    | `src/renderer/src/model.ts`                  | `outputSource`, `nextView`, `tally`, `canNext`, gain                                                  |
| Renderer    | `components/SlideLayers.tsx`, `layers.ts`    | Layered slide rendering with reveal/fade                                                              |
| Renderer    | `components/PdfLayer.tsx`, `StreamLayer.tsx` | Vector pages and captured streams                                                                     |
| Renderer    | `stage.ts`, `use-instant-zoom.ts`            | Canvas stage math and instant zoom                                                                    |

## ProgramState in one table

| Field          | Set by  | Meaning                                                                                              |
| -------------- | ------- | ---------------------------------------------------------------------------------------------------- |
| `deckId/index` | Reducer | Operator position in the active event                                                                |
| `shown`        | Reducer | What the output shows (`null` = STANDBY); carries slide file, fit, audio, web, step, playback, video |
| `frozen`       | Reducer | Output held, position free to move                                                                   |
| `black`        | Reducer | Output black                                                                                         |
| `kv`           | Reducer | KV pressed (never on with black)                                                                     |
| `kvUrl`        | Main    | URL of the KV to show (active event's, or the pressed one)                                           |
| `transition`   | Reducer | `cut` or `fade`                                                                                      |
| `autoAdvance`  | Reducer | Next may leave the deck                                                                              |
| `take`         | Reducer | Counts takes; a repeated take replays a video                                                        |
| `webHold`      | Main    | Live web page failed; output holds its last good frame                                               |
| `canvas`       | Main    | Resolved output size (`origin: event` or `default`)                                                  |
| `airEvent`     | Main    | Event the output belongs to                                                                          |
| `zoom`         | Reducer | Live picture zoom, reset by a take/off air                                                           |
| `media`        | Reducer | Media clock while a video deck is on air                                                             |

## AppState gates (main)

`AppState.dispatch` is the only place where a show action is accepted. It enforces, in
order:

1. **Live web page owns arrows.** If a web deck is on air and not frozen, Next/Prev are
   forwarded to the page as `ArrowRight`/`ArrowLeft` (not inside the page's text while
   Interact is on) and the position never moves.
2. **Reducer.** An unknown or no-op action returns the same state.
3. **Engine gate.** Taking a native deck while its engine is not ready plays that take as
   `images` (never black, never desktop) and marks it `fromStart` (`playAsImages`);
   `resumeNative` is refused until ready.
4. **Web ready gate.** A take that would put a not-ready web page on air is refused
   ("Web page not ready").
5. **K/B-off gate.** Turning Black or KV off while a failed web page is behind it is
   refused until the page is ready again. Unfreeze is refused the same way (a page reloaded
   while frozen has no HOLD).
6. **Resume gate.** `resumeWeb` only once the page has recovered.
7. Commit and broadcast (`program:state`).

The `AppState` also keeps a per-event operator position, so switching tabs restores where
you were and never changes the output. `resolveAir` decides the air event, KV URL and
canvas from what is actually on the output.

## The reducer rules that matter

- `next`/`prev` with a **pending take** first take the current position live, then step.
- **Hidden slides are skipped** in every mode.
- **Freeze** moves only the operator position; unfreeze returns the position to `shown`.
- **Sections**: auto advance stops at the end of a section; `nextSection`/`prevSection`
  jump to the first slide of the next/previous section with slides.
- **Native steps**: Next/Prev step inside a live slide's click animations; Prev lands on
  a fully built slide.
- **`enginePosition`** corrects `shown` from the real show and never counts as a take.
- **`nativeFallback` / `resumeNative`** switch the live deck between native and images. The show
  resumes fully built, except a slide with `fromStart`: a take that only waited for the show
  starts at step 0. A move inside the deck or a failure drops the mark.
- **`offAir`** clears `shown`, freeze, black, KV, hold and zoom, but keeps the position and
  air event.
- **`toggleBlack`** clears KV; **`toggleKv`** at STANDBY turns black on instead when the KV
  goes off.

## What the output draws

`outputSource` in `model.ts` decides, in this precedence:

1. **Black** → black.
2. **KV on air** → the event's key visual (always Fit).
3. **Web page** → the captured page stream.
4. **Native deck** → the captured PowerPoint/LibreOffice window stream.
5. **Vector deck** → the PDF page drawn by `PdfLayer` (pdf.js).
6. **Video slide** → the video element synced by the media clock.
7. **Image slide** → the PNG.

`SlideLayers` keeps the previous layer until the new one is decoded and painted, so a
Next never flashes black. The output reports `output:ready` after its first committed
layer; the HDMI window is shown only after that.

Slides are drawn into the **canvas** (`stageRect` centers it, Fit/Fill/Stretch inside it)
and the canvas is scaled to the window. The rest of the window is letterbox black.

## The HDMI window

`HdmiOutput` (`display-output.ts`):

- Is created when HDMI is enabled and destroyed when it is disabled or on quit.
- Covers exactly one display (`hdmi-plan.ts`), borderless, `showInactive`, `focusable:
false`, not in the taskbar; it can never take the keyboard from the operator.
- **Never** goes on the display holding the operator window; if the operator window moves
  there, HDMI is hidden with an error and re-planned when it moves away.
- Follows monitor hot-plug: unplugged → hidden (never moved to another screen);
  re-plugged → shown again; resolution/scale change → bounds re-applied.
- Reports `showing | hidden | off | error` (`hdmi:status`), with a message that says how to
  fix an error.

## Canvas and zoom

- **Canvas** is the output picture size: machine default in the header's Canvas chip
  (`1920×1080`, `3840×2160`, `1280×720`, Match HDMI display, Custom; 320–7680 per side,
  at most 3840×2160 total, even sides). An event may override it (New event dialog or Deck
  settings). Changing it while something visible is on air asks for confirmation.
- **Fit/Fill/Stretch** is per deck and applies live without replaying a video.
- **Zoom** is operator-only, applies while a slide is live, and resets on every take and
  Off air. `Ctrl+wheel` zooms; the controls and pan gestures are in `ZoomControls.tsx`
  and `pan-hold.ts`.

## Media player

A deck imported from a single video file (`source: 'media'`) gets a media clock:
play/pause/seek/restart/loop are reducer actions (`media*`), the `MediaBar` drives them,
and the output syncs the `<video>` element to the clock. A repeated take restarts it.

## HDMI desktop guard (Linux GNOME)

While HDMI shows, `desktop-guard.ts` turns off Super/Activities, hot corners, the app grid,
overview shortcuts, show desktop and Super+P through `gsettings`, and keeps the display
awake. It restores the settings when HDMI stops (off, hidden, error) and on quit, and
restores saved originals at the next start after a crash. A setting the user changed in
the meantime is left alone; a `gsettings` failure is only logged. Known limits (not
covered): three-finger swipe, notifications, Alt+Tab, other desktops, Windows and macOS.
Not yet verified with a real second display.

## Failure behavior

| Failure                                | What the audience sees                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| Native engine down/hung while live     | The slide's PNG + a warning; returns to native when healthy                                |
| Web page fails while live              | HOLD: last good frame; operator decides                                                    |
| Capture of the page/native window ends | Last good frame / PNG fallback                                                             |
| HDMI display unplugged                 | Output hidden; returns when the same display reconnects                                    |
| PDF page cannot render                 | The slide PNG                                                                              |
| Output renderer crash                  | The dead HDMI window stays as a cover until the rebuilt one is ready; show state untouched |

## Tests

- `src/shared/program.test.ts` (the reducer, the most important unit suite),
  `src/main/state.test.ts` (gates), `src/main/hdmi-plan.test.ts`,
  `src/renderer/src/model.test.ts`, `src/renderer/src/stage.test.ts`.
- E2E: `smoke.mjs` (output/HDMI planning), `layout.mjs` for the console side.
