---
name: bridgecast-migration
description: Use when working on Electron vs Tauri shell architecture, IPC channels, updater behavior, or Tauri migration parity. Enforces target-shell selection, IPC parity, updater isolation, and handoff tracking.
---

# Bridgecast Migration & Dual-Shell Parity

Electron (`src/`) is the shipping product until Tauri (`tauri/`) passes every E2E suite, every automated acceptance criterion, and an owner field check at a real event.

## 1. Determine target shell before editing

1. **Pure shared logic (`src/shared/`)**: shared by Electron main/renderer and mirrored by Rust crates in `tauri/crates/` (`program-rs`, `settings-rs`, `canvas-rs`, `clicker-rs`, `displays-rs`, `hdmi-plan-rs`, `omt-rs`, `park-rs`, `placement-rs`, `playback-rs`, `popout-rs`, `sections-rs`, `update-rs`, `walk-rs`, `web-rs`, `web-host-rules-rs`, `audio-pipe-rs`; `js-support` holds the helper code every port shares). Keep semantics identical across TS and Rust.
2. **Renderer (`src/renderer/`)**: one React bundle shared by both shells. Tauri overrides only Electron-specific modules via `tauri/vite.config.ts` (`tauri/src/tauri-api.ts`, `tauri/src/ipc-tauri.ts`, `tauri/src/TauriStreamLayer.tsx` drawn by `painter.ts`, `tauri/src/TauriWebPrecapture.tsx`). Never import Electron or Tauri APIs directly in React components — always go through `window.api`.
3. **Main process (`src/main/`) vs Rust backend (`tauri/src-tauri/src/`)**: check the task or PR scope before editing.
   - Shipping bug fix / feature on `main`: edit `src/main/` (and update Tauri if parity is in scope).
   - Tauri migration task: edit `tauri/src-tauri/` and `tauri/crates/`; **keep Electron green** (`npm run test:e2e:ci`) and **never let Tauri write to `%APPDATA%\bridgecast`** (Tauri uses `%APPDATA%\bridgecast-tauri` until the owner approves cutover).
4. **Check `docs/migration/HANDOFF.md`** before starting migration work to see the PR stack, its "Known flaky or failing checks" list, and remaining gaps.

## 2. Core architecture & invariants (both shells)

- **Three Electron layers + shared core:**
  - `src/shared/`: pure, tested logic used by both processes. `program.ts` is the heart (`ProgramState`: `deckId/index`, `shown` = what is on the output, `frozen/black/kv`, `take`, `webHold`, canvas; `Action`, `reduce`); also `types.ts` (`DeckMeta`, `SlideMeta`, `Playback`), `canvas.ts`, `audio-levels.ts`, `web.ts`, `omt.ts`, `playback.ts`.
  - `src/shared/ipc.ts`: the single typed IPC contract, consumed by `src/preload/index.ts` and registered in `src/main/index.ts` (the composition root).
  - `src/main/state.ts` (`AppState` gates: web ready, K/B-off, `resumeWeb`, engine ready, key forwarding to live web page; returns same object when refused).
  - `src/main/library.ts` (`events.json`, per-deck UUID folder with `deck.json`, `NNN.png`, `original.<ext>`, `source.<ext>`, `source.pdf`; UUID validation on every `deckId`).
  - `src/main/slide-protocol.ts` (`slide://<deckId>/<file>`, whitelisted names only).
  - `src/main/import/` + `import-queue.ts` (serialized PPTX/PPT via `scripts/export-pptx.ps1`, PDF, video-folder, single video).
  - `src/renderer/`: one React bundle. `main.tsx` picks the window role from the hash/query: operator (`App.tsx`), output (`OutputView.tsx`, `hdmi` or offscreen `omt`), web-deck Prepare (`PrepareView.tsx`). `AppWindowRole` (`hdmi | omt | operator | prepare`) is how main validates IPC senders. Pop-out windows load `popout.html` (same React tree through `dock/`); main allows only that URL in `setWindowOpenHandler` (`popout-policy.ts`).
  - `src/renderer/src/dock/`: dockview console panels (`Program` locked, `Decks`, `Slide strip`, `Up next`, `Deck settings`, `Notes`, `Audio`); `panels.ts`, `saved-layouts.ts`, `use-layouts.tsx`, `components/ViewMenu.tsx` (View chip). Pure logic stays in `.ts` files with node tests; the old splitters are gone.
  - `src/renderer/src/model.ts` (`outputSource` precedence: Black, KV, web stream, native desktop stream, vector PDF, video, image) + `SlideLayers.tsx` / `layers.ts`: layers share one reveal/fade contract, and image, `PdfLayer` and `StreamLayer` all follow it. **Never black, never desktop**: any failure (page lost, engine down, capture down, unrenderable PDF page) falls back to the same slide's PNG or holds the last good frame.
- **Network output (OMT + NDI):** one offscreen renderer and frame clock feed both senders (`src/main/omt/`, `ndi/`, `net/`, `net-output.ts`; Tauri: `tauri/src-tauri/src/net/`). Canvas size = picture size; fps is shared. Electron loads the native libraries through koffi bindings (`fake-binding.ts` stands in for tests); Tauri loads them through `libloading` and takes the picture of one parked window with Windows Graphics Capture. OMT native libs are not committed; NDI is never bundled.
- **Canvas & audio:** per-machine Canvas with optional per-event override; slides are drawn into it and scaled to the window; sound = deck volume x master volume through `OutputAudio` (Web Audio gain node); exactly one window plays sound on this PC. A WebView2 web page also plays on this PC by itself, so no window adds a copy: the app tells the page its level and mutes it off air, under Black or a KV, and on Mute.
- **Web decks (`src/main/web/`, `renderer/.../stream*.ts`, `web-pages.ts`; Tauri `tauri/src-tauri/src/web/`):** each web deck is one page whose frames and sound reach every output and the monitor.
  - `WebHost` keeps the operator rules (ready gate before take; HOLD keeps the last good frame on failure; Reload/Back/Forward/Edit URL go to HOLD first, then navigate) and delegates the page to a `PageBackend`.
  - `ElectronPageBackend`: a hidden `BrowserWindow` with tab capture; used on Linux and macOS and whenever WebView2 is missing.
  - `WebView2PageBackend`: Windows only, `native/web-bridge` hosting WebView2 so Google sign-in works; Electron captures the window with `desktopCapturer`, sound comes through the helper's PCM pipe, snapshots from `CapturePreviewAsync`. The helper window is parked outside every display so Windows capture cannot paint the mouse pointer into the page.
  - **Picture path on Tauri (PowerPoint shows and web pages):** `slideshow/frames.rs` captures the helper's window once per deck (Windows Graphics Capture, no mouse pointer) into WebView2 shared memory (`shared_memory.rs`); each window draws it from there (`TauriStreamLayer.tsx`, `painter.ts`: WebGL, 2D canvas as fallback). No JPEG stream (since 0.1.7).
  - Selection: Windows with `web-bridge.exe` present and the WebView2 runtime, unless `PPT_WEB_BACKEND=electron`.
  - `WebEngineSupervisor` (Tauri: `web/supervisor.rs` over `web/bridge.rs`) pings the helper every 1000 ms (a rejected ping is a hang), holds the pages, restarts it, reopens them at their last address. After three restarts Electron reports once and `WebHost.switchBackend` moves the open pages to Electron; Tauri gives up and the pages stay closed (never black). Tauri has no Electron page backend (`PPT_WEB_BACKEND=electron` there means web decks never become ready) and no Linux Chrome mode yet.
  - Linux has no WebView2: the Electron page window (no Google sign-in), unless the operator turns on Settings > "Use Chrome for web pages" (`webChrome`, default off, read once at start, so a change applies after a restart). Then `native/web-bridge-linux` drives the PC's non-Snap Chrome (`chooseWebBackend` in `backend-choice.ts`, detection in `linux-browser.ts`), and "Sign in to Google" (`chrome-signin.ts`) opens Chrome on the Bridgecast profile `<userData>/web-profile/default` without CDP; the helper reuses that profile. The personal Chrome profile is never touched; any failure falls back to Electron.
- **Native slideshow (`src/main/slideshow/`, Tauri `tauri/src-tauri/src/slideshow/`):** `SlideShowManager` drives a `SlideShowEngine` from committed reducer state (`PowerPointEngine` spawning `native/ppt-bridge` on Windows, the Mac bridge on macOS, `LibreOfficeEngine` on Linux, `FakeEngine` with `PPT_ENGINE_FAKE=1`; Tauri has `powerpoint.rs` over the same `ppt-bridge.exe`, and under test the real engine only with `PPT_ENGINE_REAL=1`).
  - It dispatches `enginePosition` after every navigation (engine position wins over reducer state) and heartbeats (1000 ms ping, 3000 ms = hung -> `nativeFallback` and background restart). `manager.ready()` feeds `AppState`'s `engineReady` and must be false whenever the engine is down or has fallen back.
  - Electron captures the window with `desktopCapturer` (`capture.ts`) into `StreamLayer` (Tauri: the shared-memory path above); PowerPoint sound comes through a named pipe (`audio-pipe.ts`) into an AudioWorklet.
  - `DeckMeta.playback` is `native | vector | images` (missing = images; PDF is never native). `editor.ts` handles Edit in PowerPoint / Revert: `original.*` is never modified; edits to a live deck stay pending until it leaves air.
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
# Rust unit tests (about 190; CI job `unit` in tauri.yml)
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
