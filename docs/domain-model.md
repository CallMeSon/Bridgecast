# Domain model and glossary

The words Bridgecast uses, and the state model behind them. Terms in **bold** are the
ones the code and the UI use. The behavior source of truth is
[`FEATURES.md`](../FEATURES.md) with [`features/`](features/); this document explains the model
a developer needs.

## Content objects

| Term            | Meaning                                                                                                                                                                                                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Event**       | One show (a venue, a client, a day). Holds an ordered list of decks, optional sections, a KV image, an optional canvas override, optional output wishes, and archive/metadata flags. `EventMeta` in `src/shared/types.ts`.         |
| **Deck**        | One imported source: a PowerPoint file, a PDF, a folder of video slides, an image, a single video file, or a web page. `DeckMeta`: id (UUID), name, source kind, slide size, slides, fit, audio, playback mode, optional web info. |
| **Slide**       | One page of a deck. `SlideMeta`: PNG file name, speaker notes, optional video file and duration, click count, hidden flag.                                                                                                         |
| **Section**     | A named divider in an event's deck list. Stored as `{id, name, at}`: it starts before `deckIds[at]`. A boundary for auto advance.                                                                                                  |
| **KV**          | _Key visual_: one image per event, shown as a hold image (between speakers, at standby). Stored as `<uuid>.<ext>` under the event.                                                                                                 |
| **Orphan deck** | A deck folder on disk that no event lists (for example after a lost `events.json`). The operator can put it back.                                                                                                                  |

## Broadcast vocabulary

Bridgecast behaves like a small program bus, not like PowerPoint on a second screen.

| Term                  | Meaning                                                                                                                                                        |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Program (PGM)**     | What the audience sees on the output.                                                                                                                          |
| **Operator position** | `ProgramState.deckId` + `index`: where the operator has navigated to. It can differ from what is shown.                                                        |
| **`shown`**           | `ProgramState.shown`: the slide actually on the output right now (`null` = STANDBY).                                                                           |
| **Take**              | Putting a slide live. `ProgramState.take` counts takes; a repeated take of a video slide replays it.                                                           |
| **STANDBY**           | Nothing shown (`shown === null`). The KV may show by itself.                                                                                                   |
| **LIVE**              | A slide is on the output, not frozen, not black, no KV.                                                                                                        |
| **FROZEN**            | The output is held on a slide while the operator position moves (a preview).                                                                                   |
| **BLACK**             | The output is black.                                                                                                                                           |
| **KV on air**         | The event's key visual is on the output. Never together with Black.                                                                                            |
| **NEXT**              | What the next take will put live. Shown in the _Up next_ panel.                                                                                                |
| **Freeze**            | Hold the output; the operator can move around. Unfreeze keeps the held slide live and returns the position to it.                                              |
| **Black**             | Blank the output.                                                                                                                                              |
| **Cut / Fade**        | Transition used when a slide goes live.                                                                                                                        |
| **Auto advance**      | Off by default: Next on the last slide moves to the next deck (and Prev to the previous one). Within a section only; it stops at a section end.                |
| **Pending take**      | Nothing from the event's decks is on the output (STANDBY or another event), so Next first takes the current position live instead of stepping past it.         |
| **Air event**         | The event the output belongs to (`ProgramState.airEvent`): the event of the slide/KV on air, or the last one at STANDBY. It owns the canvas and saved outputs. |
| **Active event**      | The event whose tab is open (`AppState.eventId`). The operator position belongs to it; switching tabs never changes the output.                                |
| **Tally**             | The state tag: LIVE, FROZEN, BLACK, KV, STANDBY (and NEXT for what comes next).                                                                                |
| **Step / clicks**     | Animation steps inside a native PowerPoint slide. `clicks` is how many the slide has; `step` is where the show is.                                             |

## Output vocabulary

| Term                     | Meaning                                                                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Output**               | What the audience sees: the HDMI window, and/or the OMT and NDI network senders.                                                                                                |
| **Monitor**              | The operator window's own preview of Program (and the optional Monitor sound).                                                                                                  |
| **Canvas**               | The output picture size in pixels (`1920×1080` default). Slides are drawn into it and the whole canvas is scaled to the HDMI window. An event may override the machine default. |
| **Fit / Fill / Stretch** | How a deck's slide fills the canvas: contain (black bars), cover (crop) or distort. Default Fit.                                                                                |
| **Content only**         | OMT/NDI send just the slide rectangle, without the Fit bars. On by default.                                                                                                     |
| **Zoom**                 | Operator zoom of the live picture. Reset by every take and by Off air.                                                                                                          |
| **Media clock**          | The play/pause/seek state of a video deck on air (`ProgramState.media`).                                                                                                        |
| **HDMI**                 | The fullscreen borderless output window on a second display. It never appears on the operator's display.                                                                        |
| **OMT / NDI**            | Network output protocols (Open Media Transport, Network Device Interface) received by vMix, OBS, NDI Monitor.                                                                   |
| **Source name**          | What receivers see: `HOSTNAME (NAME)`.                                                                                                                                          |

## Sound vocabulary

| Term                | Meaning                                                                                                         |
| ------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Deck volume**     | Per-deck level, 0–400 (100 = normal, above is boost).                                                           |
| **Master volume**   | Global level, 0–100.                                                                                            |
| **Effective gain**  | `0` when the deck or master is muted, else `deck/100 × master/100` (`effectiveGain`).                           |
| **Route**           | Where the sound goes: `local` (this PC), `omt`/`network` (network outputs), `both`.                             |
| **Monitor**         | Operator-only listening, on its own device or the output device.                                                |
| **One-window rule** | Exactly one window plays sound on this PC: the HDMI window while it shows, otherwise the network output window. |

## Web deck vocabulary

| Term           | Meaning                                                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Web deck**   | A deck whose content is a live web page (`DeckMeta.source === 'web'`). One page per deck.                                                                                            |
| **Ready gate** | A web page may go on air only after it is loaded and a captured frame has arrived (`frameSeen`).                                                                                     |
| **HOLD**       | The live page failed (load error, crash, hang, capture ended): the output keeps the last good frame until the operator takes another deck, K/B, or resumes. It never ends by itself. |
| **Interact**   | Whether the operator's clicks/typing reach the page. On air it is opt-in and shows a banner; Esc turns it off.                                                                       |
| **Prepare**    | The small browser window for a web deck (sign in, navigate, play the presentation).                                                                                                  |
| **Backend**    | What hosts the page: Electron's hidden window, the Windows WebView2 helper, or the PC's Chrome on Linux.                                                                             |

## Native playback vocabulary

| Term         | Meaning                                                                                                                                                                 |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Playback** | How a deck plays: `native` (real PowerPoint/LibreOffice show), `vector` (pages drawn from the PDF) or `images` (PNG slides). Missing = `images`.                        |
| **Engine**   | The program that plays the native show: `ppt-bridge.exe` + PowerPoint, `lo-bridge` + LibreOffice, `mac-ppt-bridge` + PowerPoint for Mac.                                |
| **Fallback** | The engine failed or hung: the deck plays as still images (never black, never desktop) until resumed.                                                                   |
| **Resume**   | Bring the native show back once the engine is healthy again.                                                                                                            |
| **Edit**     | Open a working copy in PowerPoint/LibreOffice; every save is re-exported. A save of a live deck waits until it leaves air ("Changes apply when this deck leaves air."). |

## The state machine

The reducer (`src/shared/program.ts`) is the formal model. In words:

```
        take / next / prev / goto / selectDeck
STANDBY ───────────────────────────────────▶ LIVE ◀──────────────┐
   ▲                                         │  │                 │
   │                                         │  └── freeze ──▶ FROZEN
   │                                         │                    │
   │                                         │◀── unfreeze ───────┘
   │                                         │
   │                                         ├── black ──▶ BLACK
   │                                         ├── kv ─────▶ KV on air
   │                                         └── web failure ──▶ HOLD (stays LIVE visually)
   │
   └──────────────── off air (never Black) ────────────────────────────
```

Important rules:

- **Black, KV and Freeze are exclusive in display.** KV is never on air together with Black.
- **Off air goes to STANDBY**, never to Black, and keeps the operator position and air event.
- **Freeze moves the operator position only.** `shown` stays. Unfreeze returns the position to the held slide.
- **A take resets zoom** and increments `take`; freeze movement does not.
- **Hidden slides are skipped** by Next/Prev in every mode (a hidden slide can still be reached by `goto`).
- **The live web page owns Next/Prev.** While a web deck is on air and not frozen, Next/Prev send one arrow key to the page and never move the deck position. Leaving is deliberate: D, Shift+D, N, Shift+N, B, K, or picking another deck.
- **The engine is the truth for native position.** `enginePosition` corrects `shown` after the slide show moves by itself (after-previous, triggers, clicks in the window); it is never a new take.
- **Every no-op returns the same object.** Callers rely on identity to know whether anything changed.

## Naming in the code

- `ProgramState.deckId`/`index` = operator position; `ProgramState.shown` = output.
- `frozen`, `black`, `kv`, `webHold` are the explicit output flags.
- `airEvent` and `canvas` are derived by main (`AppState.resolveAir`), never by the reducer.
- "live" in the code usually means "on the output" (a web deck or a native show), not "playing in a window".
- A deck on the output is found by **slide file name**, not index, so reordering never changes the picture (`ShownSlide.file`, `locateShown`).
