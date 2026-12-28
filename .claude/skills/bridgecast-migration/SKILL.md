---
name: bridgecast-migration
description: Use when working on Electron vs Tauri shell architecture, IPC channels, updater behavior, or Tauri migration parity. Enforces target-shell selection, IPC parity, updater isolation, and handoff tracking.
---

# Bridgecast Migration & Dual-Shell Parity

Electron (`src/`) is the shipping product until Tauri (`tauri/`) passes every E2E suite, every automated acceptance criterion, and an owner field check at a real event.

## 1. Determine target shell before editing

1. **Pure shared logic (`src/shared/`)**: shared by Electron main/renderer and mirrored by Rust crates in `tauri/crates/` (`program-rs`, `settings-rs`, `canvas-rs`, `clicker-rs`, `displays-rs`, `hdmi-plan-rs`, `omt-rs`, `park-rs`, `placement-rs`, `playback-rs`, `popout-rs`, `sections-rs`, `update-rs`, `walk-rs`, `web-rs`, `web-host-rules-rs`, `audio-pipe-rs`). Keep semantics identical across TS and Rust.
2. **Renderer (`src/renderer/`)**: one React bundle shared by both shells. Tauri overrides only Electron-specific modules via `tauri/vite.config.ts` (`tauri/src/tauri-api.ts`, `tauri/src/ipc-tauri.ts`, `tauri/src/TauriStreamLayer.tsx`, `tauri/src/TauriWebPrecapture.tsx`). Never import Electron or Tauri APIs directly in React components — always go through `window.api`.
3. **Main process (`src/main/`) vs Rust backend (`tauri/src-tauri/src/`)**: check the task or PR scope before editing.
   - Shipping bug fix / feature on `main`: edit `src/main/` (and update Tauri if parity is in scope).
   - Tauri migration task: edit `tauri/src-tauri/` and `tauri/crates/`; **keep Electron green** (`npm run test:e2e:ci`) and **never let Tauri write to `%APPDATA%\bridgecast`** (Tauri uses `%APPDATA%\bridgecast-tauri` until the owner approves cutover).
4. **Check `docs/migration/HANDOFF.md`** before starting migration work to see open PR stacks, known flakes (`new-event.mjs` 4K crash, `popout.mjs` 1 pre-existing failure), and remaining gaps.

## 2. Core architecture & invariants (both shells)

- **Three Electron layers + shared core:**
  - `src/shared/program.ts` (`ProgramState`, `Action`, `reduce`, `shown`, `frozen/black/kv`, `take`, `webHold`, canvas).
  - `src/main/state.ts` (`AppState` gates: web ready, K/B-off, `resumeWeb`, engine ready, key forwarding to live web page; returns same object when refused).
  - `src/main/library.ts` (`events.json`, per-deck UUID folder with `deck.json`, `NNN.png`, `original.<ext>`, `source.<ext>`, `source.pdf`; UUID validation on every `deckId`).
  - `src/main/slide-protocol.ts` (`slide://<deckId>/<file>`, whitelisted names only).
  - `src/main/import/` + `import-queue.ts` (serialized PPTX/PPT via `scripts/export-pptx.ps1`, PDF, video-folder, single video).
  - `src/renderer/src/main.tsx`: window roles `AppWindowRole` (`hdmi | omt | operator | prepare`), plus dockview pop-outs (`popout.html`, restricted by `popout-policy.ts`).
  - `src/renderer/src/dock/`: dockview console panels (`Program` locked, `Decks`, `Slide strip`, `Up next`, `Deck settings`, `Notes`, `Audio`); `panels.ts`, `saved-layouts.ts`, `use-layouts.tsx`, `components/ViewMenu.tsx`.
  - `src/renderer/src/model.ts` (`outputSource` precedence: Black, KV, web stream, native desktop stream, vector PDF, video, image) + `SlideLayers.tsx` / `layers.ts`. **Never black, never desktop**: any failure falls back to the same slide's PNG or holds the last good frame.
- **Network output (OMT + NDI):** one offscreen renderer and frame clock feed both senders (`src/main/omt/`, `ndi/`, `net/`, `net-output.ts`; Tauri: `tauri/src-tauri/src/net/`). Canvas size = picture size; fps is shared. OMT native libs are not committed; NDI is loaded at run time via koffi.
- **Canvas & audio:** per-machine Canvas with optional per-event override; sound = deck volume x master volume through `OutputAudio` (Web Audio gain node); exactly one window plays sound on this PC.
- **Web decks (`src/main/web/`, Tauri `tauri/src-tauri/src/web/`):** `WebHost` enforces ready gate, HOLD on failure, hold-before-navigate on Reload/Back/Forward/Edit URL, and delegates to `PageBackend` (`WebView2PageBackend` on Windows via `web-bridge.exe` parked outside all displays + `CapturePreviewAsync` snapshot + PCM pipe; `ElectronPageBackend` fallback or Linux/macOS; Linux opt-in `webChrome` via `native/web-bridge-linux` + `chrome-signin.ts` using `<userData>/web-profile/default`, never touching the personal Chrome profile). `WebEngineSupervisor` pings every 1000 ms, holds pages, restarts, reopens, and after 3 restarts switches open pages to Electron.
- **Native slideshow (`src/main/slideshow/`, Tauri `tauri/src-tauri/src/slideshow/`):** `SlideShowManager` drives `SlideShowEngine` from committed reducer state, dispatches `enginePosition` (engine wins), heartbeats (1000 ms ping, 3000 ms hung -> `nativeFallback` + background restart). `manager.ready()` must be false whenever down or fallen back. `DeckMeta.playback` is `native | vector | images` (PDF is never native). `editor.ts` preserves `original.*`; edits to a live deck stay pending until it leaves air.
- See `docs/code-map.md` for full module paths.

## 3. IPC parity checklist (`docs/ipc.md`)

Whenever you add, rename, or change an IPC channel:
1. Update `src/shared/ipc.ts` first (`Invoke` / `Send` / `Broadcast`, `InvokeMap` / `BroadcastMap`, `Api` interface).
2. Implement and validate arguments in `src/main/index.ts` (reuse `appHandle` / `frameSenderAllowed`; treat renderer input as untrusted; never broadcast to web deck pages).
3. Wire `src/preload/index.ts` (and `MessagePort` channels via `window.postMessage`, never `contextBridge`).
4. Mirror the command/event in `tauri/src-tauri/src/lib.rs` (and submodules) + `tauri/src/tauri-api.ts` / `tauri/src/ipc-tauri.ts`.
5. Update `docs/ipc.md` channel families and verify `npm run typecheck` + Rust `cargo test --features e2e --lib` inside `tauri/src-tauri`.

## 4. Updater parity & isolation (`docs/migration/TAURI-UPDATER.md`)

- **Electron feed:** GitHub non-prerelease `vX.Y.Z` carrying `latest.yml` (Windows) or `latest-linux.yml` (Linux). `newestReleaseFor` in `src/shared/update.ts` rejects prereleases and non-`vX.Y.Z` tags.
- **Tauri feed:** GitHub `--prerelease` tags `tauri-v*` carrying `latest-tauri.json` (signed via `tauri-plugin-updater` pubkey in `tauri/src-tauri/tauri.conf.json`; `endpoints: []` resolved dynamically).
- **Critical 30-release limit:** Shipped Electron 0.6.1 fetches `releases?per_page=30` only. Keep at most 20 `tauri-v*` prereleases alive (delete old ones and their tags) so Electron releases never fall off page 1.
- **Install & quit order:** Never install while a slide, KV, or web page is on air. On Tauri, `UpdateManager::finish_quit` runs the installer as the very last step of `RunEvent::Exit` after PowerPoint volume restore, helper shutdown, and lockfile release.

## 5. Rust / Tauri quiet verification commands

For GitHub Actions or an owner-approved run, not the owner's PC by default (`bridgecast-qa`, "Where tests run"). This also covers the `cargo test` and `test:e2e:ci` steps named above.

```powershell
# Rust unit tests (140+ tests)
cd tauri/src-tauri; cargo test --features e2e --lib

# Lint/format only touched files (crate has pre-existing warnings/diffs)
cargo clippy --features e2e --lib --tests
rustfmt --edition 2024 <file>

# Tauri E2E and pixel parity
npm run build:tauri:e2e
npm run test:e2e:tauri -- --no-build smoke native preview web-bridge network clicker settings tour update
npm run test:e2e:output-pixels

# Clean Rust e2e binary at end of work block
npm run clean:rust
```
