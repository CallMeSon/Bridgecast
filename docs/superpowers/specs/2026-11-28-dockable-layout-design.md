# Dockable layout: panels, View menu, pop-out windows (dockview)

Status: design approved in brainstorming on 2026-11-28. The Audio Mixer panel is specified in `2026-11-28-audio-mixer-design.md`.

## Why

The operator console is a fixed three-column layout. On some setups it is too crowded, and some operators have more than one monitor. The user wants to:

- see which panels exist and add them to the layout (a **View** menu)
- move panels to other places in the layout
- **pop a panel out** into its own window, for example onto a second monitor

Prior art the user pointed to: Adobe Premiere Pro (panels, groups, drop zones, floating windows, saved workspaces, Window menu) and vMix (a fixed main UI plus extra views on other monitors).

The user asked explicitly not to hand-build docking, because a custom build would be buggy and not ready. A maintained library is required.

## Goals

- Use **dockview** (`dockview-react`, version pinned, 8.10.0 at the time of writing).
- Every current region becomes a panel with a stable id. The Audio Mixer is a new panel.
- Panels can be dragged to dock (split) or to group as tabs, and resized.
- Panels (except Program) can be closed and reopened from **View**.
- Panels (except Program) can be **popped out** into an OS window that can be moved to another monitor, and docked back.
- The layout saves itself and comes back after a restart, including pop-outs.
- **Reset layout** in View returns to the default layout.

## Non-goals

- Named workspaces (Premiere "Editing", "Audio"). The saved layout is JSON, so they can be added later; not in this work.
- Floating panels inside the main window (dockview supports it; not needed now).
- Moving the HDMI/OMT output windows into the layout. Those stay as they are.

## Anti-goals

- Program can be closed, popped out or hidden by accident. Program is locked in the main window.
- A shortcut (Space, arrows, F, K, B, N, the global clicker) stops working because focus is in a pop-out window.
- A layout change during a live event changes what is on air or interrupts sound.
- A broken or old saved layout leaves the operator with a blank or unusable window. A layout that fails to load falls back to the default.

## Panels

The builder confirms the exact split against the current components. The starting list:

Today `NextPanel.tsx` is the whole right panel: Up next on top, then two tabs. The Controls tab holds the Transition control, the "Continue to next deck" switch and the Deck settings slot. The Info tab holds Notes. The section and deck navigation (`Controls.tsx`, passed in as the `navigation` slot) sits under Up next. The split (decided after the builder check):

| id | Panel | From today | Lockable |
|---|---|---|---|
| `program` | Program monitor and transport bar | center (`Program.tsx`, `TransportBar.tsx`) | locked: no close, no pop-out |
| `decks` | Decks library | left (`Library.tsx`) | |
| `strip` | Slide strip | below Program (`Strip.tsx`) | |
| `up-next` | Up next card plus section/deck navigation (`Controls.tsx`) | top of `NextPanel` | |
| `deck-settings` | Transition, "Continue to next deck", Deck settings | `NextPanel` Controls tab | |
| `notes` | Notes | `NextPanel` Info tab | |
| `audio` | Audio Mixer | new | |

- The right panel's own tab strip goes away. dockview's tabs replace it. In the default layout `deck-settings` and `notes` are grouped as tabs in one group under `up-next`, so the right column looks like today.
- The collapsible `PanelSection`s inside the right panel go away: each former section is now a panel, or part of one. `panel-sections.ts` and its tests are removed. The `panel-tab` key seeds which of `deck-settings` / `notes` is the active tab in the default layout.
- `Splitters.tsx` and its fixed three-column CSS go away. dockview does sizing. The old `panel-layout` sizes have a different shape; the builder maps the left and right widths to the default layout's initial sizes if simple, otherwise drops them.
- The header with the output chips stays outside the dockview area.

The default layout reproduces today's arrangement as closely as dockview allows, so nothing moves for current users until they move it.

**Panels stay mounted.** Panels use dockview's `renderer: 'always'`, so moving, grouping or popping out a panel does not reset its state. This keeps today's rule from `NextPanel` that controls keep their state. Where a component still remounts in a pop-out, the state it must keep is lifted to `App.tsx` or a context. The builder chooses which; App props are already threaded into every region.

**File drops** (`DropOverlay`, window-level) work in the main window only. A file dropped onto a pop-out is ignored. Not worth extra code now.

## Spike result (2026-11-28, throwaway, Electron 45 + dockview-core 8.10.0)

| Loading | Pop-out |
|---|---|
| `file://` (`loadFile`, the packaged build today) | fails: dockview refuses `file:` pop-out URLs (`url-refused`) before calling `window.open` |
| privileged custom protocol (`standard`, `secure`) | works, **only if** `setWindowOpenHandler` returns `allow` with `overrideBrowserWindowOptions.webPreferences` `{ sandbox: false, contextIsolation: true }`, matching the operator window. Otherwise Electron opens the window in a separate process and `window.open` returns null (`blocked`). |

In the working case:
- the panel element rendered into the pop-out document
- a `keydown` listener on the pop-out window fired (synthetic event only, not a real key press)
- a `ResizeObserver` created in the opener fired for an element in the pop-out
- `toJSON()` included the pop-out group

Not proven: real OS key presses, closing a pop-out (`onWillClosePopoutWindow`), a real packaged Windows build.

## Design

### Loading the renderer over a custom protocol

- Packaged builds load the operator window from a privileged custom scheme (for example `app://bridgecast/index.html`) instead of `loadFile`. Dev keeps the Vite dev server URL.
- The scheme is registered with `protocol.registerSchemesAsPrivileged` (`standard`, `secure`, plus what fetch, workers and media need) before `ready`, and served with `protocol.handle` from the renderer output folder only. Path traversal is refused. This follows the whitelist approach of `slide-protocol.ts`.
- The CSP in `index.html` (`'self'`) keeps working; the spike confirmed `script-src 'self'` on the custom scheme. The builder checks `slide:` images, `blob:` media and the audio worklets (`?worker&url`) under the new origin.
- localStorage is per origin. Moving from `file://` to `app://` loses the saved splitter sizes, panel tab and theme preference unless they are carried over. The builder carries over the keys the app uses (one-time copy on first start, through main or a migration page), or accepts the loss and lists it in the changelog. Recommendation: carry them over.
- Four windows load the same `index.html` bundle with `loadFile` and a hash route: operator (`main/index.ts`), HDMI output (`display-output.ts`), OMT offscreen (`net-output.ts`) and Prepare (`web/prepare-window.ts`). All four move to the scheme, and the `hash` option becomes a URL fragment. If one of the three non-operator windows cannot move safely, it may stay on `file://`: none of them depends on localStorage. The builder says which in the plan.
- `slide://` is already a registered scheme (`main/index.ts`). From an `app://` origin it is cross-origin, and output windows use `crossorigin` video. Add `corsEnabled` to the `slide` privileges or send `Access-Control-Allow-Origin` for the app origin. Prove it with the existing e2e suites (video, PDF, web snapshots).
- The worklets and the PDF worker are imported with `?url` / `?worker&url` (`OutputView.tsx`, `use-monitor-sound.ts`, `pdf-doc.ts`). They must resolve under the scheme. The CSP's `worker-src 'self'`, `img-src slide:` and `media-src slide: blob:` stay.

### Pop-out windows

- `setWindowOpenHandler` on the operator window allows only the app's own `popout.html` on the app origin (dev: the dev server origin), with `webPreferences { sandbox: false, contextIsolation: true }`, a title, no menu bar and a minimum size. Every other URL keeps today's behaviour (http(s) to the browser, everything else denied).
- `popout.html` is a bare same-origin page with the same CSP. dockview copies the styles in.
- React renders the panel into the pop-out through dockview. State, `window.api` and IPC stay in the operator window. The pop-out document never calls IPC, creates no `AudioContext` and plays no media. No new window role. Meters in a pop-out are drawn by the opener's timers writing to DOM nodes in the pop-out.
- **Shortcuts: the rule.** Every key that works with focus in the main window works the same with focus in a pop-out: all of `keyToAction`, plus the component-level handlers. Text inputs and `data-no-shortcuts` hosts keep their own keys, as today. Today there is no single handler. `App.tsx` and `Program.tsx` have their own `keydown` listeners, and `OffAirButton`, `OutputMenu`, `menuNav` and `EventTabs` bind to `window`/`document` directly, some in capture phase. The work:
  - a shared helper that installs the operator key handling on a given window and returns a disposer
  - called for the main window at start, and for each pop-out on `onDidAddPopoutGroup`, removed on `onWillClosePopoutWindow`
  - component listeners that must reach a pop-out bind to their element's `ownerDocument` / `defaultView`, not the global `window`
  - the operator focus-ring listeners in `main.tsx` (`pointerdown`, `keydown`) are installed on pop-outs too
- **Background throttling**: the main use case is a pop-out on a second monitor while the main window is covered or minimised. React and the timers run in the opener, so Chromium throttling of a hidden opener would freeze the pop-out. Set `backgroundThrottling: false` on the operator window (check what it has today) and prove in e2e that a pop-out keeps updating while the main window is minimised.
- **Closing**: when the operator closes the pop-out window, its panels dock back into the main window (they are not lost). The Electron close path uses `onWillClosePopoutWindow`.
- When the main window closes, pop-outs close with it.
- A pop-out that fails to open (`onDidOpenPopoutWindowFail`) leaves the panel docked and shows a short notice.
- Saved pop-outs restore at their last position: `fromJSON` re-opens them at start through `window.open`, with no user gesture, which Electron allows. The handler must be in place before the renderer restores the layout. A pop-out whose saved position is off every connected display (a monitor was unplugged) opens on the primary display. This check runs in main, in the window-open handler or on `did-create-window`, with the `screen` module. No new IPC channel is needed.
- Reset layout changes only the layout. Program state, HOLD and what is on air are not touched.
- Per-window code (`ResizeObserver`, `requestAnimationFrame`, document-level listeners, focus handling, `document.querySelector` calls) is checked in every panel component so it works in the pop-out document. Code that reaches `document` or `window` directly is changed to use the element's `ownerDocument` / `defaultView`.

### View menu

- An entry in the header. Follow the existing menu pattern (`OutputMenu.tsx`, keyboard navigation in `menuNav.ts`).
- Lists every panel with a check mark when it is open. Choosing a closed panel opens it at its default place. Choosing an open panel focuses it (it does not close it; the panel's own close button closes it).
- Program is listed and always checked; it cannot be unchecked.
- **Reset layout** at the bottom: confirms first, then closes pop-outs and restores the default.

### Persistence

- `api.toJSON()` saved to localStorage under a new key, debounced, on every layout change.
- On start: `fromJSON`. If it throws or the JSON lacks Program, use the default layout. Unknown panel ids from a newer or older version are dropped.
- A pure module (no DOM) holds the default layout, the panel registry (id, title, locked) and the validate-and-repair step. It is unit tested.

## Constraints

- No hand-built docking. dockview does docking, groups, drag and drop, pop-out and serialisation.
- Tests run in node without jsdom. Layout logic is plain `.ts`. Drag, View and pop-out are covered by an e2e suite (Playwright, `electronApp.waitForEvent('window')` for the pop-out).
- E2E launches spread `linuxArgs`. Pop-out e2e must run on Linux (xvfb) and be listed for a Windows field check in `docs/test-checklist.md`.
- Check Context7 docs for dockview and Electron `protocol` / `setWindowOpenHandler` before coding (repo rule).
- UI tasks load the `impeccable` skill and follow `DESIGN.md` / `PRODUCT.md`. dockview's theme is mapped to the app's tokens; the dark palette is pinned and not retuned.

## Approaches considered

1. **dockview** (picked). Zero dependencies, active (8.x, released November 2026), React 19 peer support, pop-out windows and floating groups built in, JSON save/restore, and an Electron close hook.
2. FlexLayout (Caplin). Mature, also has pop-out and JSON, but needs its own `popout.html` handling and has less Electron guidance. A reasonable fallback if dockview blocks.
3. Hand-built docking on the existing `Splitters`. Rejected by the user: too much custom drag-and-drop and multi-window code to get right.
4. vMix-only model (fixed layout, only some panels pop out). Rejected in favour of full docking, because dockview gives it at the same cost; Program stays locked to keep the live-event safety of a fixed core.

## Order

1. Custom protocol loading (needed by pop-out in packaged builds; useful on its own).
2. dockview with the panel registry, default layout, persistence, View and Reset.
3. Pop-out with shortcuts, close handling and display recovery.
4. Audio Mixer as a panel (if it shipped earlier as a right-panel tab, it moves here).

## Left to the builder

- Exact panel split where today's components do not separate cleanly (for example Transition vs Deck settings).
- The localStorage carry-over mechanism.
- dockview theme mapping details.
