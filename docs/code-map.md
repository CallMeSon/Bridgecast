# Code map

Where to look for what. Paths are relative to the repository root. Most modules have a
sibling `*.test.ts`; tests are not listed one by one.

## Top level

| Path         | What it is                                                                                                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/`       | The application (main, preload, renderer, shared)                                                                                                                                         |
| `tauri/`     | The Rust/Tauri app: core `tauri/src-tauri/`, ported logic `tauri/crates/`, adapter `tauri/src/` (`tauri/README.md`)                                                                       |
| `native/`    | Native helpers: `ppt-bridge` (C#), `web-bridge` (C#), `key-bridge` (C#), `web-bridge-linux` (Node + Python), `lo-bridge` (Python), `mac-ppt-bridge` (Swift), `ppt-player` (Rust prototype), `clicker-spike` (experiment) |
| `e2e/`       | Playwright scripts that drive the built app, Electron or Tauri (`e2e/driver/`)                                                                                                            |
| `scripts/`   | Build, release and helper scripts (`release.mjs`, `check-features.mjs`, `build-*.sh`, `export-pptx.ps1`, …)                                                                               |
| `resources/` | Icons, brand files, OMT license/README folders (`resources/omt/win`, `linux`)                                                                                                             |
| `build/`     | electron-builder resources: icons, NSIS include, NDI installer script, macOS entitlements                                                                                                 |
| `fixtures/`  | Sample decks and PDFs used by tests                                                                                                                                                       |
| `site/`      | Release and landing web pages (not part of the app)                                                                                                                                       |
| `test/`      | Integration tests (`test/integration`)                                                                                                                                                    |
| `docs/`      | This documentation, the field checklist, brand files and the historical `docs/superpowers/` trail                                                                                         |
| `out/`       | electron-vite build output (generated, not committed)                                                                                                                                     |
| `dist/`      | electron-builder installers (generated, not committed)                                                                                                                                    |

## `src/shared/` — pure logic used by both processes

| Module             | Responsibility                                                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `program.ts`       | **The heart.** `ProgramState`, `Action`, `reduce`, `reconcile`, `locateShown`, `pendingTake`, `webKey`, `kvOnAir`, `zoomApplies` |
| `types.ts`         | `DeckMeta`, `SlideMeta`, `EventMeta`, `SectionMeta`, `EventSummary`, `Playback`                                                  |
| `ipc.ts`           | The single IPC contract: `Invoke`, `Send`, `Broadcast`, `InvokeMap`, `BroadcastMap`, `Api`, slide URL helpers                    |
| `settings.ts`      | `Settings` shape, defaults, sanitizers (`sanitizeSettings`, `sanitizeAudio`, `mergeAudio`, …)                                    |
| `canvas.ts`        | `Canvas`, validation, `resolveCanvas`, `DeckFit`, `contentRect`, `IMPORT_WIDTH`                                                  |
| `audio-levels.ts`  | `DeckAudio`, volume limits, `effectiveGain`, `AudioRouteMode`                                                                    |
| `sections.ts`      | Order items, `segmentsOf`, section sanitizing                                                                                    |
| `playback.ts`      | `Playback` helpers, `defaultPlayback`, `SlideshowStatus`, `engineStates`                                                         |
| `zoom.ts`          | Zoom state and math (`zoomBy`, `panBy`, `centreOn`, `clampZoom`)                                                                 |
| `media.ts`         | Media clock for video decks (`startClock`, `mediaPosition`, `mediaEnded`)                                                        |
| `media-seek.ts`    | Seeking helpers for the media player                                                                                             |
| `omt.ts`           | OMT/NDI settings and status types, sanitizers, `audioPlan`, `networkRunning`                                                     |
| `web.ts`           | Web deck types (`WebStatus`, `WebNavState`, `WebOutputs`, `WebChromeStatus`, `PrepareInput`), URL sanitizing                     |
| `update.ts`        | Update status types, version comparison, `canInstallNow`                                                                         |
| `clicker.ts`       | Clicker key ids, defaults, sanitizers                                                                                            |
| `displays.ts`      | `DisplayInfo`, HDMI validation helpers                                                                                           |
| `event-outputs.ts` | Per-event HDMI/OMT/NDI wishes and `outputChanges`                                                                                |
| `crop.ts`          | Crop rectangle math (native slide capture)                                                                                       |
| `fonts.ts`         | Font lists/helpers for the UI                                                                                                    |
| `image-file.ts`    | Accepted image extensions/MIME                                                                                                   |
| `video-file.ts`    | Accepted video extensions/MIME                                                                                                   |
| `audio-meter.ts`   | dBFS meter math                                                                                                                  |
| `limiter.ts`       | Limiter constants and math                                                                                                       |
| `pan-hold.ts`      | Pan/hold gesture logic for zoom                                                                                                  |

## `src/main/` — the Node side

### Root modules

| Module                 | Responsibility                                                                                                                                                               |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`             | **Composition root** (about 2700 lines): creates every object, registers every IPC handler, creates windows, wires HDMI/network/web/slideshow/clicker/updater, app lifecycle |
| `state.ts`             | `AppState`: wraps the reducer with gates (web ready, engine ready, K/B off, resume, KV/air event, per-event positions)                                                       |
| `library.ts`           | Disk storage and integrity: events, decks, slides, KV, sections, reorder, orphans, thumbnails                                                                                |
| `settings.ts`          | Reads/writes `settings.json` atomically                                                                                                                                      |
| `import-queue.ts`      | Serializes imports so one deck at a time is converted                                                                                                                        |
| `slide-protocol.ts`    | Parses and validates `slide://` URLs; thumbnail names                                                                                                                        |
| `app-protocol.ts`      | Serves the built renderer on the app scheme                                                                                                                                  |
| `renderer-load.ts`     | Loads the renderer URL (dev server or built files) in a window                                                                                                               |
| `display-output.ts`    | `HdmiOutput`: the fullscreen second-display window and its status                                                                                                            |
| `hdmi-plan.ts`         | Pure planning of the HDMI window rectangle (which display, exact cover, never operator display)                                                                              |
| `net-output.ts`        | `NetOutput`: offscreen window + worker for OMT/NDI                                                                                                                           |
| `desktop-guard.ts`     | Linux GNOME: disables Super/hot corners/… while HDMI shows and restores them                                                                                                 |
| `clicker.ts`           | `GlobalClicker`: keyboard/clicker handling and global shortcuts                                                                                                              |
| `key-hook.ts`          | `key-bridge.exe` supervisor (Windows background key hook)                                                                                                                    |
| `park.ts`              | Parks helper windows outside every display                                                                                                                                   |
| `permissions.ts`       | Which Electron permission requests are allowed                                                                                                                               |
| `platform.ts`          | Engine detection, macOS version, Wayland relaunch, beta build, update support                                                                                                |
| `popout-policy.ts`     | How pop-out windows are created and clamped to displays                                                                                                                      |
| `thumbnail.ts`         | Thumbnail writer                                                                                                                                                             |
| `uuid.ts`              | UUID validation                                                                                                                                                              |
| `legacy-storage.ts`    | One-time localStorage migration                                                                                                                                              |
| `migrate-user-data.ts` | Moves data from an old app-data folder                                                                                                                                       |

### `src/main/import/`

| Module               | Responsibility                                                            |
| -------------------- | ------------------------------------------------------------------------- |
| `index.ts`           | Import dispatcher: decides pptx / pdf / folder / video / image            |
| `pptx.ts`            | PowerPoint import through COM (`export-pptx.ps1`) on Windows, incl. notes |
| `pptx-clicks.ts`     | Reads click animations/hidden slides from the PPTX XML                    |
| `libreoffice.ts`     | Linux import through LibreOffice (`lo-bridge import`) and installed fonts |
| `mac-convert.ts`     | macOS: PowerPoint → PDF, else Keynote, else LibreOffice                   |
| `pdf-source.ts`      | Stores a PDF as a vector deck's source                                    |
| `folder.ts`          | Video-slide folders (`page-NN.png` + `page-NN.mp4`)                       |
| `video-file.ts`      | Single video file → one-slide media deck                                  |
| `grab-poster.ts`     | Poster frame for a video                                                  |
| `page-staging.ts`    | Batches rendered page PNGs from the renderer to disk                      |
| `rendered-fields.ts` | Validates a renderer-rendered deck payload                                |
| `types.ts`           | `ImportedDeck` and shared import types                                    |

### `src/main/slideshow/` — native PowerPoint/LibreOffice playback

| Module                  | Responsibility                                                                          |
| ----------------------- | --------------------------------------------------------------------------------------- |
| `manager.ts`            | `SlideShowManager`: opens/closes shows from Program state, heartbeats, fallback, resume |
| `engine.ts`             | The `SlideShowEngine` interface                                                         |
| `powerpoint-engine.ts`  | Windows: spawns `ppt-bridge.exe`, parses its JSON lines                                 |
| `libreoffice-engine.ts` | Linux: spawns `bridge.py`, drives LibreOffice Impress                                   |
| `fake-engine.ts`        | In-memory engine for tests (`PPT_ENGINE_FAKE=1`)                                        |
| `bridge-protocol.ts`    | JSON-lines parser shared by the helpers                                                 |
| `capture.ts`            | Window capture of the slide show (`desktopCapturer`)                                    |
| `placement.ts`          | Where the show window sits relative to the HDMI output                                  |
| `win-zorder.ts`         | Z-order helper for the show under/over the output window                                |
| `display-media.ts`      | macOS display-media request handling                                                    |
| `audio-pipe.ts`         | Named-pipe PCM reader for PowerPoint/web sound                                          |
| `pulse-sink.ts`         | Private PulseAudio sink for LibreOffice sound                                           |
| `editor.ts`             | Edit in PowerPoint/LibreOffice, working copy, pending apply, revert                     |
| `walk.ts`               | Walking the PowerPoint slide/show window hierarchy                                      |

### `src/main/omt/`, `src/main/ndi/`, `src/main/net/`

| Module                  | Responsibility                                                                |
| ----------------------- | ----------------------------------------------------------------------------- |
| `omt/output.ts`         | `NetController`: shared sender lifecycle for OMT and NDI, restart, status     |
| `omt/sender.ts`         | OMT sender around the native binding                                          |
| `omt/binding.ts`        | koffi bindings to `libomt`/`libvmx`                                           |
| `omt/worker.ts`         | Worker thread: receives frames/audio, sends through both protocols            |
| `omt/worker-path.ts`    | Resolves the built worker file                                                |
| `omt/frame-clock.ts`    | Frame pacing for the offscreen renderer                                       |
| `omt/audio-port.ts`     | MessagePort audio feed into the worker                                        |
| `omt/lib-dir.ts`        | Where the native libraries live (`resources/omt`, or `PPT_LIBOMT_DIR` in dev) |
| `ndi/binding.ts`        | koffi bindings to the NDI runtime                                             |
| `ndi/runtime.ts`        | Finds/loads the NDI runtime                                                   |
| `net/sender-binding.ts` | Common sender interface                                                       |
| `net/fake-binding.ts`   | Recording fake for tests                                                      |

### `src/main/web/` — web decks

| Module                     | Responsibility                                                                    |
| -------------------------- | --------------------------------------------------------------------------------- |
| `web-host.ts`              | **WebHost**: one page per deck, ready gate, HOLD, status, snapshots, Interact     |
| `host-rules.ts`            | Pure rules: hold-before-navigate, nav coalescing, capture warnings, sender checks |
| `policy.ts`                | Pure policy: prepare input validation, zoom rules                                 |
| `page-backend.ts`          | `PageBackend` interface (open, navigate, input, snapshot, …)                      |
| `electron-page-backend.ts` | Hidden Electron `BrowserWindow` backend (Linux/macOS/fallback)                    |
| `webview2-backend.ts`      | Windows: drives `web-bridge.exe` hosting WebView2                                 |
| `web-engine.ts`            | WebView2 helper process wrapper (JSON lines)                                      |
| `web-engine-supervisor.ts` | Ping/restart supervisor for the helper                                            |
| `prepare-window.ts`        | The Prepare window and its IPC                                                    |
| `backend-choice.ts`        | Pure choice: WebView2 vs Chrome vs Electron                                       |
| `linux-browser.ts`         | Detects the PC's Chrome, profile root, helper script                              |
| `chrome-signin.ts`         | Opens Chrome on the Bridgecast profile for Google sign-in                         |
| `webview2-runtime.ts`      | Detects the WebView2 runtime                                                      |
| `fake-web-engine.ts`       | Fake helper for e2e                                                               |
| `interact.ts`              | Interact switches and their owners                                                |
| `adblock.ts`               | Ghostery ad/tracker blocking                                                      |
| `web-log.ts`               | Writes `<userData>/web.log`                                                       |

### `src/main/updater/`

| Module               | Responsibility                                         |
| -------------------- | ------------------------------------------------------ |
| `manager.ts`         | `UpdateManager`: states, auto download, install gating |
| `electron-engine.ts` | `electron-updater` engine                              |
| `fake-engine.ts`     | Fake engine for e2e (`PPT_UPDATE_FAKE=1`)              |

## `src/renderer/` — the React side

Short file names in this section are in `src/renderer/src/`.

### Entry points

| Module                                                                 | Responsibility                                                                              |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `src/renderer/src/main.tsx`                                            | Picks the window role from the hash and renders `App`, `OutputView` or `PrepareView`        |
| `src/renderer/src/App.tsx`                                             | The operator console: Home, event tabs, console panels, dialogs, keyboard handling          |
| `src/renderer/src/OutputView.tsx`                                      | Program output renderer (HDMI and network roles)                                            |
| `src/renderer/src/PrepareView.tsx`                                     | Web deck Prepare window                                                                     |
| `src/renderer/src/model.ts`                                            | Pure view model: `outputSource`, `nextView`, `tally`, `canNext`, gain, key handling helpers |
| `src/renderer/src/home.ts`                                             | Home view model (recent/all/archive, filters, search)                                       |
| `src/renderer/src/layout.ts`                                           | Layout helpers                                                                              |
| `src/renderer/src/stage.ts`                                            | Canvas stage rectangle math                                                                 |
| `src/renderer/src/theme.ts` / `appearance.ts`                          | Theme and accent application                                                                |
| `src/renderer/src/web-pages.ts` / `stream.ts` / `stream-capture.ts`    | Web page and capture hooks                                                                  |
| `src/renderer/src/black-picture.ts`                                    | Keeps the slide's still on air until the slide show is painted (both apps)                  |
| `src/renderer/src/slideshow.ts` / `slideshow-sound.ts` / `lo-sound.ts` | Native playback and sound hooks                                                             |
| `src/renderer/src/audio.ts` / `output-audio.ts` / `pcm-ring.ts`        | Audio setup, gain/limiter chain, PCM ring                                                   |
| `src/renderer/src/mixer-model.ts`                                      | Audio mixer view model                                                                      |
| `src/renderer/src/media-sync.ts` / `media-probe.ts`                    | Media player synchronization and probing                                                    |
| `src/renderer/src/pdf-render.ts`                                       | pdf.js page rendering                                                                       |
| `src/renderer/src/new-event.ts`                                        | New event dialog model                                                                      |
| `src/renderer/src/open-tabs.ts`                                        | Event tab model                                                                             |
| `src/renderer/src/operator-windows.ts`                                 | Per-window focus ring and helper API                                                        |
| `src/renderer/src/tutorial.ts` / `app-tour.ts`                         | First-run tour                                                                              |
| `src/renderer/src/update-ui.ts`                                        | Update status copy/model                                                                    |
| `src/use-*.ts`                                                         | Small hooks (zoom, monitor sound, idle pointer, instant zoom, stable, web interact)         |

### `src/renderer/src/components/`

Grouped by area (every file has its `*.test.ts` where logic was extracted):

| Group           | Files                                                                                                                                                                                                                                                       |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Program         | `Program.tsx`, `Slide.tsx`, `SlideLayers.tsx`, `layers.ts`, `PdfLayer.tsx`, `StreamLayer.tsx`, `WebPrecapture.tsx`, `program-copy.ts`                                                                                                                       |
| Transport       | `TransportBar.tsx`, `transport.ts`, `AudioMixer.tsx`, `MixerFader.tsx`, `VolumeSlider.tsx`, `VolumeNumber.tsx`, `ZoneMeter.tsx`, `AudioMeter.tsx`, `MediaBar.tsx`                                                                                           |
| Decks           | `Library.tsx`, `DeckPanel.tsx`, `deck-row.ts`, `Strip.tsx`, `UpNext.tsx`, `SectionRow.tsx`, `DeckSettings.tsx`, `DeckSound.tsx`, `LiveDeckSound.tsx`, `live-deck-sound.ts`                                                                                  |
| Header / shell  | `Header.tsx`, `ViewMenu.tsx`, `NotesPanel.tsx`, `EventTabs.tsx`, `EventSelect.tsx`, `AirMark.tsx`, `air-name.ts`, `header-room.ts`, `use-media.ts`, `Home.tsx`, `Controls.tsx`, `OffAirButton.tsx`, `GettingStarted.tsx`, `UpdateBanner.tsx` |
| Output settings | `HdmiSection.tsx`, `OmtSection.tsx`, `NdiSection.tsx`, `NetworkSection.tsx`, `AudioSection.tsx`, `WebChromeSection.tsx`, `WebAccountsSection.tsx`, `WebLoginDialog.tsx`, `GoogleLogo.tsx`, `CanvasPicker.tsx`, `OutputMenu.tsx`, `SoundSection.tsx`, `AudioDevicePicker.tsx` |
| Dialogs         | `NewEventDialog.tsx`, `AddWebDialog.tsx`, `LayoutDialog.tsx`, `EventCanvasDialog.tsx`, `ReleaseNotes.tsx`                                                                                                                             |
| Settings        | `SettingsPage.tsx`, `settings-parts.ts`, `settings-search.ts`, `settings-keys.ts`, `AboutSection.tsx`, `CustomAccent.tsx`, `useAudioDevice.tsx` |
| Notices         | `HoldWarning.tsx`, `CaptureWarning.tsx`, `NativeNotices.tsx`, `OrphanDecksWarning.tsx`, `ActionError.tsx`                                                                                                                                                   |
| Misc            | `AppearanceSection.tsx`, `ImportFormat.tsx`, `PptPlayerChoice.tsx`, `DropOverlay.tsx`, `file-drop.ts`, `AppTour.tsx`, `ClickerSection.tsx`, `ClickerChip.tsx`, `ZoomControls.tsx`, `Segmented.tsx`, `Switch.tsx`, `StatusTag.tsx`, `BrandMark.tsx`, `pdf-page.ts`, `pdf-doc.ts`, `tab-overflow.ts` |

### `src/renderer/src/components/ui/`

The design system controls (Base UI + Tailwind 4). Only this folder is scanned by Tailwind.
A new control belongs here, not in `styles/app.css`. See [DESIGN.md](../DESIGN.md) and
`.claude/skills/bridgecast-ui/SKILL.md`. A migration to Untitled UI is planned (see the roadmap
in [PRODUCT.md](../PRODUCT.md)); its components are in `components/ui-v2/`.

### `src/renderer/src/dock/`

| Module                 | Responsibility                                     |
| ---------------------- | -------------------------------------------------- |
| `DockArea.tsx`         | dockview host of the console panels                |
| `panels.ts`            | Panel registry, presets, repair of a stored layout |
| `panel-components.tsx` | Maps a panel id to its React component             |
| `saved-layouts.ts`     | localStorage store of saved layouts                |
| `use-layouts.tsx`      | Layout state, save/rename/delete/reset             |
| `layout-saver.ts`      | Serializes/restores a layout                       |
| `popout-window.ts`     | Pop-out window management                          |
| `resize.ts`            | Drag-resize helpers                                |
| `places.ts`            | Where a drag may drop, and the area it would fill  |
| `drag-feedback.ts`     | Lit places, drag chip and the landing movement     |
| `HeaderActions.tsx`    | Pop out / close buttons of a panel group           |
| `ConsoleContext.tsx`   | Context shared by the panels                       |

### `src/renderer/src/styles/`

`main.css` (layer order, Tailwind names), `tokens.css` (Bridgecast tokens), `app.css` /
`output.css` / `dock.css` (legacy layout and dockview).

## Native helpers

| Helper             | Language     | Platform       | Role                                                              |
| ------------------ | ------------ | -------------- | ----------------------------------------------------------------- |
| `ppt-bridge`       | C# net48     | Windows        | Drives PowerPoint, show window sizing, mirror capture, sound pipe |
| `web-bridge`       | C# net48     | Windows        | Hosts one WebView2 page per web deck                              |
| `web-bridge-linux` | Node, Python | Linux (opt-in) | Drives the PC's Chrome (`bridge.mjs`, `xwin.py`)                  |
| `key-bridge`       | C# net48     | Windows        | Keyboard hook for the background clicker                          |
| `lo-bridge`        | Python 3     | Linux          | Drives LibreOffice Impress and PowerPoint import                  |
| `mac-ppt-bridge`   | Swift        | macOS 13+      | Drives PowerPoint for Mac, ScreenCaptureKit sound                 |
| `ppt-player`       | Rust         | Cross-platform | Built-in `.pptx` player library, probe, and windowless `ppt-player-host` helper |

Every folder above except `web-bridge-linux` has its own README with build steps and protocol.

## `e2e/`

Playwright scripts that launch the built app and check real behavior: `smoke.mjs`,
`network.mjs`, `web.mjs`, `web-bridge.mjs`, `web-bridge-real.mjs`,
`web-bridge-canvas-real.mjs`, `web-linux-real.mjs`, `native.mjs`, `native-real.mjs`,
`native-real-open.mjs`, `journey-show.mjs` (the whole show with real media types),
`settings.mjs`, `layout.mjs`, `layouts.mjs`, `dock.mjs`, `popout.mjs`,
`media-omt.mjs`, `soak.mjs`, `import-lag.mjs`, `clicker.mjs`, `mixer.mjs`, `tour.mjs`,
`update.mjs`, `new-event.mjs`, `app-scheme.mjs`, `preview.mjs`, `slide-latency.mjs`,
`keep-awake.mjs`, `zoom.mjs`, `file-paths.mjs`, `slide-folder.mjs`, `web-canvas.mjs`,
`web-sound.mjs`, `web-snapshot.mjs`, `web-helper.mjs`, `web-accounts.mjs`, the Rust-only `tauri-*.mjs` (including `tauri-player.mjs`) and `packaged.mjs`. Shared helpers:
`launch-args.mjs` (Linux/X11 launch args), `console-guard.mjs` with
`allowed-console-errors.json` (fail on console errors), `frames.mjs`, `select.mjs`.

## Where do I find…?

| Question                                    | Answer                                                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------------------------- |
| What does Next do from here?                | `src/shared/program.ts` (`reduce`), previewed in `src/renderer/src/model.ts`             |
| What is on the output right now?            | `ProgramState.shown` in `src/shared/program.ts`                                          |
| Where are keyboard shortcuts handled?       | `src/renderer/src/App.tsx` (operator window), `src/main/clicker.ts` (background clicker) |
| How is a deck stored on disk?               | `src/main/library.ts`; layout in [data-and-storage.md](data-and-storage.md)              |
| How does a PPTX become slides?              | `src/main/import/index.ts` and its siblings                                              |
| How does the HDMI window get placed?        | `src/main/display-output.ts`, `src/main/hdmi-plan.ts`                                    |
| How is OMT/NDI sent?                        | `src/main/net-output.ts` → `src/main/omt/output.ts` → `worker.ts`                        |
| How does a web deck get captured?           | `src/main/web/web-host.ts` + `src/renderer/src/stream.ts`                                |
| How does PowerPoint sound reach the output? | `src/main/slideshow/audio-pipe.ts` + `src/renderer/src/slideshow-sound.ts`               |
| How does the built-in PPT player work in Tauri? | `tauri/src-tauri/src/slideshow/powerpoint.rs`, `tauri/src-tauri/src/slideshow/player_frames.rs`, `tauri/src-tauri/src/slideshow/frames.rs`, `tauri/src-tauri/src/slideshow/sound.rs`, `tauri/src-tauri/src/import.rs`, `tauri/src-tauri/src/library.rs`, `tauri/src-tauri/src/slideshow/editor.rs`, `tauri/src-tauri/tauri.package.conf.json`, `.github/workflows/tauri-installer.yml` |
| How are settings validated?                 | `src/shared/settings.ts`, `src/main/settings.ts`                                         |
| How is the UI themed?                       | `src/renderer/src/appearance.ts`, `theme.ts`, `src/renderer/src/styles/`                 |
| How do I add an IPC channel?                | [ipc.md](ipc.md)                                                                         |
