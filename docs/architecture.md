# Architecture

Bridgecast is one Electron application: a Node **main process** that owns all state and
side effects, a **preload** script that exposes a typed API, and one **renderer** bundle
that runs in several window roles (operator console, HDMI output, network output, web
deck Prepare, pop-out panels). Pure logic shared by both sides lives in `src/shared/`.

## The shape

```
                       ┌──────────────────────── Electron app ────────────────────────┐
                       │                                                              │
  Renderer windows     │   Main process (Node)                                        │
  ─────────────────    │   ────────────────────                                       │
  Operator console ──┐ │   AppState        Program reducer + gates                    │
  HDMI output      ──┤ │   IPC handlers    registerIpc / registerWebIpc / …           │
  OMT output       ──┼─┼─▶ Library         events.json + decks/<uuid>/ on disk            │
  Prepare window   ──┤ │   HdmiOutput      fullscreen window on the second display     │
  Pop-out panels   ──┘ │   NetOutput       offscreen renderer → worker → OMT / NDI     │
      window.api       │   WebHost         one page per web deck                      │
     (preload, typed)  │   SlideShowManager native PowerPoint / LibreOffice playback   │
                       │   Clicker, DesktopGuard, UpdateManager                       │
                       │                                                              │
                       │   Spawned native helpers:                                    │
                       │   ppt-bridge.exe · web-bridge.exe · key-bridge.exe ·         │
                       │   lo-bridge (python) · mac-ppt-bridge                         │
                       └──────────────┬───────────────────────────────┬───────────────┘
                                      │ HDMI                          │ OMT / NDI
                                      ▼                               ▼
                               projector / LED wall          vMix / OBS / NDI Monitor
```

| Layer       | Location        | Owns                                                                 |
| ----------- | --------------- | -------------------------------------------------------------------- |
| Main        | `src/main/`     | State, disk, windows, native processes, capture, network, updates    |
| Preload     | `src/preload/`  | `window.api`: the only bridge between renderer and main              |
| Renderer    | `src/renderer/` | React UI: operator console, outputs, Prepare window, pop-outs        |
| Shared core | `src/shared/`   | Pure, unit-tested logic and the IPC contract                         |
| Native      | `native/`       | C#/Python/Swift helpers that drive PowerPoint, WebView2, LibreOffice |

## Process and window roles

One renderer bundle serves every window; `src/renderer/src/main.tsx` picks the role from
the URL hash:

| Window           | Entry                 | Role (`AppWindowRole`) | Purpose                                           |
| ---------------- | --------------------- | ---------------------- | ------------------------------------------------- |
| Operator console | `#/`                  | `operator`             | The whole UI, Home and event tabs                 |
| HDMI output      | `#/output`            | `hdmi`                 | Borderless fullscreen Program on a second display |
| Network output   | `#/output?role=omt`   | `omt`                  | Offscreen Program renderer for OMT/NDI            |
| Web deck Prepare | `#/prepare?deck=<id>` | `prepare`              | A small browser to sign in / navigate a web deck  |
| Pop-out panel    | `popout.html`         | `operator`             | A dock panel in its own window                    |

Main validates IPC senders against these roles (`fromAppWindow`, `appHandle`,
`frameSenderAllowed`); a web deck page has no preload and can never reach IPC.

## The core: Program state

`src/shared/program.ts` is the heart: a pure reducer over `ProgramState` with an
`Action` union. It knows slides, decks, sections, freeze, black, KV, zoom, web holds and
the media clock, but it knows nothing about Electron, disk or windows.

`src/main/state.ts` wraps it in `AppState` and adds the cross-cutting gates a live show
needs:

- a web page goes on air only when it is **ready** (loaded and captured once);
- a native deck whose engine is not ready plays as still images;
- Black/KV going off, and Unfreeze, are refused while the web page is not ready;
- Next/Prev on a live web page are forwarded to the page as arrow keys;
- the KV, canvas and "air event" follow what is on the output, not the selected tab;
- every no-op returns the same object, so callers can compare by identity.

Main broadcasts every committed state as `program:state`; every window renders from it.
The renderer may also run the same reducer locally to preview what Next will do
(`src/renderer/src/model.ts`), but only main's state is authoritative.

## Data and media flow

1. **Import** (`src/main/import/`, `src/main/import-queue.ts`): PowerPoint/PDF/folder/
   video/image files become a deck of PNG slides (plus notes, click counts and the
   original file) stored by `Library`.
2. **Library** (`src/main/library.ts`): `events.json` lists events; each deck is a
   folder `decks/<uuid>/` with `deck.json`, slide PNGs and source files.
3. **Program**: the operator (or clicker) dispatches an action; `AppState` reduces it and
   broadcasts the new `ProgramState`.
4. **Output**: the HDMI window, the offscreen network window and the operator monitor all
   render the same state. The picture is drawn at **Canvas** size and scaled into the
   window; slides are decoded from `slide://<deckId>/<file>`.
5. **Capture** (for native slides and web pages): main captures the helper window and the
   output shows the stream; if capture fails, the slide PNG stays on screen.
6. **Network**: the offscreen window's frames go to a worker thread that hands them to
   `libomt` and/or the NDI runtime.

## Custom protocols

The renderer is sandboxed from the filesystem; two privileged schemes serve it:

| Scheme             | Serves                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| `app://bridgecast` | The built renderer itself (`src/main/app-protocol.ts`)                                             |
| `slide://…`        | Deck slides, thumbnails, KV images, PDFs and video with byte ranges (`src/main/slide-protocol.ts`) |

`slide://` is whitelisted by file name and checked to stay inside the library folder;
`deckId` is always a UUID. In development the renderer comes from the Vite dev server
instead of `app://`.

## Invariants the code is built around

1. **Never black, never desktop.** Any failure (lost page, engine down, capture down,
   unrenderable PDF page) falls back to the slide PNG or holds the last good frame.
2. **The output never appears on the operator's own display.** HDMI is planned around the
   operator window's display (`hdmi-plan.ts`), and hidden when there is no other display.
3. **What is on air is never ambiguous.** `shown` is what the audience sees; the operator
   position is separate; Freeze moves only the position; `take` counts what went live.
4. **Exactly one window plays sound on this PC** (HDMI if it shows, otherwise the network
   output), with Monitor as the operator-only exception.
5. **Main is the only writer.** Renderers ask; they never touch disk, native processes or
   the library directly.
6. **Pure logic is extracted and tested.** Anything that can be decided without Electron
   lives in `src/shared/` or a plain `.ts` module next to its component, with a Vitest
   test in the node environment.

## Where things live (short version)

- Program reducer, canvas, audio levels, sections, zoom, media clock: `src/shared/`.
- Composition root and all IPC: `src/main/index.ts`.
- State wrapper and gates: `src/main/state.ts`.
- Storage: `src/main/library.ts`.
- Operator UI: `src/renderer/src/App.tsx`, panels in `src/renderer/src/dock/`.
- Output rendering: `src/renderer/src/OutputView.tsx`, `model.ts`, `components/SlideLayers.tsx`.

The full file-by-file tour is in [code-map.md](code-map.md).
