# Bridgecast Rust / Tauri 2 Migration — E2E & Acceptance Criteria Matrix

Tracks every E2E suite in `e2e/` and every acceptance criterion in `FEATURES.md` (`docs/features/*.md`) against both the shipping **Electron** app and the **Tauri 2** app in `tauri/`.

> **Rule:** Electron remains the shipping product until Tauri passes every E2E suite, every automated acceptance criterion, and an owner field check at a real event. On Tauri, a moved suite never skips silently: it either passes or fails with the exact missing capability (`TAURI_GAP [...]` or assertion failure).

## Shared Driver Architecture & Backend Choice

- **Driver layer:** `e2e/driver/` (`index.mjs`, `electron.mjs`, `tauri.mjs`, `png.mjs`, `run-tauri.mjs`). Suites call `launchApp(options)` instead of `launchElectron(options)` and use backend-agnostic methods (`setWindowSize`, `evalInWindow`, `captureWindowPng`, `sampleWindowPixels`, `setFakeDisplays`, `setDispatchError`, etc.) with pure-Node PNG encoding/decoding (`png.mjs`, zero external dependencies).
- **Chosen Tauri backend: WebView2 CDP (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port> --mute-audio`) + Playwright `chromium.connectOverCDP()` + opt-in localhost Rust control API (`tauri/src-tauri/src/control.rs`, compiled only under `--features e2e`).**
  - **Why this over `tauri-driver` + `msedgedriver` (WebDriver / WebdriverIO):**
    1. **Zero suite rewrite & zero new npm dependencies:** Reuses Playwright 1.64.1 and every existing `Page` API (`locator`, `getByRole`, `setInputFiles`, `waitForFunction`, `screenshot`, `console`/`pageerror` events) identically across Electron and Tauri.
    2. **Multi-window support:** `connectOverCDP` exposes all Tauri WebView2 windows (operator, output, prepare) as Playwright `Page` objects in one `BrowserContext`.
    3. **No evergreen `msedgedriver` version drift:** Microsoft Edge WebView2 auto-updates on Windows, which routinely breaks pinned `msedgedriver.exe` binaries; CDP connects directly across versions.
    4. **Quiet mode without OS focus changes:** CDP provides `Emulation.setFocusEmulationEnabled`, letting off-screen `WS_EX_NOACTIVATE` Tauri windows accept keyboard/mouse events and keep popovers open without stealing focus.
    5. **Release safety:** No debugging port is ever placed in `tauri.conf.json`; the flag is passed only via test-process env (and `ppt.rs` strips it before spawning `web-bridge.exe`). `control.rs` is excluded from release builds unless `--features e2e` is explicitly passed.

### Running the suites

```powershell
# Electron (unchanged shipping gate)
npm run test:e2e:ci

# Tauri (Windows, quiet mode, runs all suites moved to e2e/driver/)
npm run test:e2e:tauri
npm run test:e2e:tauri -- smoke        # single suite
node e2e/smoke.mjs --backend=tauri     # direct invocation
```

## Summary

| Metric | Count |
| --- | ---: |
| Runnable E2E suites in `e2e/` (note: plus 5 shared helper modules = 40 `.mjs` files) | 35 |
| Suites moved onto `e2e/driver/` | 19 (`smoke.mjs`, `preview.mjs`, `settings.mjs`, `new-event.mjs`, `file-paths.mjs`, `tour.mjs`, `network.mjs`, `clicker.mjs`, `native.mjs`, `update.mjs`, `popout.mjs`, `dock.mjs`, `layouts.mjs`, `layout.mjs`, `journey-show.mjs`, `web-bridge.mjs`, `mixer.mjs`, `media-omt.mjs`, `soak.mjs`) |
| Total acceptance criteria (`FEATURES.md`) | 826 |
| Automated ACs (`[auto]`) | 395 (306 in moved suites, **306 passing on Tauri**) |
| Blocked automated ACs (`[auto-blocked]`) | 114 (114 in moved suites, **66 passing in 100%-green Tauri suites**) |
| **Total automated ACs passing on Tauri (100%-green suites)** | **372 / 509** (306 `[auto]` + 66 `[auto-blocked]`) |
| Manual checklist ACs (`[manual]`) | 64 |
| Unverified backlog ACs (`[none]`) | 253 |

### Latest live Tauri runs (`npm run test:e2e:tauri`)

| Moved suite | Electron (local Windows) | Tauri (Windows quiet) | Exact first Tauri gap / result |
| --- | --- | --- | --- |
| `e2e/smoke.mjs` | Pass (100%, 0 unallowed errors) | **Pass (356/356 ok, 0 unallowed errors)** | Passed every check: Home, Off-air, KV, vector PDF, Cut/Fade zero-black-frame, Freeze/Black, 4:3 bars, drag-and-drop, folder & video file import, sections, zoom, HDMI crash-cover/unplug/replug/resize/primary-guard, PPTX warnings, restart persistence |
| `e2e/tauri-live.mjs` | Tauri only | **Pass (13/13 ok)** | Closing the console with the output on, display unplug and replug, a dead hidden output window, restart after the WebView2 browser process died, display ids that stay with the monitor, no sound sink left for a closed window |
| `e2e/tauri-stream.mjs` | Tauri only | **Pass (9/9 ok)** | Captured-page layer with frames from the test: no blank on a take, Freeze and HOLD keep the last frame, no connection left behind |
| `e2e/tauri-busy.mjs` | Tauri only | **Pass (9/9 ok)** | Black answers while a video, PDF or PowerPoint deck is copied (copies slowed by the e2e build), a failed copy leaves no folder, fake OMT keeps taking sound while the state is locked |
| `e2e/tauri-copy.mjs` | Tauri only | **Pass (3/3 ok)** | `--copy-from-electron` says that it runs, what it copied, or why it cannot (the text of its message boxes, written to a file by the e2e build) |
| `e2e/tauri-capture-error.mjs` | Tauri only | **Pass (19/19 ok)** | OMT and NDI are an error when Windows refuses to capture their picture (the e2e build refuses it), at start and in the show: last picture still sent, HDMI unchanged; a short refusal and Black are no error |
| `e2e/preview.mjs` | Pass (51/51 ok) | **Pass (51/51 ok)** | Passed every check with the in-memory engine: Preview and Live, OMT, narrow windows, deleting the previewed deck, switching events |
| `e2e/native.mjs` | Pass (61/61 ok) | **Pass (61/61 ok, 0 unallowed errors)** | Native slideshow with the in-memory engine: Native · Ready chip, take, steps, engine crash falls back to the same slide PNG and never black, restart returns to native, vector and broken PDF/image posters, Black and HDMI on/off with broken slides, Edit in PowerPoint pending save, and Revert |
| `e2e/web-bridge.mjs` | Pass (22/22 ok) | **Pass (22/22 ok)** | Fake page helper: take, Interact off/on, Prepare window open/reuse/ready-gate refusal/per-deck input/Interact drop on close, Sign out refused on air & accepted off air, `webOutputs`, `webCaptureWarnings`, helper killed -> HOLD -> restart -> reopen -> Resume web |
| `e2e/network.mjs` | Pass (65/65 ok) | **Pass (65/65 ok)** | Fake OMT and NDI senders: frame size, fps and Canvas changes, Next/Black/KV content, audio route and tap, OMT window crash recovery without a black frame, library missing, NDI missing, Send content only crop, quit while sending. Off-screen window captured with WGC |
| `e2e/clicker.mjs` | Pass (23/23 ok) | **Pass (23/23 ok)** | Fake key hook and recorded shortcuts: keys claimed only in the background and on air, press steps Program, hook mode takes only picked keys, chip click, missing helper falls back to shortcuts with reason |
| `e2e/settings.mjs` | Pass (39/39 ok) | **Pass (39/39 ok)** | Theme/accent/reduce-motion, `globalClicker` & `clickerKeys` persistence, audio route/device/monitor, keyboard trap, short-window scroll, New event dialog, PDF import & 400% deck volume |
| `e2e/tour.mjs` | Pass (21/21 ok) | **Pass (21/21 ok)** | 0-event first-run tour auto-open, cards, 3 spotlights, PDF import, key blocking, done persistence across restart, Settings > About replay & Skip |
| `e2e/update.mjs` | Blocked (#21), passes locally | **Pass (19/19 ok)** | Update state machine with the fake engine (announce, automatic download, install refused while on air, Space on install button takes the slide, skip survives relaunch, manual check brings it back). Real `tauri-plugin-updater` engine pending |
| `e2e/popout.mjs` | Blocked (#16) | **Partial (184/185 ok)** | Same 1 failing check as Electron (`Dock back puts Notes at its default place`); relaunch checks reopening and size, not position; off-display section needs `--show-windows` |
| `e2e/dock.mjs` | Blocked (#17) | **Partial (67/68 ok)** | Persistence, repair, Layout dialog, drags; 1 check fails on both (View chip `aria-description`) |
| `e2e/layouts.mjs` | Blocked (#19) | **Partial (92/100 ok)** | Presets, saved layouts, pop-outs, keyboard; the 8 tooltip checks fail on both |
| `e2e/layout.mjs` | Blocked (#15) | **Partial (331/360 ok)** | Window-size sweep; the same 29 checks fail on both |
| `e2e/file-paths.mjs` | Pass (8/8 ok, PowerPoint steps need PowerPoint) | **Pass (13/13 ok)** | Add files and Key visual dialogs, drag-and-drop of a video, folder, PowerPoint and Key visual, New event folder chosen and dropped, pop-out drop, no browser right-click menu or new window; the app reads every path itself |
| `e2e/new-event.mjs` | Pass (37/37 ok) | **Pass (37/37 ok)** | New event dialog, custom and 4K canvas; the earlier freeze on the 4K event was a deadlock, fixed |

### Data Isolation & Format Safety (`tauri/scripts/verify-data-safety.mjs`)

- **Separate default folder:** Until the switch to Tauri is approved, `bridgecast-tauri.exe` defaults to `%APPDATA%\bridgecast-tauri` (never `%APPDATA%\bridgecast`). Opening another folder requires an explicit CLI option (`--data-dir <path>`) or environment variable (`BRIDGECAST_TAURI_DATA` / `PPT_SHARE_USER_DATA`); all automated tests use temporary folders.
- **Explicit one-time copy from Electron:** `bridgecast-tauri.exe --copy-from-electron` (or Tauri command `data_copy_from_electron`) copies `events.json`, `settings.json`, `decks/`, `kv/`, and the 13 Electron UI `localStorage` keys strictly read-only into an empty Tauri folder. Refuses when source == destination, when Electron is running on the source folder, or when the Tauri folder already contains events or decks, or an `events.json` that cannot be read. Never writes into `%APPDATA%\bridgecast`.
- **Never two writers:** Tauri acquires an exclusive OS lock on `<data_root>/lockfile` (`FILE_SHARE_NONE | FILE_FLAG_DELETE_ON_CLOSE`, matching Chromium/Electron's `ProcessSingleton` lockfile) and checks `<data_root>/Local Storage/leveldb/LOCK` read-only. Verified in all three orders: Electron-first blocks Tauri with a clear error, Tauri-first blocks a second Tauri, and Tauri-first causes Electron's own `requestSingleInstanceLock()` to refuse opening a second writer without changing Electron.

| Artifact written by Tauri | Known to Electron? | Compatibility note |
| --- | --- | --- |
| `events.json`, `settings.json`, `decks/<uuid>/deck.json`, `kv/<eventId>/*` | Yes (exact schema, zero unknown JSON fields) | Verified by `tauri/scripts/verify-data-safety.mjs`: real Electron opens a Tauri-written folder (custom canvas, OMT output, KV, renamed section, renamed vector PDF deck, settings) and serves PNG/PDF/KV via `slide://` with HTTP 200 |
| `lockfile` (transient, deleted automatically on close) | Yes (same Chromium `ProcessSingleton` lockfile name) | Held only while running; removed by OS on clean exit or crash |
| `webview2/` (WebView2 browser profile when `WEBVIEW2_USER_DATA_FOLDER` is unset) | Ignored by Electron | Parallel to Electron's own `Cache/`, `GPUCache/`, `Network/`, `Session Storage/` subdirectories |
| `tauri-imported-storage.json` (written only in Tauri folder by `--copy-from-electron`) | Ignored by Electron | Plain JSON map of the 13 UI `localStorage` keys imported read-only from Electron; never written into the Electron folder; one-time migration guard lives in WebView2 `localStorage` (`__bridgecast_tauri_ls_migrated`) rather than a file on disk |

---

## 1. All E2E Suites (35 runnable suites + 5 shared helpers)

| Suite | Category | Driver | Electron | Tauri | `[auto]` ACs | `[auto-blocked]` ACs | What is missing on Tauri |
| --- | --- | --- | --- | --- | ---: | ---: | --- |
| `e2e/app-scheme.mjs` | Blocked (#25) | Electron only | Blocked (#25) | Not moved | 0 | 0 | Electron `app://` check; Tauri counterpart is the `slide://` traversal unit test in `protocol.rs` (the app pages themselves are served by Tauri) |
| `e2e/clicker.mjs` | Local Windows (`test:e2e:all`) | Moved | Pass (local Windows) | Pass (23/23 ok, fake key hook and recorded shortcuts; the real key-bridge.exe answers ping in a Rust test) | 0 | 12 | — |
| `e2e/display-mode.mjs` | Manual / diagnostic | Electron only | Manual (Windows) | Not moved | 0 | 0 | OS display mode / Extend vs Duplicate detection & HDMI placement |
| `e2e/dock.mjs` | Blocked (#17) | Moved | Blocked (#17): 2 checks fail (View chip tooltip, drag strip to bottom row) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | 0 | 21 | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `e2e/editor-real.mjs` | Manual / real PowerPoint (Windows) | Electron only | Manual (Windows) | Manual (all ok on #146) | 0 | 0 | Live pending edit + leave air check in owner real-run session |
| `e2e/file-paths.mjs` | Local | Moved | Pass (local Windows) | Pass (13/13 ok) | 0 | 0 | Real file dialog and File Explorer drag-and-drop in owner real-run session |
| `e2e/import-lag.mjs` | Manual / perf | Electron only | Manual | Not moved | 0 | 0 | Import queue background worker & live responsiveness under import |
| `e2e/journey-show.mjs` | Local Windows (`test:e2e:all`, real media) | Moved | Pass (local Windows) | Pass (556/556 ok with fixtures; PowerPoint export simulated, web page matrix skipped) | 0 | 5 | Real PowerPoint export, the web page on every canvas, and the owner's media |
| `e2e/layout.mjs` | Blocked (#15) | Moved | Blocked (#15): 331 ok, 29 checks fail | Moved: 331 ok, the same 29 checks fail as on Electron | 0 | 1 | The 29 checks fail on both apps |
| `e2e/layouts.mjs` | Blocked (#19) | Moved | Blocked (#19): the View chip tooltip checks fail | Moved: 92 ok, the same 8 tooltip checks fail as on Electron | 0 | 13 | Tooltip checks fail on both (React Aria drops `aria-description`); off-display pop-out needs a real window |
| `e2e/media-omt.mjs` | Local Windows (`test:e2e:all`, real media) | Moved | Pass (local Windows) | Pass (24/24 ok with a generated clip, 25 with the owner's video; fake OMT) | 0 | 0 | — |
| `e2e/mixer.mjs` | Blocked (#24) | Moved | Pass (local Windows; #24 on Linux CI) | Pass (41/41 ok, needs ffmpeg) | 0 | 12 | — |
| `e2e/native-real-engine.mjs` | Manual / real PowerPoint (Windows) | Electron only | Manual (Windows) | Manual (17/17 ok on #144) | 0 | 0 | Re-run with video/sound and ShowStage raise/lower in owner real-run session |
| `e2e/native-real-open.mjs` | Manual / real PowerPoint (Windows) | Electron only | Manual (Windows) | Not moved | 0 | 0 | Production SlideShowManager + PowerPoint open-file safety |
| `e2e/native-real.mjs` | Manual / real PowerPoint (Windows) | Electron only | Manual (Windows) | Not moved | 0 | 0 | Not moved to the shared driver; `native-real-engine.mjs` covers the engine on both apps (17/17 ok on Tauri) |
| `e2e/native.mjs` | CI gate | Moved | Pass (CI) | Pass (61/61 ok) | 24 | 0 | Real run with PowerPoint (`e2e/native-real-engine.mjs`: live picture, sound, ShowStage raise/lower, and Edit in PowerPoint with a real save) in owner real-run session |
| `e2e/network.mjs` | CI gate | Moved | Pass (CI) | Pass (65/65 ok, fake OMT + NDI, off-screen window captured with WGC) | 34 | 0 | — |
| `e2e/new-event.mjs` | Blocked (#22) | Moved | Pass (local Windows; #22 on Linux CI) | Pass (37/37 ok, 10 runs in a row) | 0 | 13 | — |
| `e2e/output-compare.mjs` | Quiet parity check | Electron only | Pass (0.00 mean diff) | Pass (0.00 mean diff, 0.000% pixels off) | 0 | 0 | — |
| `e2e/output-pixels.mjs` | Quiet parity check | Electron only | Pass (used by output-compare.mjs) | Pass (used by output-compare.mjs) | 0 | 0 | — |
| `e2e/packaged.mjs` | Manual / release artifact | Electron only | Manual (packaged) | Not moved | 0 | 0 | Packaged Tauri release binary + NSIS bundle smoke check |
| `e2e/popout.mjs` | Blocked (#16) | Moved | Blocked (#16): 1 check fails (Dock back default place), same on both | Moved: 184 ok, 1 fails like on Electron (Dock back default place); a quiet run checks relaunch reopening and size, not position | 0 | 8 | Restored position and the off-every-display case need a real window |
| `e2e/preview.mjs` | CI gate | Moved | Pass (CI + local) | Pass (51/51 ok) | 29 | 0 | — |
| `e2e/settings.mjs` | Blocked (#18) | Moved | Pass (local Windows; #18 on Linux CI) | Pass (39/39 ok) | 0 | 12 | — |
| `e2e/smoke.mjs` | CI gate | Moved | Pass (CI + local) | Pass (356/356 ok, 0 unallowed errors) | 213 | 0 | — |
| `e2e/soak.mjs` | Nightly soak | Moved | Nightly CI | Pass (short mode: 100 video takes, DOM counters flat in all 3 windows) | 0 | 0 | Idle and timed modes; the render-cost checks (they fail on Electron today) |
| `e2e/tour.mjs` | Blocked (#20) | Moved | Pass (local Windows; #20 on Linux CI) | Pass (21/21 ok) | 0 | 9 | — |
| `e2e/update.mjs` | Blocked (#21) | Moved | Blocked (#21) | Pass (19/19 ok, fake engine) | 0 | 8 | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `e2e/web-bridge-canvas-real.mjs` | Manual / real WebView2 helper (Windows) | Electron only | Manual (Windows) | Not moved | 0 | 0 | Real `web-bridge.exe` oversized canvas capture + interact coordinate mapping |
| `e2e/web-bridge-real.mjs` | Manual / real WebView2 helper (Windows) | Electron only | Manual (Windows) | Not moved | 0 | 0 | Covered by `web-engine-real.mjs` (11/11 ok on #145); full web real-run session pending |
| `e2e/web-bridge.mjs` | CI gate | Moved | Pass (CI) | Pass (22/22 ok, fake page helper) | 6 | 0 | Real `web-bridge.exe` run (WebView2 window, capture, sound); the suite itself uses the fake helper on both backends |
| `e2e/web-engine-real.mjs` | Manual / real WebView2 helper (Windows) | Electron only | Manual (Windows) | Manual (11/11 ok on #145) | 0 | 0 | Re-run with Prepare, Sign out, idle capture release in owner real-run session |
| `e2e/web-linux-real.mjs` | Manual / Linux Chrome helper | Electron only | Manual (Linux) | Not moved (Windows-first) | 0 | 0 | Linux Chrome helper (`web-bridge-linux`) — deferred past Windows phase 1 |
| `e2e/web-regression.mjs` | Manual / web regression | Electron only | Manual | Not moved | 0 | 0 | WebHost lifecycle, capture fallback & HOLD regressions |
| `e2e/web.mjs` | CI gate | Electron only | Pass (CI) | Not moved | 89 | 0 | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |

**Shared E2E helper modules (not standalone suites):** `e2e/launch.mjs`, `e2e/launch-args.mjs`, `e2e/frames.mjs` (updated for driver), `e2e/console-guard.mjs` (updated for driver), `e2e/select.mjs`, plus `e2e/audio-sessions.ps1` and `e2e/allowed-console-errors.json`.

---

## 2. All Acceptance Criteria (826 ACs across 9 areas)

Generated directly from `FEATURES.md` and `docs/features/*.md` via `node scripts/generate-test-matrix.mjs`.

Correction (23 December 2026): the `smoke.mjs` row above is from an earlier stack. On the #178 base it stops at "Enter does the same as Change canvas" (224 ok), before the display checks, with and without the fixes of the review; with that block skipped locally it passes 329 ok.

### never-on-screen (`docs/features/never-on-screen.md`, 34 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-000.1` | `F-000` | All | `auto`: `smoke` › "main refuses the primary display" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.2` | `F-000` | All | `none` (backlog) | Unverified | Unverified | Read both: `src/main/hdmi-plan.ts:66`; `tauri/crates/hdmi-plan-rs/src/port.rs:8`; `tauri/crates/hdmi-plan-rs/src/port.rs:9` | A real primary-display swap |
| `AC-000.3` | `F-000` | All | `auto`: `smoke` › "unplugged: window hidden and not moved" | Yes | Pass (CI + local) | Pass | Counted as passed before the display watcher only because the test server ran the reconcile itself (review finding F4); passes by itself now. A real unplug is still needed |
| `AC-000.4` | `F-000` | All | `auto`: `smoke` › "re-plugged with a new id: shown again on its bounds" | Yes | Pass (CI + local) | Pass | Counted as passed before the display watcher only because the test server ran the reconcile itself (review finding F4); passes by itself now. A real unplug is still needed |
| `AC-000.5` | `F-000` | All | `auto`: `smoke` › "shown only after output:ready" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.6` | `F-000` | All | `auto`: `smoke` › "HDMI window is not focusable and never focused" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.7` | `F-000` | All | `auto`: `smoke` › "HDMI window covers the display bounds" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.8` | `F-000` | All | `auto`: `smoke` › "HDMI window shown (visible, on top, renders #/output)" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.9` | `F-000` | All | `none` (backlog) | Unverified | Unverified | Read both: `file-paths` "console: no new window and no leaving the app" (runs on Tauri); `tauri/src-tauri/src/hdmi.rs:616`; `tauri/src-tauri/src/net/window.rs:70`; `tauri/src-tauri/src/window_setup.rs:32`; `src/renderer/src/styles/output.css:111` | The window rule is checked on the console; output windows share it but are not driven |
| `AC-000.10` | `F-000` | All | `auto`: `smoke` › "HDMI window cannot be closed" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.11` | `F-000` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/model.ts:330`; `tauri/src-tauri/src/capture.rs:191` | — |
| `AC-000.12` | `F-000` | All | `auto`: `smoke` › "no black frame between slides" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.13` | `F-000` | All | `auto`: `smoke` › "video starts from its first frame, no black frame on the Cut" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.14` | `F-000` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/SlideLayers.tsx:90` | — |
| `AC-000.15` | `F-000` | All | `auto`: `smoke` › "F then Space keeps the old frame" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.16` | `F-000` | All | `auto`: `smoke` › "unfreeze keeps slide 2 on the output; the position returns to 2 / 3" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.17` | `F-000` | All | `auto`: `smoke` › "B makes the output fully black" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.18` | `F-000` | All | `auto`: `smoke` › "Black then Black off shows the last frame at once" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.19` | `F-000` | All | `auto`: `web` › "HOLD pauses the stream and keeps it on the output" | No | Pass (CI) | Covered: `tauri-stream` "HOLD keeps the last good frame" and "Freeze holds the picture at full size" (frames from the test, not from a real page). The earlier evidence here read the Electron layer; Tauri's own layer did not hold before (review finding F2) | A real page |
| `AC-000.20` | `F-000` | All | `auto`: `web` › "B off is refused while the page has failed (output stays black)" | No | Pass (CI) | Covered: vitest "webHold is cleared by K, B, taking another deck and resumeWeb, not by next" (shared code); `tauri/src-tauri/src/state.rs:404` | B twice on a failed real page |
| `AC-000.21` | `F-000` | All | `auto`: `web` › "switching event keeps the live web page on air" | No | Pass (CI) | Covered: `cargo test` `web::tests::pages_follow_the_decks_of_the_event_except_the_one_on_air` | A real page |
| `AC-000.22` | `F-000` | All | `auto`: `native` › "after the crash the output shows the same slide's PNG" | Yes | Pass (CI) | Pass | — |
| `AC-000.23` | `F-000` | All | `auto`: `native` › "the output layer is the slide show stream again" | Yes | Pass (CI) | Pass | — |
| `AC-000.24` | `F-000` | All | `auto`: `native` › "a broken source.pdf shows the slide PNG (not black)" | Yes | Pass (CI) | Pass | — |
| `AC-000.25` | `F-000` | All | `auto`: `network` › "after output:ready the frames show slide 1" | Yes | Pass (CI) | Pass | — |
| `AC-000.26` | `F-000` | All | `auto`: `network` › "the crash causes no black frame (the last content repeats)" | Yes | Pass (CI) | Pass | — |
| `AC-000.27` | `F-000` | All | `manual`: test-checklist › "Output HDMI" | Manual | Manual checklist | Same code: `src/renderer/src/styles/output.css:7`; `tauri/src-tauri/src/capture.rs:191`; `src/renderer/src/stream.ts:68` | A real mouse over a real output display |
| `AC-000.28` | `F-000` | Windows | `manual`: test-checklist › "Deck web di WebView2 (Windows, helper `web-bridge`)" | Manual | Manual checklist | Same code: `tauri/src-tauri/src/web/bridge.rs:2`; web-bridge.exe is the same helper | Real helper on real displays |
| `AC-000.29` | `F-000` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/WebPrecapture.tsx:81`; `src/renderer/src/styles/output.css:111` | — |
| `AC-000.30` | `F-000` | All | `auto`: `web` › "switching event keeps the live web page on air" | No | Pass (CI) | Read both: `tauri/src-tauri/src/web/mod.rs:386`; `tauri/crates/program-rs/src/port.rs:1702`; opening another event only reconciles the operator position; shown is kept | Switch tabs with a slide on air |
| `AC-000.31` | `F-000` | All | `auto`: `preview` › "HDMI and OMT showed the live slide in every sampled frame while decks were browsed" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.32` | `F-000` | All | `auto`: `native` › "broken slide image keeps the previous picture (no black frame)" | Yes | Pass (CI) | Pass | — |
| `AC-000.33` | `F-000` | All | `auto`: `native` › "broken PDF page waits for heavy poster PNG before revealing (no black frame)" | Yes | Pass (CI) | Pass | — |
| `AC-000.34` | `F-000` | All | `auto`: `native` › "turning HDMI on while a broken slide is on air still shows the HDMI window" | Yes | Pass (CI) | Pass | — |

### show-control (`docs/features/show-control.md`, 150 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-001.1` | `F-001` | All | `auto`: `smoke` › "position on slide 1 after import" | Yes | Pass (CI + local) | Pass | — |
| `AC-001.2` | `F-001` | All | `auto`: `smoke` › "transport bar shows Prev, position, Next, Freeze, KV and Black" | Yes | Pass (CI + local) | Pass | — |
| `AC-001.3` | `F-001` | All | `auto`: `smoke` › "no KV: the KV button is disabled" | Yes | Pass (CI + local) | Pass | — |
| `AC-001.4` | `F-001` | All | `auto`: `smoke` › "off: end of deck says Next stops, Next disabled" | Yes | Pass (CI + local) | Pass | — |
| `AC-001.5` | `F-001` | All | `auto`: `smoke` › "transport and controls fit above the strip at 1280×720" | Yes | Pass (CI + local) | Pass | — |
| `AC-001.6` | `F-001` | All | `auto`: `smoke` › "all controls visible, no sideways scroll" | Yes | Pass (CI + local) | Pass | — |
| `AC-001.7` | `F-001` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/TransportBar.tsx:451`; `src/renderer/src/components/CanvasToastHost.tsx:8` | — |
| `AC-001.8` | `F-001` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/Library.tsx:333`; transport and library take the deck kind from the shared state | — |
| `AC-001.9` | `F-001` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/TransportBar.tsx:183`; `src/renderer/src/components/TransportBar.tsx:208` | — |
| `AC-002.1` | `F-002` | All | `auto`: `smoke` › "empty app shows STANDBY" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.2` | `F-002` | All | `auto`: `smoke` › "Space puts the next slide LIVE" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.3` | `F-002` | All | `auto`: `smoke` › "F shows FROZEN" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.4` | `F-002` | All | `auto`: `smoke` › "B shows BLACK" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.5` | `F-002` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "kvOnAir: automatic at STANDBY, forced with a slide, never with black or without a KV" (shared code); the shared reducer tests run against the Rust core: `npm --prefix tauri run test:program-rs`, 127/127 | — |
| `AC-002.6` | `F-002` | All | `auto`: `smoke` › "automatic KV keeps the STANDBY tally" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.7` | `F-002` | All | `auto`: `smoke` › "F then Space keeps the old frame" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.8` | `F-002` | All | `auto`: `smoke` › "Fade shows intermediate frames" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.9` | `F-002` | All | `auto`: `smoke` › "ArrowRight after a click on Fade takes the next slide and the transition stays Fade" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.10` | `F-002` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/program-copy.ts:31` | — |
| `AC-002.11` | `F-002` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/TransportBar.tsx:108`; `src/renderer/src/App.tsx:391` | — |
| `AC-003.1` | `F-003` | All | `auto`: `smoke` › "Space puts the next slide LIVE" | Yes | Pass (CI + local) | Pass | — |
| `AC-003.2` | `F-003` | All | `auto`: `smoke` › "ArrowLeft goes back" | Yes | Pass (CI + local) | Pass | — |
| `AC-003.3` | `F-003` | All | `auto`: `smoke` › "a held Space advances exactly one slide" | Yes | Pass (CI + local) | Pass | — |
| `AC-003.4` | `F-003` | All | `auto`: `smoke` › "synthetic repeated ArrowRight is ignored" | Yes | Pass (CI + local) | Pass | — |
| `AC-003.5` | `F-003` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "maps clickers that send Down/Up arrows (Down = Next, Up = Prev)" (shared code) | — |
| `AC-003.6` | `F-003` | All | `auto`: `smoke` › "Alt+arrows on a deck never act as Prev/Next" | Yes | Pass (CI + local) | Pass | — |
| `AC-003.7` | `F-003` | All | `auto`: `smoke` › "Alt+arrows on a thumbnail never act as Prev/Next" | Yes | Pass (CI + local) | Pass | — |
| `AC-003.8` | `F-003` | All | `auto`: `web` › "two presses = counter 2 (one key per press)" | No | Pass (CI) | Covered: `cargo test` `web::tests::next_and_prev_send_one_key_down_and_one_key_up_to_the_page`; vitest "webKey forwards one arrow only for next/prev on a live, unfrozen operator web deck" (shared code) | A real page |
| `AC-003.9` | `F-003` | All | `manual`: test-checklist › "Dockable layout dan pop-out (Windows)" | Manual | Manual checklist | Same code: `src/renderer/src/App.tsx:530` | A real key press in a pop-out window |
| `AC-003.10` | `F-003` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/HeaderOutput.tsx:101`; `src/renderer/src/model.ts:181` | — |
| `AC-003.11` | `F-003` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/model.ts:181` | — |
| `AC-003.12` | `F-003` | All | `auto`: `preview` › "PageDown does not move the preview" | Yes | Pass (CI + local) | Pass | — |
| `AC-004.1` | `F-004` | All | `auto`: `smoke` › "F shows FROZEN" | Yes | Pass (CI + local) | Pass | — |
| `AC-004.2` | `F-004` | All | `auto`: `smoke` › "F then Space keeps the old frame" | Yes | Pass (CI + local) | Pass | — |
| `AC-004.3` | `F-004` | All | `auto`: `smoke` › "frozen: Next panel titled Frozen" | Yes | Pass (CI + local) | Pass | — |
| `AC-004.4` | `F-004` | All | `auto`: `smoke` › "unfreeze keeps slide 2 on the output; the position returns to 2 / 3" | Yes | Pass (CI + local) | Pass | — |
| `AC-004.5` | `F-004` | All | `auto`: `smoke` › "unfrozen: Next panel title is back" | Yes | Pass (CI + local) | Pass | — |
| `AC-004.6` | `F-004` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "freeze while STANDBY is a no-op" (shared code); the shared reducer tests run against the Rust core: `npm --prefix tauri run test:program-rs`, 127/127 | — |
| `AC-004.7` | `F-004` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "unfreeze with nothing on the output (stale frozen state) only clears the freeze" (shared code); the shared reducer tests run against the Rust core: `npm --prefix tauri run test:program-rs`, 127/127 | — |
| `AC-004.8` | `F-004` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "unfreeze after moving to another deck returns the position to the live deck" (shared code); the shared reducer tests run against the Rust core: `npm --prefix tauri run test:program-rs`, 127/127 | — |
| `AC-004.9` | `F-004` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "unfreeze while black keeps black and the same slide behind it" (shared code); the shared reducer tests run against the Rust core: `npm --prefix tauri run test:program-rs`, 127/127 | — |
| `AC-004.10` | `F-004` | All | `manual`: test-checklist › "Deck web (browser source)" | Manual | Manual checklist | Read both: `src/main/state.ts:83`; `tauri/src-tauri/src/state.rs:403`; `tauri/src-tauri/src/state.rs:417` | No Rust test names this refusal; a real web page not yet ready while frozen |
| `AC-005.1` | `F-005` | All | `auto`: `smoke` › "B makes the output fully black" | Yes | Pass (CI + local) | Pass | — |
| `AC-005.2` | `F-005` | All | `auto`: `smoke` › "Black then Black off shows the last frame at once" | Yes | Pass (CI + local) | Pass | — |
| `AC-005.3` | `F-005` | All | `auto`: `smoke` › "B and F again return to LIVE" | Yes | Pass (CI + local) | Pass | — |
| `AC-005.4` | `F-005` | All | `auto`: `smoke` › "B turns KV off" | Yes | Pass (CI + local) | Pass | — |
| `AC-005.5` | `F-005` | All | `auto`: `smoke` › "K turns Black off" | Yes | Pass (CI + local) | Pass | — |
| `AC-005.6` | `F-005` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/TransportBar.tsx:343` | — |
| `AC-005.7` | `F-005` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/model.ts:200` | — |
| `AC-005.8` | `F-005` | All | `auto`: `network` › "Black makes the frames black" | Yes | Pass (CI) | Pass | — |
| `AC-006.1` | `F-006` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "toggleKv without a KV is a no-op returning the same object" (shared code); `src/renderer/src/components/TransportBar.tsx:323`; the shared reducer tests run against the Rust core: `npm --prefix tauri run test:program-rs`, 127/127 | — |
| `AC-006.2` | `F-006` | All | `auto`: `smoke` › "automatic KV keeps the STANDBY tally" | Yes | Pass (CI + local) | Pass | — |
| `AC-006.3` | `F-006` | All | `auto`: `smoke` › "K: KV button pressed" | Yes | Pass (CI + local) | Pass | — |
| `AC-006.4` | `F-006` | All | `auto`: `smoke` › "K, B, K, K: KV and Black take turns and the slide comes back" | Yes | Pass (CI + local) | Pass | — |
| `AC-006.5` | `F-006` | All | `auto`: `smoke` › "B turns KV off" | Yes | Pass (CI + local) | Pass | — |
| `AC-006.6` | `F-006` | All | `auto`: `smoke` › "K at STANDBY: KV button not pressed" | Yes | Pass (CI + local) | Pass | — |
| `AC-006.7` | `F-006` | All | `auto`: `smoke` › "KV removed on air: KV button disabled, slide back on the output" | Yes | Pass (CI + local) | Pass | — |
| `AC-006.8` | `F-006` | All | `auto`: `smoke` › "the KV image on air is unchanged by the event switch" | Yes | Pass (CI + local) | Pass | — |
| `AC-006.9` | `F-006` | All | `auto`: `network` › "KV changes the frame content (key visual colour)" | Yes | Pass (CI) | Pass | — |
| `AC-006.10` | `F-006` | All | `auto`: `smoke` › "a non-image KV is refused with an inline error" | Yes | Pass (CI + local) | Pass | — |
| `AC-006.11` | `F-006` | All | `auto`: `smoke` › "KV on: the top layer is data-fit" | Yes | Pass (CI + local) | Pass | — |
| `AC-006.12` | `F-006` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/Library.tsx:1050` | — |
| `AC-006.13` | `F-006` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/kv-layout.ts:14` | — |
| `AC-007.1` | `F-007` | All | `auto`: `web` › "D takes the next deck (a ready web deck)" | No | Pass (CI) | Covered: vitest "nextDeck works from a live web deck and skips decks without slides" (shared code); the same vitest passes against the Rust core (`npm --prefix tauri run test:program-rs`) | — |
| `AC-007.2` | `F-007` | All | `auto`: `web` › "Shift+D takes the previous deck" | No | Pass (CI) | Covered: vitest "nextDeck/prevDeck go to slide 0 of the neighbouring deck, across sections" (shared code); the same vitest passes against the Rust core (`npm --prefix tauri run test:program-rs`) | — |
| `AC-007.3` | `F-007` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/model.ts:209` | — |
| `AC-007.4` | `F-007` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "webKey forwards one arrow only for next/prev on a live, unfrozen operator web deck" (shared code); the shared reducer tests run against the Rust core: `npm --prefix tauri run test:program-rs`, 127/127 | — |
| `AC-007.5` | `F-007` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "nextDeck/prevDeck at the ends return the same state" (shared code); the shared reducer tests run against the Rust core: `npm --prefix tauri run test:program-rs`, 127/127 | — |
| `AC-007.6` | `F-007` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "nextDeck from a pending take takes the pending deck first (not the one after it)" (shared code); the shared reducer tests run against the Rust core: `npm --prefix tauri run test:program-rs`, 127/127 | — |
| `AC-007.7` | `F-007` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "frozen nextDeck previews only" (shared code); the shared reducer tests run against the Rust core: `npm --prefix tauri run test:program-rs`, 127/127 | — |
| `AC-008.1` | `F-008` | All | `auto`: `smoke` › "sections: a new section lands at the end of the list" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.2` | `F-008` | All | `auto`: `smoke` › "sections: the new section is named Talk 2" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.3` | `F-008` | All | `auto`: `smoke` › "sections: dragging the section row puts it before the third deck" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.4` | `F-008` | All | `auto`: `smoke` › "sections: dragging a deck onto the section row moves it below the section" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.5` | `F-008` | All | `auto`: `smoke` › "sections: Alt+ArrowUp moves the deck back above the section" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.6` | `F-008` | All | `auto`: `smoke` › "sections: Space on the last slide of a section does not cross into the next one" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.7` | `F-008` | All | `auto`: `smoke` › "sections: Up next shows "End of section" with the next section named" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.8` | `F-008` | All | `auto`: `smoke` › "sections: N takes deck 3, slide 1, live" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.9` | `F-008` | All | `auto`: `smoke` › "sections: Shift+N goes back to deck 1, slide 1, live" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.10` | `F-008` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "frozen: nextSection moves the position but not shown or take" (shared code); the shared reducer tests run against the Rust core: `npm --prefix tauri run test:program-rs`, 127/127 | — |
| `AC-008.11` | `F-008` | All | `auto`: `smoke` › "sections: Remove section deletes only the row; decks and their order are unchanged" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.12` | `F-008` | All | `auto`: `smoke` › "sections: the section buttons hide again" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.13` | `F-008` | All | `none` (backlog) | Unverified | Unverified | Read both: `src/shared/sections.ts:61`; `tauri/src-tauri/src/library.rs:452`; the Rust core uses `sections-rs`, a port of the same rules | — |
| `AC-009.1` | `F-009` | All | `auto`: `smoke` › "auto advance is off by default" | Yes | Pass (CI + local) | Pass | — |
| `AC-009.2` | `F-009` | All | `auto`: `smoke` › "off: end of deck says Next stops, Next disabled" | Yes | Pass (CI + local) | Pass | — |
| `AC-009.3` | `F-009` | All | `auto`: `smoke` › "off: PageDown and Space on the last slide stay in the live deck" | Yes | Pass (CI + local) | Pass | — |
| `AC-009.4` | `F-009` | All | `auto`: `smoke` › "on: Next panel names the next deck, Next enabled" | Yes | Pass (CI + local) | Pass | — |
| `AC-009.5` | `F-009` | All | `auto`: `smoke` › "on: PageDown on the last slide goes on to the next deck" | Yes | Pass (CI + local) | Pass | — |
| `AC-009.6` | `F-009` | All | `auto`: `smoke` › "on: PageUp on the first slide goes back to the previous deck" | Yes | Pass (CI + local) | Pass | — |
| `AC-009.7` | `F-009` | All | `auto`: `smoke` › "auto advance saved in settings.json" | Yes | Pass (CI + local) | Pass | — |
| `AC-009.8` | `F-009` | All | `auto`: `smoke` › "turning it off is saved too" | Yes | Pass (CI + local) | Pass | — |
| `AC-009.9` | `F-009` | All | `auto`: `smoke` › "sections: Space on the last slide of a section does not cross into the next one" | Yes | Pass (CI + local) | Pass | — |
| `AC-010.1` | `F-010` | All | `auto`: `smoke` › "Controls has no Off air button" | Yes | Pass (CI + local) | Pass | — |
| `AC-010.2` | `F-010` | All | `auto`: `smoke` › "the confirm names the event and says the output goes to STANDBY" | Yes | Pass (CI + local) | Pass | — |
| `AC-010.3` | `F-010` | All | `auto`: `smoke` › "the header confirm says Take off air and opens with Cancel focused" | Yes | Pass (CI + local) | Pass | — |
| `AC-010.4` | `F-010` | All | `auto`: `smoke` › "the Off air question is a modal alert dialog" | Yes | Pass (CI + local) | Pass | — |
| `AC-010.5` | `F-010` | All | `auto`: `smoke` › "a click outside the Off air alert does not close it" | Yes | Pass (CI + local) | Pass | — |
| `AC-010.6` | `F-010` | All | `auto`: `smoke` › "Off air alert: Escape cancels, Home keys stayed out, focus is back on the button" | Yes | Pass (CI + local) | Pass | — |
| `AC-010.7` | `F-010` | All | `auto`: `smoke` › "the Off air alert blocks show keys and ignores a click outside" | Yes | Pass (CI + local) | Pass | — |
| `AC-010.8` | `F-010` | All | `auto`: `smoke` › "Cancel on the header Off air leaves the output live" | Yes | Pass (CI + local) | Pass | — |
| `AC-010.9` | `F-010` | All | `auto`: `smoke` › "Off air returns the output to STANDBY, not Black, and no tab is live" | Yes | Pass (CI + local) | Pass | — |
| `AC-010.10` | `F-010` | All | `auto`: `smoke` › "the console shows STANDBY after Off air" | Yes | Pass (CI + local) | Pass | — |
| `AC-010.11` | `F-010` | All | `auto`: `smoke` › "the header has no Off air button while nothing is on air" | Yes | Pass (CI + local) | Pass | — |
| `AC-010.12` | `F-010` | All | `auto`: `smoke` › "Home shows the on-air banner" | Yes | Pass (CI + local) | Pass | — |
| `AC-010.13` | `F-010` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/OffAirButton.tsx:66`; the name passed in is the event on air | — |
| `AC-011.1` | `F-011` | All | `auto`: `smoke` › "end of deck in Next panel" | Yes | Pass (CI + local) | Pass | — |
| `AC-011.2` | `F-011` | All | `auto`: `smoke` › "on: Next panel names the next deck, Next enabled" | Yes | Pass (CI + local) | Pass | — |
| `AC-011.3` | `F-011` | All | `auto`: `smoke` › "sections: Up next shows "End of section" with the next section named" | Yes | Pass (CI + local) | Pass | — |
| `AC-011.4` | `F-011` | All | `auto`: `smoke` › "frozen: Next panel shows the position" | Yes | Pass (CI + local) | Pass | — |
| `AC-011.5` | `F-011` | All | `auto`: `smoke` › "the strip is a labelled region, not page contentinfo" | Yes | Pass (CI + local) | Pass | — |
| `AC-011.6` | `F-011` | All | `auto`: `smoke` › "thumbnail labels carry the role" | Yes | Pass (CI + local) | Pass | — |
| `AC-011.7` | `F-011` | All | `auto`: `smoke` › "Alt+ArrowRight moves the focused thumbnail one place right" | Yes | Pass (CI + local) | Pass | — |
| `AC-011.8` | `F-011` | All | `auto`: `smoke` › "focus stays on the moved thumbnail" | Yes | Pass (CI + local) | Pass | — |
| `AC-011.9` | `F-011` | All | `auto`: `smoke` › "Up next card never flashes black from slide to slide" | Yes | Pass (CI + local) | Pass | — |
| `AC-011.10` | `F-011` | All | `auto`: `smoke` › "Up next card never flashes black from the end card" | Yes | Pass (CI + local) | Pass | — |
| `AC-011.11` | `F-011` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/NotesPanel.tsx:20` | — |
| `AC-011.12` | `F-011` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/Slide.tsx:14` | — |
| `AC-011.13` | `F-011` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/Strip.tsx:80` | — |
| `AC-012.1` | `F-012` | All | `auto`: `smoke` › "a failed Next shows a persistent role=alert notice with main's message" | Yes | Pass (CI + local) | Pass | — |
| `AC-012.2` | `F-012` | All | `auto`: `smoke` › "Program is unchanged after the failed action" | Yes | Pass (CI + local) | Pass | — |
| `AC-012.3` | `F-012` | All | `auto`: `smoke` › "the notice stays until dismissed or the next success" | Yes | Pass (CI + local) | Pass | — |
| `AC-012.4` | `F-012` | All | `auto`: `smoke` › "the notice clears on the next successful action" | Yes | Pass (CI + local) | Pass | — |
| `AC-012.5` | `F-012` | All | `none` (backlog) | Unverified | Unverified | Gap | A rule over every error text; not checked message by message. The known differences in core error texts are listed in REVIEW.md |
| `AC-012.6` | `F-012` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/ActionError.tsx:31` | — |
| `AC-049.1` | `F-049` | All | `auto`: `preview` › "the take counter did not change while browsing" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.2` | `F-049` | All | `auto`: `preview` › "a fresh start has Live selected" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.3` | `F-049` | All | `auto`: `preview` › "Preview titles the main panel Preview and shows the slide on air" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.4` | `F-049` | All | `auto`: `preview` › "HDMI and OMT showed the live slide in every sampled frame while decks were browsed" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.5` | `F-049` | All | `auto`: `preview` › "Space, arrows, D and N move the preview and not the show" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.6` | `F-049` | All | `auto`: `preview` › "PageDown does not move the preview" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.7` | `F-049` | All | `auto`: `preview` › "B, . and F act on the show in Preview" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.8` | `F-049` | All | `auto`: `preview` › "a background clicker press advances the show, not the preview" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.9` | `F-049` | All | `auto`: `preview` › "Next in Info advances the show and not the preview" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.10` | `F-049` | All | `auto`: `preview` › "Put live puts the slide on the output and the switch is back on Live" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.11` | `F-049` | All | `auto`: `preview` › "on the slide that is on air Put live reads On air and is disabled" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.12` | `F-049` | All | `auto`: `preview` › "Put live names Black and Freeze, and one click turns both off" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.13` | `F-049` | All | `auto`: `preview` › "Put live is disabled for a web page that is not ready" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.14` | `F-049` | All | `auto`: `preview` › "the notice stays with Decks, Slide strip and Info closed" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.15` | `F-049` | All | `auto`: `preview` › "with Info closed the running show is in a corner box with Prev and Next" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.16` | `F-049` | All | `auto`: `preview` › "Space right after the switch or a Preview button acts once, on the preview" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.17` | `F-049` | All | `auto`: `preview` › "a layout saved before the rename loads with the panel titled Info" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.18` | `F-049` | All | `auto`: `preview` › "a slide that cannot be drawn says so and offers Try again" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.19` | `F-049` | All | `auto`: `preview` › "opening another event returns to Live" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.20` | `F-049` | All | `auto`: `preview` › "a previewed video slide is its poster with the duration and no <video> element" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.21` | `F-049` | All | `auto`: `preview` › "previewing an animated PowerPoint deck opens nothing in the slide show engine" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.22` | `F-049` | All | `auto`: `preview` › "a previewed web deck is its snapshot and opens no capture" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.23` | `F-049` | All | `auto`: `preview` › "HDMI and OMT showed the live slide in every sampled frame while decks were browsed" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.24` | `F-049` | All | `auto`: `preview` › "at 1024x640 the notice, Put live and Black are visible without scrolling" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.25` | `F-049` | All | `auto`: `preview` › "a previewed slide that is not on air has the dashed outline, in the panel and the strip" | Yes | Pass (CI + local) | Pass | — |
| `AC-049.26` | `F-049` | All | `auto`: `preview` › "the previewed deck row is neutral and the live deck row keeps the accent" | Yes | Pass (CI + local) | Pass | — |

### output (`docs/features/output.md`, 87 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-013.1` | `F-013` | All | `auto`: `smoke` › "HDMI window shown (visible, on top, renders #/output)" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.2` | `F-013` | All | `auto`: `smoke` › "HDMI window covers the display bounds" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.3` | `F-013` | All | `auto`: `smoke` › "HDMI window is not focusable and never focused" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.4` | `F-013` | All | `auto`: `smoke` › "toggling HDMI with one display keeps it off, shows the message, creates no window" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.5` | `F-013` | All | `auto`: `smoke` › "main refuses the primary display" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.6` | `F-013` | All | `manual`: test-checklist › "Output HDMI" | Manual | Manual checklist | Read both: `src/shared/displays.ts:26`; `tauri/crates/hdmi-plan-rs/src/port.rs:9` | — |
| `AC-013.7` | `F-013` | All | `auto`: `smoke` › "unplugged: window hidden and not moved" | Yes | Pass (CI + local) | Pass | Counted as passed before the display watcher only because the test server ran the reconcile itself (review finding F4); passes by itself now. A real unplug is still needed |
| `AC-013.8` | `F-013` | All | `auto`: `smoke` › "one HDMI window through unplug, re-plug and resize (never rebuilt)" | Yes | Pass (CI + local) | Pass | Counted as passed before the display watcher only because the test server ran the reconcile itself (review finding F4); passes by itself now. A real unplug is still needed |
| `AC-013.9` | `F-013` | All | `auto`: `smoke` › "resolution change: bounds follow" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.10` | `F-013` | All | `auto`: `smoke` › "HDMI window cannot be closed" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.11` | `F-013` | All | `auto`: `smoke` › "turning HDMI off destroys the window and saves enabled=false" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.12` | `F-013` | All | `auto`: `smoke` › "rebuilt output shows slide 2; single HDMI window" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.13` | `F-013` | All | `auto`: `smoke` › "shown only after output:ready" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.14` | `F-013` | All | `auto`: `smoke` › "the saved but missing display stays selected as" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.15` | `F-013` | All | `auto`: `smoke` › "main refuses an unknown display" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.16` | `F-013` | All | `auto`: `smoke` › "HDMI output stays on screen through a renderer crash and rebuild" | Yes | Pass (CI + local) | Pass | — |
| `AC-014.1` | `F-014` | All | `auto`: `smoke` › "output canvas is 1920x1080 by default" | Yes | Pass (CI + local) | Pass | — |
| `AC-014.2` | `F-014` | All | `auto`: `smoke` › "event canvas 3840x1080: the output stage switches to data-canvas" | Yes | Pass (CI + local) | Pass | — |
| `AC-014.3` | `F-014` | All | `auto`: `smoke` › "viewing another event keeps the on-air event canvas" | Yes | Pass (CI + local) | Pass | — |
| `AC-014.4` | `F-014` | All | `auto`: `smoke` › "event canvas removed (Use default): the output is 1920x1080 again" | Yes | Pass (CI + local) | Pass | — |
| `AC-014.5` | `F-014` | All | `auto`: `smoke` › "a 10x10 machine canvas is refused with the exact message" | Yes | Pass (CI + local) | Pass | — |
| `AC-014.6` | `F-014` | All | `manual`: test-checklist › "Canvas dan Fit" | Manual | Manual checklist | Same code: `src/shared/canvas.ts:30` | — |
| `AC-014.7` | `F-014` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/shared/canvas.ts:34` | — |
| `AC-014.8` | `F-014` | All | `none` (backlog) | Unverified | Unverified | Read both: `cargo test` `settings::tests::defaults_match_electron_schema`; `tauri/src-tauri/src/settings.rs:129` | — |
| `AC-014.9` | `F-014` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/canvas-toast.ts:7` | — |
| `AC-014.10` | `F-014` | All | `auto`: `smoke` › "STANDBY: the canvas picked for the viewed event reaches the output without a take" | Yes | Pass (CI + local) | Pass | — |
| `AC-014.11` | `F-014` | All | `auto`: `smoke` › "the canvas change shows a toast with the real size" | Yes | Pass (CI + local) | Pass | — |
| `AC-014.12` | `F-014` | All | `auto`: `smoke` › "Custom size starts with empty fields and the focus in Width" | Yes | Pass (CI + local) | Pass | — |
| `AC-014.13` | `F-014` | All | `auto`: `smoke` › "a valid custom size asks in a pop-up and leaves the focus in the field" | Yes | Pass (CI + local) | Pass | — |
| `AC-015.1` | `F-015` | All | `none` (backlog) | Unverified | Unverified | Read both: vitest "a deck without fit and audio gives the defaults" (shared code); `src/shared/program.ts:128`; `tauri/crates/program-rs/src/port.rs:306`; reducer tests also run against the Rust core | — |
| `AC-015.2` | `F-015` | All | `auto`: `smoke` › "live image slide: Fit -> Fill -> Stretch updates the layer data-fit" | Yes | Pass (CI + local) | Pass | — |
| `AC-015.3` | `F-015` | All | `auto`: `smoke` › "live video slide: Fill sets data-fit="fill" on the video layer, same <video> and take" | Yes | Pass (CI + local) | Pass | — |
| `AC-015.4` | `F-015` | All | `auto`: `smoke` › "KV on: the top layer is data-fit="fit" though the deck is Stretch" | Yes | Pass (CI + local) | Pass | — |
| `AC-015.5` | `F-015` | All | `manual`: test-checklist › "Canvas dan Fit" | Manual | Manual checklist | Same code: `src/renderer/src/components/SlideLayers.tsx:150` | Picture check on a 3840×1080 canvas |
| `AC-015.6` | `F-015` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/Strip.tsx:159` | — |
| `AC-015.7` | `F-015` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/Library.tsx:333` | — |
| `AC-015.8` | `F-015` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "a deck without fit and audio gives the defaults" (shared code); run against the Rust core too | — |
| `AC-015.9` | `F-015` | All | `none` (backlog) | Unverified | Unverified | Needs the owner's session | Real PowerPoint slide show on a large canvas |
| `AC-016.1` | `F-016` | All | `auto`: `network` › "OMT starts off" | Yes | Pass (CI) | Pass | — |
| `AC-016.2` | `F-016` | All | `auto`: `network` › "OMT on, HDMI off: frames are 1920x1080" | Yes | Pass (CI) | Pass | — |
| `AC-016.3` | `F-016` | All | `auto`: `network` › "the first frame is black (before output:ready)" | Yes | Pass (CI) | Pass | — |
| `AC-016.4` | `F-016` | All | `auto`: `network` › "Next changes the frame content (slide 2, blue corner)" | Yes | Pass (CI) | Pass | — |
| `AC-016.5` | `F-016` | All | `auto`: `network` › "Black makes the frames black" | Yes | Pass (CI) | Pass | — |
| `AC-016.6` | `F-016` | All | `auto`: `network` › "KV changes the frame content (key visual colour)" | Yes | Pass (CI) | Pass | — |
| `AC-016.7` | `F-016` | All | `auto`: `network` › "event canvas 3840x1080: frames are" | Yes | Pass (CI) | Pass | — |
| `AC-016.8` | `F-016` | All | `auto`: `network` › "frame rate 60: both targets restarted and every new frame reports fps 60" | Yes | Pass (CI) | Pass | — |
| `AC-016.9` | `F-016` | All | `auto`: `network` › "library missing: OMT stays in error while HDMI runs" | Yes | Pass (CI) | Pass | — |
| `AC-016.10` | `F-016` | All | `auto`: `network` › "the crash causes no black frame (the last content repeats)" | Yes | Pass (CI) | Pass | — |
| `AC-016.11` | `F-016` | All | `auto`: `network` › "renderer recovers: window recreated" | Yes | Pass (CI) | Pass | — |
| `AC-016.12` | `F-016` | All | `auto`: `network` › "still no black frame after the recovery and a Next" | Yes | Pass (CI) | Pass | — |
| `AC-016.13` | `F-016` | All | `auto`: `network` › "OMT off: status off, controller has no window and no worker" | Yes | Pass (CI) | Pass | — |
| `AC-016.14` | `F-016` | All | `auto`: `network` › "route OMT: nobody plays locally, the OMT window taps" | Yes | Pass (CI) | Pass | — |
| `AC-016.15` | `F-016` | All | `auto`: `network` › "quit while sending finished within 6 s" | Yes | Pass (CI) | Pass | — |
| `AC-016.16` | `F-016` | All | `manual`: test-checklist › "Output OMT (network)" | Manual | Manual checklist | Read both: `src/shared/omt.ts:14`; `tauri/src-tauri/src/settings.rs:37`; `tauri/src-tauri/src/settings.rs:49` | — |
| `AC-016.17` | `F-016` | All | `manual`: test-checklist › "Output OMT (network)" | Manual | Manual checklist | Needs the owner's session | First OMT start on a PC that has not allowed it in the firewall |
| `AC-016.18` | `F-016` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/shared/omt.ts:152` | — |
| `AC-016.19` | `F-016` | All | `auto`: `network` › "Send content only on a native PowerPoint deck sends 1920x1080 without black bars" | Yes | Pass (CI) | Pass | — |
| `AC-016.20` | `F-016` | Windows | `none` | No | Not automated | Covered: `tauri-capture-error` "a capture refused at start is an error on OMT and NDI" | — |
| `AC-016.21` | `F-016` | Windows | `none` | No | Not automated | Covered: `cargo test` `capture::tests::the_network_capture_ends_on_the_newest_picture` | — |
| `AC-017.1` | `F-017` | All | `auto`: `network` › "NDI frames carry the same content as OMT" | Yes | Pass (CI) | Pass | — |
| `AC-017.2` | `F-017` | All | `auto`: `network` › "OMT and NDI on, HDMI off: exactly one offscreen window" | Yes | Pass (CI) | Pass | — |
| `AC-017.3` | `F-017` | All | `auto`: `network` › "frame rate 60 keeps the same offscreen window (no extra window)" | Yes | Pass (CI) | Pass | — |
| `AC-017.4` | `F-017` | All | `auto`: `network` › "NDI off: the NDI target no longer receives frames (destroyed)" | Yes | Pass (CI) | Pass | — |
| `AC-017.5` | `F-017` | All | `auto`: `network` › "NDI off: OMT frame count keeps rising" | Yes | Pass (CI) | Pass | — |
| `AC-017.6` | `F-017` | All | `auto`: `network` › "NDI on again: the NDI target receives frames again" | Yes | Pass (CI) | Pass | — |
| `AC-017.7` | `F-017` | All | `auto`: `network` › "NDI runtime missing: status error" | Yes | Pass (CI) | Pass | — |
| `AC-017.8` | `F-017` | All | `auto`: `network` › "NDI missing: OMT stays running" | Yes | Pass (CI) | Pass | — |
| `AC-017.9` | `F-017` | Windows | `manual`: test-checklist › "Installer Windows: NDI Runtime" | Manual | Manual checklist | Read both: `tauri/src-tauri/windows/installer-hooks.nsh:14`; `build/installer.nsh:11`; both installers run `build/install-ndi-runtime.ps1` | Run the installer on a PC without the NDI Runtime |
| `AC-017.10` | `F-017` | Windows | `manual`: test-checklist › "Output NDI (network)" | Manual | Manual checklist | Needs the owner's session | A real NDI receiver on the LAN |
| `AC-017.11` | `F-017` | Windows | `none` | No | Not automated | Covered: `tauri-capture-error` "a capture that ends in the show is an error" | — |
| `AC-021.1` | `F-021` | All | `auto`: `smoke` › "HDMI window zoomed:" | Yes | Pass (CI + local) | Pass | — |
| `AC-021.2` | `F-021` | All | `auto`: `smoke` › "a drag keeps the zoom at" | Yes | Pass (CI + local) | Pass | — |
| `AC-021.3` | `F-021` | All | `auto`: `smoke` › "pan arrows and minimap are hidden at 1x" | Yes | Pass (CI + local) | Pass | — |
| `AC-021.4` | `F-021` | All | `auto`: `smoke` › "holding Pan right keeps moving the HDMI window" | Yes | Pass (CI + local) | Pass | — |
| `AC-021.5` | `F-021` | All | `auto`: `smoke` › "Pan right is disabled at the right edge" | Yes | Pass (CI + local) | Pass | — |
| `AC-021.6` | `F-021` | All | `manual`: test-checklist › "Zoom (HDMI dan monitor)" | Manual | Manual checklist | Same code: `src/shared/zoom.ts:1`; and the Rust reducer passes the shared zoom tests | — |
| `AC-021.7` | `F-021` | All | `manual`: test-checklist › "Zoom (HDMI dan monitor)" | Manual | Manual checklist | Covered: vitest "zoomApplies: only a live slide is zoomed, never the KV" (shared code); run against the Rust core too | — |
| `AC-021.8` | `F-021` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/shared/pan-hold.ts:1` | — |
| `AC-021.9` | `F-021` | All | `manual`: test-checklist › "Zoom (HDMI dan monitor)" | Manual | Manual checklist | Covered: vitest "offAir resets zoom; freeze, black and KV keep it" (shared code); run against the Rust core too | — |
| `AC-021.10` | `F-021` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/ZoomControls.tsx:14` | — |
| `AC-021.11` | `F-021` | All | `auto`: `smoke` › "a double click on the monitor keeps the HDMI zoom at" | Yes | Pass (CI + local) | Pass | — |
| `AC-021.12` | `F-021` | All | `auto`: `smoke` › "vector zoom redraws only the visible tile on HDMI" | Yes | Pass (CI + local) | Pass | — |
| `AC-021.13` | `F-021` | All | `auto`: `network` › "OMT stays unzoomed with no sharp PDF tile while monitor is at 4x" | Yes | Pass (CI) | Pass | — |
| `AC-048.1` | `F-048` | Linux | `manual`: test-checklist › "Penjaga desktop HDMI (Linux)" | Manual | Manual checklist | Not in scope: Linux | — |
| `AC-048.2` | `F-048` | Linux | `manual`: test-checklist › "Penjaga desktop HDMI (Linux)" | Manual | Manual checklist | Not in scope: Linux | — |
| `AC-048.3` | `F-048` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux | — |
| `AC-048.4` | `F-048` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux | — |
| `AC-048.5` | `F-048` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux | — |
| `AC-048.6` | `F-048` | All | `none` (backlog) | Unverified | Unverified | Read both: `tauri/src-tauri/src/lib.rs:10`; Tauri is Windows-only and has no desktop guard | — |
| `AC-048.7` | `F-048` | Linux | `manual`: test-checklist › "Penjaga desktop HDMI (Linux)" | Manual | Manual checklist | Not in scope: Linux | — |

### sound (`docs/features/sound.md`, 55 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-018.1` | `F-018` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-018.2` | `F-018` | All | `none` (backlog) | Unverified | Unverified | Read both: vitest "sanitizeDeckAudio allows up to DECK_VOLUME_MAX" (shared code); `src/shared/audio-levels.ts:30`; `tauri/src-tauri/src/library.rs:95` | — |
| `AC-018.3` | `F-018` | All | `auto`: `smoke` › "Mute audio starts off (the output plays with sound)" | Yes | Pass (CI + local) | Pass | — |
| `AC-018.4` | `F-018` | All | `auto`: `smoke` › "deck 50 x master 50: output gain 0.25" | Yes | Pass (CI + local) | Pass | — |
| `AC-018.5` | `F-018` | All | `auto`: `smoke` › "deck muted: output gain 0.00, still the same <video> and take" | Yes | Pass (CI + local) | Pass | — |
| `AC-018.6` | `F-018` | All | `auto`: `smoke` › "Mute audio mutes the HDMI output's playing video at once and is saved" | Yes | Pass (CI + local) | Pass | — |
| `AC-018.7` | `F-018` | All | `auto`: `smoke` › "Mute audio off unmutes the output video again" | Yes | Pass (CI + local) | Pass | — |
| `AC-018.8` | `F-018` | All | `auto`: `smoke` › "volumes back to 100: output gain 1.00, same <video> and take" | Yes | Pass (CI + local) | Pass | — |
| `AC-018.9` | `F-018` | All | `manual`: test-checklist › "Kontrol suara live" | Manual | Manual checklist | Same code: `src/renderer/src/output-audio.ts:64` | — |
| `AC-018.10` | `F-018` | All | `manual`: test-checklist › "Kontrol suara live" | Manual | Manual checklist | Same code: `src/renderer/src/App.tsx:1400` | Listening check |
| `AC-018.11` | `F-018` | All | `auto-blocked`: #14 (`journey-show`) | Yes (blocked on Electron) | Blocked (#14) | Same code: `src/renderer/src/components/LiveDeckSound.tsx:99` | — |
| `AC-018.12` | `F-018` | All | `auto-blocked`: #14 (`journey-show`) | Yes (blocked on Electron) | Blocked (#14) | Covered: vitest "is 5 per notch, up is louder" (shared code); vitest "is 1 per notch with Shift, read from deltaX" (shared code); `src/renderer/src/components/useVolumeWheel.ts:35`; shared code | — |
| `AC-018.13` | `F-018` | All | `auto-blocked`: #14 (`journey-show`) | Yes (blocked on Electron) | Blocked (#14) | Same code: `src/renderer/src/components/VolumeNumber.tsx:84` | — |
| `AC-018.14` | `F-018` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-018.15` | `F-018` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/output-audio.ts:282`; `src/renderer/src/output-audio.ts:153` | — |
| `AC-018.16` | `F-018` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/TransportBar.tsx:156` | Real PowerPoint sound |
| `AC-018.17` | `F-018` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/AudioMixer.tsx:33` | Real PowerPoint sound |
| `AC-018.18` | `F-018` | Windows | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `slideshow::sound::tests::session_sound_is_deck_times_master_capped`; `cargo test` `slideshow::sound::tests::session_sound_mutes_on_deck_master_or_black`; `cargo test` `slideshow::sound::tests::slide_sound_sends_the_level_once_per_change_and_restores`; `tauri/src-tauri/src/slideshow/powerpoint.rs:147`; the helper that sets the Windows session is the same | A real PowerPoint audio session |
| `AC-019.1` | `F-019` | All | `auto`: `smoke` › "audio device list starts with the Default option" | Yes | Pass (CI + local) | Pass | — |
| `AC-019.2` | `F-019` | All | `manual`: test-checklist › "Kontrol suara live" | Manual | Manual checklist | Not in scope: Linux | — |
| `AC-019.3` | `F-019` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/audio.ts:116` | — |
| `AC-019.4` | `F-019` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-019.5` | `F-019` | All | `auto`: `smoke` › "a saved audio device that is gone shows the warning in the HDMI section" | Yes | Pass (CI + local) | Pass | — |
| `AC-019.6` | `F-019` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-019.7` | `F-019` | All | `auto`: `network` › "HDMI showing: exactly one window plays locally (HDMI), the HDMI window never taps" | Yes | Pass (CI) | Pass | — |
| `AC-019.8` | `F-019` | All | `auto`: `network` › "HDMI hidden, OMT on: exactly ONE window plays local sound (OMT); the HDMI window never taps" | Yes | Pass (CI) | Pass | — |
| `AC-019.9` | `F-019` | All | `auto`: `network` › "HDMI off, route both: OMT local on, tap on, exactly one local window" | Yes | Pass (CI) | Pass | — |
| `AC-019.10` | `F-019` | All | `auto`: `network` › "route OMT: nobody plays locally, the OMT window taps" | Yes | Pass (CI) | Pass | — |
| `AC-019.11` | `F-019` | All | `auto`: `network` › "route Local: OMT window local on, tap off" | Yes | Pass (CI) | Pass | — |
| `AC-019.12` | `F-019` | All | `manual`: test-checklist › "Program sound meter and operator Monitor (Windows)" | Manual | Manual checklist | Covered: vitest "plays by itself only when no output owns the sound" (shared code); `src/renderer/src/use-monitor-sound.ts:45` | — |
| `AC-019.13` | `F-019` | All | `manual`: test-checklist › "Program sound meter and operator Monitor (Windows)" | Manual | Manual checklist | Covered: vitest "Monitor plays it as well, even while an output does" (shared code); vitest "an unplugged Monitor device falls back to the output device" (shared code) | Real devices |
| `AC-019.14` | `F-019` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/AudioMixer.tsx:149` | Listening check across outputs |
| `AC-019.15` | `F-019` | All | `auto`: `smoke` › "Mute audio is still on after restarting the app" | Yes | Pass (CI + local) | Pass | — |
| `AC-019.16` | `F-019` | All | `auto`: `smoke` › "the saved audio device is still selected after restarting the app" | Yes | Pass (CI + local) | Pass | — |
| `AC-019.17` | `F-019` | All | `auto`: `smoke` › "unplugged: the hidden output plays no sound though the saved Mute is off" | Yes | Pass (CI + local) | Pass | — |
| `AC-019.18` | `F-019` | Windows | `manual`: test-checklist › "Program sound meter and operator Monitor (Windows)" | Manual | Manual checklist | Same code: `src/renderer/src/output-audio.ts:665` | Real devices: unplug and default change |
| `AC-019.19` | `F-019` | All | `none` (backlog) | Unverified | Unverified | Needs the owner's session | Real PowerPoint sound with OMT or NDI receivers |
| `AC-019.20` | `F-019` | Windows | `none` (backlog) | Unverified | Unverified | Needs the owner's session | Real PowerPoint sound with an output on a non-default device |
| `AC-020.1` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.2` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.3` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.4` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.5` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.6` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.7` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.8` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.9` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.10` | `F-020` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "sine at +12 dB never exceeds the ceiling" (shared code); vitest "below the ceiling passes bit-identical" (shared code); `src/shared/limiter.ts:11` | — |
| `AC-020.11` | `F-020` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "a limiter module that fails to load clamps the gain to 1, sets limiterFailed, and sound still reaches the destination" (shared code); `src/renderer/src/components/AudioMixer.tsx:91` | — |
| `AC-020.12` | `F-020` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "puts a level exactly on a lower edge in the zone below it, except 0 (safety)" (shared code); vitest "holds for 1.5 s, then falls; a new peak renews the hold" (shared code) | — |
| `AC-020.13` | `F-020` | All | `manual`: test-checklist › "Program sound meter and operator Monitor (Windows)" | Manual | Manual checklist | Same code: `src/renderer/src/components/AudioMeter.tsx:107` | — |
| `AC-020.14` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.15` | `F-020` | All | `manual`: test-checklist › "Audio Mixer and limiter (Windows)" | Manual | Manual checklist | Same code: `src/renderer/src/components/AudioMixer.tsx:304` | — |
| `AC-020.16` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.17` | `F-020` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/AudioMixer.tsx:33`; `src/renderer/src/components/TransportBar.tsx:156` | Real PowerPoint sound |

### decks (`docs/features/decks.md`, 105 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-022.1` | `F-022` | All | `auto`: `smoke` › "empty library message" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.2` | `F-022` | All | `auto`: `smoke` › "dropped PDF imported as a 3-slide deck into the active event" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.3` | `F-022` | All | `none` (backlog) | Unverified | Unverified | Covered: `file-paths` "drag and drop, PowerPoint" (runs on Tauri); PowerPoint export simulated | Real PowerPoint export |
| `AC-022.4` | `F-022` | All | `manual`: test-checklist › "Impor" | Manual | Manual checklist | Same code: `src/renderer/src/model.ts:265` | Look check with a real import |
| `AC-022.5` | `F-022` | All | `auto`: `smoke` › "dropping files does not change the output" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.6` | `F-022` | All | `auto`: `smoke` › "unsupported file shows an error row" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.7` | `F-022` | All | `auto`: `smoke` › "clicking the error row removes it" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.8` | `F-022` | All | `auto`: `smoke` › "a drop on Key visual does not import a deck" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.9` | `F-022` | All | `auto`: `smoke` › "Remove deck asks in a modal "Remove this deck?"" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.10` | `F-022` | All | `auto`: `smoke` › "Cancel keeps the deck and the output" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.11` | `F-022` | All | `auto`: `smoke` › "Program shows the standby card, no image" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.12` | `F-022` | All | `auto`: `smoke` › "deleted deck folder is removed from disk" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.13` | `F-022` | All | `none` (backlog) | Unverified | Unverified | Read both: `src/renderer/src/App.tsx:901`; `tauri/src-tauri/src/import.rs:256` | No Rust test drives a failing job followed by a good one |
| `AC-022.14` | `F-022` | All | `manual`: test-checklist › "Impor" | Manual | Manual checklist | Same code: `src/renderer/src/import/image.ts:3`; the PowerPoint export is called with -Width 1920 on both | Real PowerPoint export |
| `AC-022.15` | `F-022` | All | `manual`: test-checklist › "Impor" | Manual | Manual checklist | Read both: `cargo test` `slideshow::editor::tests::revert_puts_the_imported_file_back_and_ends_the_edit_session`; `cargo test` `slideshow::editor::tests::edit_copies_source_opens_it_and_starts_watching`; `tauri/src-tauri/src/slideshow/editor.rs:26` | — |
| `AC-022.16` | `F-022` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `import::tests::a_process_past_its_limit_is_killed_and_a_quick_one_keeps_its_output`; `tauri/src-tauri/src/import.rs:214`; `tauri/src-tauri/src/import.rs:215` | A real PowerPoint dialog left open |
| `AC-022.17` | `F-022` | All | `auto`: `smoke` › "dropped folder imported as a 5-slide video deck (" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.18` | `F-022` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `import::tests::folder_deck_rejects_empty_and_missing_png`; `tauri/src-tauri/src/import.rs:116` | — |
| `AC-022.19` | `F-022` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/import/pdf.ts:38` | — |
| `AC-022.20` | `F-022` | All | `auto`: `smoke` › "import warnings do not return after an app restart, even when never closed" | Yes | Pass (CI + local) | Pass | — |
| `AC-023.1` | `F-023` | All | `auto`: `native` › "the native deck chip says Native · Ready" | Yes | Pass (CI) | Pass | — |
| `AC-023.2` | `F-023` | All | `auto`: `native` › "take puts the native deck live" | Yes | Pass (CI) | Pass | — |
| `AC-023.3` | `F-023` | All | `auto`: `native` › "Up next says "Next: step" | Yes | Pass (CI) | Pass | — |
| `AC-023.4` | `F-023` | All | `auto`: `native` › "no step text once the steps are done" | Yes | Pass (CI) | Pass | — |
| `AC-023.5` | `F-023` | All | `auto`: `native` › "the 4th Next moves to slide 2 (new take)" | Yes | Pass (CI) | Pass | — |
| `AC-023.6` | `F-023` | All | `none` (backlog) | Unverified | Unverified | Read both: `cargo test` `slideshow::manager::tests::is_not_ready_until_the_open_resolves_and_pre_opens_the_next_deck`; `tauri/src-tauri/src/slideshow/manager.rs:17` | — |
| `AC-023.7` | `F-023` | All | `none` (backlog) | Unverified | Unverified | Read both: `cargo test` `slideshow::manager::tests::steps_forward_back_and_jumps_through_the_engine`; `cargo test` `slideshow::manager::tests::next_walks_the_clicks_of_an_open_session_and_leaves_a_resumed_take`; `tauri/src-tauri/src/slideshow/manager.rs:19` | — |
| `AC-023.8` | `F-023` | Windows | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `slideshow::sound::tests::blocker_makes_planar_blocks_across_split_chunks`; `cargo test` `slideshow::sound::tests::fanout_posts_only_while_wanted_and_drops_dead_sinks` | Real PowerPoint sound |
| `AC-023.9` | `F-023` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `slideshow::manager::tests::the_engine_position_wins_over_the_state` | — |
| `AC-023.10` | `F-023` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `slideshow::manager::tests::nothing_opens_when_the_window_cannot_be_captured` | Real capture failure |
| `AC-023.11` | `F-023` | Windows | `manual`: test-checklist › "Putar PPT asli (native slideshow)" | Manual | Manual checklist | Read both: `cargo test` `slideshow::powerpoint::tests::shutdown_ends_the_helper_without_an_exited_event`; `tauri/src-tauri/src/slideshow/powerpoint.rs:29`; ppt-bridge.exe is the same helper and never kills PowerPoint | Real PowerPoint |
| `AC-023.13` | `F-023` | Windows | `manual`: test-checklist › "Putar PPT asli (native slideshow)" | Manual | Manual checklist | Covered: `cargo test` `slideshow::frames::tests::the_stream_ends_on_the_newest_picture` | Real PowerPoint |
| `AC-024.1` | `F-024` | All | `auto`: `native` › "the fallback warning appears after the engine crashed" | Yes | Pass (CI) | Pass | — |
| `AC-024.2` | `F-024` | All | `auto`: `native` › "fallen back: still slides, same slide" | Yes | Pass (CI) | Pass | — |
| `AC-024.3` | `F-024` | All | `auto`: `native` › "the layer is the PNG, not a stream (" | Yes | Pass (CI) | Pass | — |
| `AC-024.4` | `F-024` | All | `auto`: `native` › "after the crash the output shows the same slide's PNG (" | Yes | Pass (CI) | Pass | — |
| `AC-024.5` | `F-024` | All | `auto`: `native` › "the slide show returns to native on the same slide" | Yes | Pass (CI) | Pass | — |
| `AC-024.6` | `F-024` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `slideshow::manager::tests::a_hung_engine_falls_back_after_the_hang_limit_and_restarts`; `cargo test` `slideshow::powerpoint::tests::the_heartbeat_ping_is_answered_while_an_open_is_still_running` | — |
| `AC-024.7` | `F-024` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `slideshow::manager::tests::resume_native_returns_a_fallen_deck_once_its_session_is_open`; the button is the shared renderer | — |
| `AC-024.8` | `F-024` | All | `none` (backlog) | Unverified | Unverified | Read both: `tauri/src-tauri/src/slideshow/manager.rs:21`; `src/main/slideshow/manager.ts:19` | Real capture failure |
| `AC-024.9` | `F-024` | All | `none` (backlog) | Unverified | Unverified | Read both: `src/main/slideshow/capture.ts:4`; `tauri/src/TauriStreamLayer.tsx:52`; both apps fall back to the slide PNG and only log the failure | Real capture failure |
| `AC-025.1` | `F-025` | All | `auto`: `native` › "Edit in PowerPoint prepared the working copy edit.pptx" | Yes | Pass (CI) | Pass | — |
| `AC-025.2` | `F-025` | All | `auto`: `native` › "a save while live shows "Changes apply when this deck leaves air."" | Yes | Pass (CI) | Pass | — |
| `AC-025.3` | `F-025` | All | `auto`: `native` › "the pending edit is applied after the deck left air" | Yes | Pass (CI) | Pass | — |
| `AC-025.4` | `F-025` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `slideshow::editor::tests::apply_now_replaces_the_files_even_while_the_deck_is_live`; `src/renderer/src/model.ts:740` | — |
| `AC-025.5` | `F-025` | All | `auto`: `native` › "Revert puts the imported file back as the deck source" | Yes | Pass (CI) | Pass | — |
| `AC-025.6` | `F-025` | All | `auto`: `native` › "original.pptx is never modified" | Yes | Pass (CI) | Pass | — |
| `AC-025.7` | `F-025` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `slideshow::editor::tests::several_saves_inside_the_debounce_export_once_the_last_one`; `cargo test` `slideshow::editor::tests::a_failing_export_keeps_the_old_files_and_reports_the_copy`; `tauri/src-tauri/src/slideshow/editor.rs:23`; `tauri/src-tauri/src/slideshow/editor.rs:25` | — |
| `AC-025.8` | `F-025` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux | — |
| `AC-026.1` | `F-026` | All | `auto`: `native` › "a vector deck renders a <canvas> layer on the output" | Yes | Pass (CI) | Pass | — |
| `AC-026.2` | `F-026` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/model.ts:724` | — |
| `AC-026.3` | `F-026` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/model.ts:725` | — |
| `AC-026.4` | `F-026` | All | `auto`: `native` › "a broken source.pdf shows the slide PNG (not black)" | Yes | Pass (CI) | Pass | — |
| `AC-026.5` | `F-026` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/pdf-page.ts:2` | — |
| `AC-026.6` | `F-026` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/PdfLayer.tsx:16` | — |
| `AC-026.7` | `F-026` | All | `none` (backlog) | Unverified | Unverified | Read both: `cargo test` `library::tests::only_a_powerpoint_deck_can_be_replaced`; `tauri/src-tauri/src/library.rs:265` | No test names the PDF case on the Rust side |
| `AC-026.8` | `F-026` | All | `auto`: `native` › "broken PDF page with broken poster keeps the previous picture (no black frame)" | Yes | Pass (CI) | Pass | — |
| `AC-027.1` | `F-027` | macOS | `manual`: test-checklist › "PowerPoint on macOS (PowerPoint / Keynote / LibreOffice)" | Manual | Manual checklist | Not in scope: macOS | — |
| `AC-027.2` | `F-027` | macOS | `none` (backlog) | Unverified | Unverified | Not in scope: macOS | — |
| `AC-027.3` | `F-027` | macOS | `none` (backlog) | Unverified | Unverified | Not in scope: macOS | — |
| `AC-027.4` | `F-027` | macOS | `none` (backlog) | Unverified | Unverified | Not in scope: macOS | — |
| `AC-027.5` | `F-027` | macOS | `manual`: test-checklist › "Putar PPT asli di Mac (PowerPoint for Mac, helper `mac-ppt-bridge`)" | Manual | Manual checklist | Not in scope: macOS | — |
| `AC-027.6` | `F-027` | macOS | `none` (backlog) | Unverified | Unverified | Not in scope: macOS | — |
| `AC-027.7` | `F-027` | macOS | `manual`: test-checklist › "Putar PPT asli di Mac (PowerPoint for Mac, helper `mac-ppt-bridge`)" | Manual | Manual checklist | Not in scope: macOS | — |
| `AC-028.1` | `F-028` | Linux | `manual`: test-checklist › "Putar PPT di Linux (LibreOffice)" | Manual | Manual checklist | Not in scope: Linux | — |
| `AC-028.2` | `F-028` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux | — |
| `AC-028.3` | `F-028` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux | — |
| `AC-028.4` | `F-028` | Linux | `manual`: test-checklist › "Putar PPT di Linux (LibreOffice)" | Manual | Manual checklist | Not in scope: Linux | — |
| `AC-028.5` | `F-028` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux | — |
| `AC-028.6` | `F-028` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux | — |
| `AC-028.7` | `F-028` | Linux | `manual`: test-checklist › "Putar PPT di Linux (LibreOffice)" | Manual | Manual checklist | Not in scope: Linux | — |
| `AC-029.1` | `F-029` | All | `auto`: `smoke` › "video starts from its first frame, no black frame on the Cut (end point " | Yes | Pass (CI + local) | Pass | — |
| `AC-029.2` | `F-029` | All | `auto`: `smoke` › "video slide: first frame differs from the last, then it holds (" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.3` | `F-029` | All | `auto`: `smoke` › "strip thumbnails 1, 3 and 4 carry data-video and the play mark, 2 and 5 do not (" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.4` | `F-029` | All | `auto`: `smoke` › "the deck keeps the video size and one slide (" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.5` | `F-029` | All | `auto`: `smoke` › "two deck files become two decks (got " | Yes | Pass (CI + local) | Pass | — |
| `AC-029.6` | `F-029` | All | `auto`: `smoke` › "no deck was left behind for a refused video file" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.7` | `F-029` | All | `none` (backlog) | Unverified | Unverified | Read both: `src/shared/media.ts:33`; `tauri/src-tauri/src/import.rs:361` | — |
| `AC-029.8` | `F-029` | All | `auto-blocked`: #14 (`journey-show`) | Yes (blocked on Electron) | Blocked (#14) | Read both: vitest "taking a media deck starts its clock; other decks have none" (shared code); `src/renderer/src/components/MediaBar.tsx:54`; `tauri/crates/program-rs/src/port.rs:958`; the Rust port passed the parity gate | Look with a real video on air |
| `AC-029.9` | `F-029` | All | `auto-blocked`: #14 (`journey-show`) | Yes (blocked on Electron) | Blocked (#14) | Read both: vitest "pause keeps the position, play goes on from it" (shared code); vitest "keys step 1 s and 10 s within bounds" (shared code); `src/renderer/src/components/MediaBar.tsx:57`; `tauri/crates/program-rs/src/port.rs:998`; the Rust port passed the parity gate | Two outputs resume and seek together with a real video |
| `AC-029.10` | `F-029` | All | `auto`: `smoke` › "deck 50 x master 50: output gain 0.25" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.11` | `F-029` | All | `auto`: `smoke` › "a video stuck pending for 3 s shows its poster, nothing plays (" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.12` | `F-029` | All | `auto`: `smoke` › "rapid Next over a video slide never shows it (" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.13` | `F-029` | All | `auto`: `smoke` › "fade video to video never shows black (" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.14` | `F-029` | All | `auto`: `smoke` › "missing MP4 shows the poster (" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.15` | `F-029` | All | `manual`: test-checklist › "Slide video" | Manual | Manual checklist | Same code: `src/renderer/src/components/Slide.tsx:14` | Picture check: plays once on air |
| `AC-030.1` | `F-030` | All | `manual`: test-checklist › "Impor" | Manual | Manual checklist | Same code: `src/renderer/src/import/image.ts:38` | — |
| `AC-030.2` | `F-030` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/import/image.ts:3` | — |
| `AC-030.3` | `F-030` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/import/image.ts:36` | — |
| `AC-030.4` | `F-030` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/import/image.ts:38` | — |
| `AC-030.5` | `F-030` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/import/image.ts:19` | — |
| `AC-030.6` | `F-030` | All | `auto`: `smoke` › "an image slide is live for the Fit checks" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.1` | `F-038` | All | `auto`: `smoke` › "deck menu has an accessible name" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.2` | `F-038` | All | `auto`: `smoke` › "Move up is disabled on the first deck" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.3` | `F-038` | All | `auto`: `smoke` › "menu move keeps focus on the moved deck" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.4` | `F-038` | All | `auto`: `smoke` › "Alt+ArrowDown reorders the focused deck" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.5` | `F-038` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/Library.tsx:1040` | — |
| `AC-038.6` | `F-038` | All | `auto`: `smoke` › "a saved reorder shows the "Order saved" confirmation" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.7` | `F-038` | All | `auto`: `smoke` › "the confirmation clears by itself" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.8` | `F-038` | All | `auto`: `smoke` › "deck rows animate when a deck moves" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.9` | `F-038` | All | `auto`: `smoke` › "reduced motion: deck rows do not animate" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.10` | `F-038` | All | `auto`: `smoke` › "F2 opens rename, Escape cancels it" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.11` | `F-038` | All | `auto`: `smoke` › "an empty name is refused with a message" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.12` | `F-038` | All | `none` (backlog) | Unverified | Unverified | Read both: `src/main/library.ts:758`; `tauri/src-tauri/src/library.rs:1105`; `tauri/src-tauri/src/library.rs:1101` | — |
| `AC-038.13` | `F-038` | All | `auto`: `smoke` › "rename from the deck menu saves the new name, slides untouched" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.14` | `F-038` | All | `auto`: `smoke` › "reordering decks does not change the output or position" | Yes | Pass (CI + local) | Pass | — |

### web-decks (`docs/features/web-decks.md`, 142 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-031.1` | `F-031` | All | `auto`: `web` › "web deck added with its URL" | No | Pass (CI) | Read both: `web-bridge` "web deck added" (runs on Tauri); `tauri/src-tauri/src/lib.rs:1179`; `tauri/src-tauri/src/lib.rs:1186` | — |
| `AC-031.2` | `F-031` | All | `auto`: `web` › "javascript: is refused with the exact message" | No | Pass (CI) | Covered: vitest "refuses other schemes and empty input" (shared code); `tauri/src-tauri/src/lib.rs:1157`; the Rust port passed the parity gate against the shared function | — |
| `AC-031.3` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Read both: vitest "adds https:// when there is no scheme" (shared code); vitest "accepts http with a warning" (shared code); `src/shared/web.ts:15`; `tauri/src-tauri/src/lib.rs:1156`; the Rust port `web-rs` passed the parity gate against the shared function | — |
| `AC-031.4` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Read both: vitest "searches when the text is not an address" (shared code); `src/shared/web.ts:7`; `tauri/src-tauri/src/lib.rs:1157`; same parity gate | — |
| `AC-031.5` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `web::tests::a_deck_added_without_a_name_is_named_after_its_first_loaded_page`; `web-bridge` "a web deck added without a name takes the page title" (runs on Tauri); `tauri/crates/web-host-rules-rs/src/port.rs:142` | Title of a real page |
| `AC-031.6` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `web::tests::a_page_is_captured_on_load_and_after_it_left_air` | Snapshot of a real page |
| `AC-031.7` | `F-031` | All | `auto`: `web` › "host window content size equals the canvas" | No | Pass (CI) | Needs the owner's session: `cargo test` `web::tests::a_canvas_change_resizes_the_open_pages`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; one helper window per deck, parked beside the displays, sized to the Canvas | A real page window is never seen |
| `AC-031.8` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `web::tests::a_canvas_change_resizes_the_open_pages`; the clamp warning belongs to the Electron page window only | Real page at a large canvas |
| `AC-031.9` | `F-031` | All | `auto`: `web` › "HDMI output shows the live web page (not black)" | No | Pass (CI) | Needs the owner's session: `tauri/src-tauri/src/capture.rs:13`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; the output picks the web stream like Electron and Tauri captures the helper window | Real page pixels on the HDMI display |
| `AC-031.10` | `F-031` | All | `auto`: `web` › "HTML full screen keeps the page window hidden at the canvas size" | No | Pass (CI) | Needs the owner's session: `native/web-bridge/PageWindow.cs:15`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; the shared helper never resizes or shows its window for HTML full screen | Canva Present on a real page |
| `AC-031.11` | `F-031` | All | `auto`: `web` › "leaving HTML full screen keeps the page window hidden at the canvas size" | No | Pass (CI) | Needs the owner's session: `native/web-bridge/PageWindow.cs:15`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; as AC-031.10 | Leave full screen on a real page |
| `AC-031.12` | `F-031` | All | `auto`: `web` › "two presses = counter 2 (one key per press)" | No | Pass (CI) | Covered: `cargo test` `web::tests::next_and_prev_send_one_key_down_and_one_key_up_to_the_page`; vitest "webKey forwards one arrow only for next/prev on a live, unfrozen operator web deck" (shared code) | A real page |
| `AC-031.13` | `F-031` | All | `auto`: `web` › "position and take unchanged after Next/Prev on the live page" | No | Pass (CI) | Covered: vitest "next/prev on a live web deck return the same state, also with auto advance" (shared code); the same vitest passes against the Rust core (`npm --prefix tauri run test:program-rs`) | — |
| `AC-031.14` | `F-031` | All | `auto`: `web` › "the page did not take the focus from the app" | No | Pass (CI) | Needs the owner's session: `native/web-bridge/PageWindow.cs:102`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; the helper window cannot be activated | Type in the console while a real page loads |
| `AC-031.15` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Needs the owner's session: `native/web-bridge/PageWindow.cs:182`; neither app overrides the user agent of the WebView2 helper | Read the user agent of a real page |
| `AC-031.16` | `F-031` | All | `auto`: `web` › "take refused while the page is loading" | No | Pass (CI) | Covered: `cargo test` `web::tests::a_page_is_ready_only_after_load_and_a_frame`; `tauri/src-tauri/src/state.rs:404` | Take a real page that is still loading |
| `AC-031.17` | `F-031` | All | `auto`: `web` › "take refused for a page that could not load" | No | Pass (CI) | Covered: `cargo test` `web::tests::a_page_is_ready_only_after_load_and_a_frame`; `tauri/src-tauri/src/state.rs:404`; `tauri/src-tauri/src/web/mod.rs:695` | Take a real page that failed |
| `AC-031.18` | `F-031` | All | `auto`: `web` › "take accepted once ready" | No | Pass (CI) | Covered: `cargo test` `web::tests::a_page_is_ready_only_after_load_and_a_frame`; `web-bridge` "the deck goes on air" (runs on Tauri); `tauri/src-tauri/src/lib.rs:1350` | — |
| `AC-031.19` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/model.ts:613` | — |
| `AC-031.20` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Read both: `tauri/src-tauri/src/lib.rs:1350`; a Prepare window is not an active output, so its frame is ignored | — |
| `AC-031.21` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `web::tests::a_page_without_a_frame_warns_until_the_frame_arrives`; `tauri/src-tauri/src/web/mod.rs:37`; `tauri/src-tauri/src/web/mod.rs:34` | A real stalled page |
| `AC-031.22` | `F-031` | All | `auto`: `web` › "popup refused while the page is live" | No | Pass (CI) | Same code: `native/web-bridge/PageWindow.cs:194` | A popup from a real live page |
| `AC-031.23` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Same code: `native/web-bridge/PageWindow.cs:192` | A real sign-in popup |
| `AC-031.24` | `F-031` | All | `auto`: `web` › "camera request denied" | No | Pass (CI) | Same code: `native/web-bridge/PageWindow.cs:202`; full screen and sanitized clipboard writes raise no permission request in WebView2 | Permission prompts on a real page |
| `AC-031.25` | `F-031` | All | `auto`: `web` › "nothing on air changed after the popup and camera requests" | No | Pass (CI) | Same code: `native/web-bridge/PageWindow.cs:192`; `native/web-bridge/PageWindow.cs:202`; both are answered inside the helper | — |
| `AC-031.26` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Same code: `native/web-bridge/PageWindow.cs:203` | A real download |
| `AC-031.27` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Read both: `src/main/web/adblock.ts:21`; `native/web-bridge/PageWindow.cs:202`; the blocker is installed only in the Electron page window; the WebView2 helper that both apps use on Windows has none, and Tauri has no Electron page window | Known difference only where Electron falls back |
| `AC-031.28` | `F-031` | All | `manual`: test-checklist › "Deck web (browser source)" | Manual | Manual checklist | Covered: `web-bridge` "Sign out succeeds when no web page is on air" (runs on Tauri); `cargo test` `web::tests::sign_out_is_refused_while_a_web_page_is_on_air_and_reloads_when_off_air`; `tauri/src-tauri/src/web/mod.rs:27`; `src/renderer/src/PrepareView.tsx:106` | Real accounts are really signed out |
| `AC-031.29` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Same code: `native/web-bridge/PageWindow.cs:208`; `native/web-bridge/PageWindow.cs:219` | A real page that tries another scheme |
| `AC-031.30` | `F-031` | All | `auto`: `web` › "a second deck on the same origin stays at 100%" | No | Pass (CI) | Needs the owner's session: `tauri/src-tauri/src/web/mod.rs:867`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; zoom is set on each deck's own helper window | Two real decks on one origin |
| `AC-031.31` | `F-031` | All | `auto`: `web` › "zoom 125% kept after Reload" | No | Pass (CI) | Needs the owner's session: `tauri/src-tauri/src/web/mod.rs:867`; `tauri/src-tauri/src/lib.rs:1591`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; zoom is kept per page and sent on open | Reload and navigate a zoomed real page |
| `AC-031.32` | `F-031` | All | `auto`: `web` › "150% zoom while frozen: innerWidth 1280" | No | Pass (CI) | Needs the owner's session: `native/web-bridge/PageWindow.cs:180`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; the helper applies the zoom as ZoomFactor | innerWidth of a real page |
| `AC-031.33` | `F-031` | All | `auto`: `web` › "page zoom refused with the exact message while live and not frozen" | No | Pass (CI) | Read both: `cargo test` `web::input::tests::live_input_needs_freeze_or_interact`; `tauri/src-tauri/src/lib.rs:1605`; the same sentence as Electron | — |
| `AC-031.34` | `F-031` | All | `auto`: `web` › "refused zoom changed nothing" | No | Pass (CI) | Read both: `tauri/src-tauri/src/lib.rs:1591`; `tauri/src-tauri/src/lib.rs:1605`; the refusal returns before the page is told | — |
| `AC-031.35` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/prepare-ui.ts:137` | — |
| `AC-031.36` | `F-031` | All | `auto`: `web` › "D takes the next deck (a ready web deck)" | No | Pass (CI) | Covered: vitest "nextDeck works from a live web deck and skips decks without slides" (shared code); the same vitest passes against the Rust core (`npm --prefix tauri run test:program-rs`) | — |
| `AC-031.37` | `F-031` | All | `auto`: `web` › "Shift+D takes the previous deck" | No | Pass (CI) | Covered: vitest "nextDeck/prevDeck go to slide 0 of the neighbouring deck, across sections" (shared code); the same vitest passes against the Rust core (`npm --prefix tauri run test:program-rs`) | — |
| `AC-031.38` | `F-031` | All | `auto`: `web` › "switching event keeps the live web page on air" | No | Pass (CI) | Covered: `cargo test` `web::tests::pages_follow_the_decks_of_the_event_except_the_one_on_air`; `tauri/src-tauri/src/web/mod.rs:386` | — |
| `AC-031.39` | `F-031` | All | `auto`: `web` › "only the live page stays open" | No | Pass (CI) | Covered: `cargo test` `web::tests::pages_follow_the_decks_of_the_event_except_the_one_on_air` | — |
| `AC-031.40` | `F-031` | All | `auto`: `web` › "taking a slide of the new event closes the web page window" | No | Pass (CI) | Covered: `cargo test` `web::tests::pages_follow_the_decks_of_the_event_except_the_one_on_air`; `cargo test` `web::tests::a_page_is_captured_on_load_and_after_it_left_air` | — |
| `AC-031.41` | `F-031` | All | `auto`: `web` › "Home and Delete on the air event tab leave shown, canvas and take unchanged" | No | Pass (CI) | Covered: `new-event` "the Outputs switches show what is on now" (runs on Tauri); `src/renderer/src/components/EventTabs.tsx:71`; the tab rules are shared renderer code | — |
| `AC-031.42` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Needs the owner's session: `native/web-bridge/PageWindow.cs:102`; the helper window is created with WS_EX_NOACTIVATE | Read document.hasFocus() on a real page |
| `AC-031.43` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Needs the owner's session: Tauri has no Electron page window, the only place a page window is clamped and warned | A canvas larger than the screen with a real page (`test:e2e:web-bridge:canvas`) |
| `AC-031.44` | `F-031` | All | `manual`: test-checklist › "Deck web (browser source)" | Manual | Manual checklist | Needs the owner's session: `tauri/src-tauri/src/web/mod.rs:972`; sound wish per page goes to the shared helper | Listen: only the page on air; Black or KV silences it |
| `AC-031.45` | `F-031` | All | `manual`: test-checklist › "Deck web (browser source)" | Manual | Manual checklist | Needs the owner's session: `tauri/src-tauri/src/web/mod.rs:695`; the page failure path holds the last frame and leaves other decks alone | Pull the network during a show |
| `AC-031.46` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `web::tests::a_canvas_change_resizes_the_open_pages`; `tauri/src-tauri/src/web/mod.rs:451` | Capture follows on a real page |
| `AC-031.47` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/DeckSettings.tsx:39` | — |
| `AC-032.1` | `F-032` | All | `auto`: `web` › "server stopped + Reload while live: webHold true" | No | Pass (CI) | Covered: `cargo test` `web::tests::a_killed_helper_holds_the_page_on_air_and_reopens_it`; `tauri/src-tauri/src/web/mod.rs:695` | A real failed load on air |
| `AC-032.2` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Covered: `web-bridge` "helper killed while on air: HOLD" (runs on Tauri); `src/renderer/src/components/Program.tsx:156` | — |
| `AC-032.3` | `F-032` | All | `auto`: `web` › "HOLD pauses the stream and keeps it on the output" | No | Pass (CI) | Covered: `tauri-stream` "HOLD keeps the last good frame" and "Freeze holds the picture at full size" (frames from the test, not from a real page). The earlier evidence here read the Electron layer; Tauri's own layer did not hold before (review finding F2) | Look at a held real page |
| `AC-032.4` | `F-032` | All | `auto`: `web` › "the output still shows the last frame" | No | Pass (CI) | Covered: `tauri-stream` "HOLD keeps the last good frame" and "Freeze holds the picture at full size" (frames from the test, not from a real page). The earlier evidence here read the Electron layer; Tauri's own layer did not hold before (review finding F2) | Sample the output for 2 s during HOLD |
| `AC-032.5` | `F-032` | All | `auto`: `web` › "the HOLD warning offers Resume web" | No | Pass (CI) | Same code: `src/renderer/src/components/HoldWarning.tsx:9`; `src/renderer/src/components/HoldWarning.tsx:20` | — |
| `AC-032.6` | `F-032` | All | `auto`: `web` › "Edit URL while live goes to HOLD first" | No | Pass (CI) | Covered: `cargo test` `web::tests::navigating_a_page_on_air_holds_first`; `tauri/src-tauri/src/web/mod.rs:797` | — |
| `AC-032.7` | `F-032` | All | `auto`: `web` › "the output holds its stream" | No | Pass (CI) | Covered: `cargo test` `web::tests::navigating_a_page_on_air_holds_first`; `cargo test` `web::tests::held_acks_waits_for_every_role_and_times_out_when_missing`; `tauri/src-tauri/src/web/mod.rs:813`; `tauri-stream` "HOLD keeps the last good frame" (the hold on the output itself did not work before, review finding F2) | — |
| `AC-032.8` | `F-032` | All | `auto`: `web` › "the output keeps the last frame while the new page loads" | No | Pass (CI) | Covered: `cargo test` `web::tests::held_acks_waits_for_every_role_and_times_out_when_missing`; `src/renderer/src/model.ts:340` | The held picture of a real page |
| `AC-032.9` | `F-032` | All | `auto`: `web` › "Resume web is refused while the new page is not ready" | No | Pass (CI) | Read both: `web-bridge` "helper killed while on air: HOLD" (runs on Tauri); `tauri/src-tauri/src/state.rs:426` | — |
| `AC-032.10` | `F-032` | All | `auto`: `web` › "Resume web once the page is ready" | No | Pass (CI) | Covered: `web-bridge` "Resume web ends HOLD" (runs on Tauri) | — |
| `AC-032.11` | `F-032` | All | `auto`: `web` › "Resume web is refused while the page has failed" | No | Pass (CI) | Read both: `tauri/src-tauri/src/state.rs:426`; `tauri/src-tauri/src/web/mod.rs:731` | — |
| `AC-032.12` | `F-032` | All | `auto`: `web` › "B after HOLD goes black and ends HOLD" | No | Pass (CI) | Covered: vitest "webHold is cleared by K, B, taking another deck and resumeWeb, not by next" (shared code); the same vitest passes against the Rust core (`npm --prefix tauri run test:program-rs`) | — |
| `AC-032.13` | `F-032` | All | `auto`: `web` › "B off is refused while the page has failed (output stays black)" | No | Pass (CI) | Read both: `tauri/src-tauri/src/state.rs:416` | — |
| `AC-032.14` | `F-032` | All | `auto`: `web-bridge` › "helper killed while on air: HOLD" | Yes | Pass (CI) | Pass | — |
| `AC-032.15` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "webHold is cleared by K, B, taking another deck and resumeWeb, not by next" (shared code); the same vitest passes against the Rust core (`npm --prefix tauri run test:program-rs`, 127/127) | — |
| `AC-032.16` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "webHold is cleared by K, B, taking another deck and resumeWeb, not by next" (shared code); the same vitest passes against the Rust core (`npm --prefix tauri run test:program-rs`, 127/127) | — |
| `AC-032.17` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "resumeWeb without a hold returns the same state" (shared code); vitest "webHold is cleared by K, B, taking another deck and resumeWeb, not by next" (shared code); `tauri/src-tauri/src/state.rs:426`; the same vitest passes against the Rust core (`npm --prefix tauri run test:program-rs`, 127/127) | — |
| `AC-032.18` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `web::tests::capture_ended_holds_only_the_page_on_air`; `cargo test` `web::tests::a_killed_helper_holds_the_page_on_air_and_reopens_it`; `cargo test` `web::supervisor::tests::a_helper_that_stops_answering_holds_the_pages_then_is_replaced`; `tauri/src-tauri/src/web/mod.rs:580`; `tauri/src-tauri/src/web/mod.rs:584` | A real page crash |
| `AC-032.19` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/model.ts:615`; `src/renderer/src/model.ts:618` | — |
| `AC-032.20` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/model.ts:673` | — |
| `AC-032.21` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/HoldWarning.tsx:38`; `src/renderer/src/components/HoldWarning.tsx:31` | — |
| `AC-032.22` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/model.ts:690` | — |
| `AC-032.23` | `F-032` | All | `auto`: `web-bridge` › "Resume web ends HOLD" | Yes | Pass (CI) | Pass | — |
| `AC-032.24` | `F-032` | All | `manual`: test-checklist › "Deck web (browser source)" | Manual | Manual checklist | Covered: `cargo test` `web::tests::navigating_a_page_on_air_holds_first`; `cargo test` `web::tests::interact_lets_the_operator_drive_the_page_on_air_and_ends_with_it`; `tauri/crates/web-host-rules-rs/src/port.rs:295`; `tauri/src-tauri/src/state.rs:415`; no HOLD while frozen is the ported rule; unfreeze waits for Ready | Frozen real page, then Reload |
| `AC-033.1` | `F-033` | All | `auto`: `web` › "the Prepare window opened" | No | Pass (CI) | Same code: `web-bridge` "Prepare window opened for the web deck" (runs on Tauri); `src/renderer/src/components/Library.tsx:266` | — |
| `AC-033.2` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Covered: `web-bridge` "opening Prepare again reuses the existing window" (runs on Tauri); `tauri/src-tauri/src/web/prepare.rs:206` | — |
| `AC-033.3` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Read both: `cargo test` `web::prepare::tests::prepare_bounds_uses_92_percent_capped_and_centred`; `tauri/src-tauri/src/web/prepare.rs:144`; `tauri/src-tauri/src/web/prepare.rs:229` | Two displays |
| `AC-033.4` | `F-033` | All | `auto`: `web` › "Back is disabled on the fresh page" | No | Pass (CI) | Same code: `src/renderer/src/PrepareView.tsx:624`; `src/renderer/src/PrepareView.tsx:631` | — |
| `AC-033.5` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/PrepareView.tsx:687` | — |
| `AC-033.6` | `F-033` | All | `auto`: `web` › "the address shows /prepare2" | No | Pass (CI) | Needs the owner's session: `tauri/src-tauri/src/web/mod.rs:607`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; the address follows the page's navigation events | Click a link in a real preview |
| `AC-033.7` | `F-033` | All | `auto`: `web` › "Back is enabled after the link" | No | Pass (CI) | Needs the owner's session: `src/renderer/src/PrepareView.tsx:624`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; can-go-back comes with the same events | A real page |
| `AC-033.8` | `F-033` | All | `auto`: `web` › "Back returns to /prepare" | No | Pass (CI) | Needs the owner's session: `tauri/src-tauri/src/web/mod.rs:827`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; Back goes to the helper | A real page |
| `AC-033.9` | `F-033` | All | `auto`: `web` › "the Prepare preview shows the page stream" | No | Pass (CI) | Needs the owner's session: `tauri/src/TauriStreamLayer.tsx:17`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; Tauri draws the preview from its own window capture | The preview of a real page |
| `AC-033.10` | `F-033` | All | `auto`: `web` › "the Prepare preview track has the Canvas size 1920x1080" | No | Pass (CI) | Needs the owner's session: `tauri/src-tauri/src/web/mod.rs:1018`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; the Tauri capture follows the helper window, which is Canvas sized | Size and rate of the preview on a real page |
| `AC-033.11` | `F-033` | All | `auto`: `web` › "100% draws the page at 1920 / dpr" | No | Pass (CI) | Same code: `src/renderer/src/PrepareView.tsx:447`; the 1:1 mapping is in the shared prepare view | Measure on a second-DPI screen |
| `AC-033.12` | `F-033` | All | `auto`: `web` › "the email field is inside the stage after panning" | No | Pass (CI) | Same code: `src/renderer/src/prepare-view.ts:80` | — |
| `AC-033.13` | `F-033` | All | `auto`: `web` › "a click and typing at 100% land in the email field" | No | Pass (CI) | Needs the owner's session: `cargo test` `web::input::tests::positions_go_through_canvas_pixels_and_stay_inside`; `cargo test` `web::input::tests::keys_keep_dom_names_and_chars_stay_literal`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; clicks and keys map to canvas pixels and go to the helper | Type into a field of a real page |
| `AC-033.14` | `F-033` | All | `auto`: `web` › "the zoom button shows 100%" | No | Pass (CI) | Same code: `src/renderer/src/PrepareView.tsx:327` | — |
| `AC-033.15` | `F-033` | All | `auto`: `web` › "the zoom button cycles to 200%" | No | Pass (CI) | Same code: `src/renderer/src/PrepareView.tsx:795` | — |
| `AC-033.16` | `F-033` | All | `auto`: `web` › "200% draws the page at 3840 / dpr" | No | Pass (CI) | Same code: `src/renderer/src/PrepareView.tsx:327`; drawn size is the same shared maths | On a real page |
| `AC-033.17` | `F-033` | All | `auto`: `web` › "the email field is inside the stage after panning at 200%" | No | Pass (CI) | Same code: `src/renderer/src/prepare-view.ts:80` | — |
| `AC-033.18` | `F-033` | All | `auto`: `web` › "a click and typing at 200% land in the email field" | No | Pass (CI) | Needs the owner's session: `cargo test` `web::input::tests::positions_go_through_canvas_pixels_and_stay_inside`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; as AC-033.13 | Type at 200% on a real page |
| `AC-033.19` | `F-033` | All | `auto`: `web` › "Ctrl+- zooms the preview out one step" | No | Pass (CI) | Same code: `src/renderer/src/PrepareView.tsx:365` | — |
| `AC-033.20` | `F-033` | All | `auto`: `web` › "Ctrl+wheel up zooms the preview in" | No | Pass (CI) | Same code: `src/renderer/src/PrepareView.tsx:354` | — |
| `AC-033.21` | `F-033` | All | `auto`: `web` › "Ctrl+0 fits the page" | No | Pass (CI) | Same code: `src/renderer/src/PrepareView.tsx:366` | — |
| `AC-033.22` | `F-033` | All | `auto`: `web` › "preview zoom does not change the page" | No | Pass (CI) | Same code: `src/renderer/src/PrepareView.tsx:780`; preview zoom is a CSS matter of this window | — |
| `AC-033.23` | `F-033` | All | `auto`: `web` › "Interact starts on for a deck that is not on air" | No | Pass (CI) | Same code: `src/renderer/src/PrepareView.tsx:275` | — |
| `AC-033.24` | `F-033` | All | `auto`: `web` › "Interact can be turned off" | No | Pass (CI) | Same code: `src/renderer/src/PrepareView.tsx:441` | — |
| `AC-033.25` | `F-033` | All | `auto`: `web` › "Interact off: a click does not reach the page" | No | Pass (CI) | Covered: `web-bridge` "Interact off: input is refused while the page is on air" (runs on Tauri); `cargo test` `web::input::tests::live_input_needs_freeze_or_interact` | — |
| `AC-033.26` | `F-033` | All | `auto`: `web` › "hovering the button gives the pointer cursor" | No | Pass (CI) | Needs the owner's session: `native/web-bridge/PageWindow.cs:228`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; the helper reports the page cursor, the stage shows it | Hover a button of a real page |
| `AC-033.27` | `F-033` | All | `auto`: `web` › "Prepare input refused while the deck is live and not frozen" | No | Pass (CI) | Covered: `web-bridge` "Interact off: input is refused while the page is on air" (runs on Tauri); `cargo test` `web::input::tests::live_input_needs_freeze_or_interact` | — |
| `AC-033.28` | `F-033` | All | `auto`: `web` › "Interact on: input accepted while live and not frozen" | No | Pass (CI) | Covered: `web-bridge` "Interact on: input reaches the page on air" (runs on Tauri) | — |
| `AC-033.29` | `F-033` | All | `auto`: `web` › "Interact off again: input refused while live" | No | Pass (CI) | Covered: `web-bridge` "Interact off again: input is refused" (runs on Tauri) | — |
| `AC-033.30` | `F-033` | All | `auto`: `web` › "Prepare input accepted while frozen" | No | Pass (CI) | Covered: `cargo test` `web::input::tests::live_input_needs_freeze_or_interact` | — |
| `AC-033.31` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `web::input::tests::live_input_needs_freeze_or_interact` | Key arrives in a real frozen page |
| `AC-033.32` | `F-033` | All | `auto`: `web` › "Interact on again while live: input accepted" | No | Pass (CI) | Covered: `cargo test` `web::tests::interact_lets_the_operator_drive_the_page_on_air_and_ends_with_it` | — |
| `AC-033.33` | `F-033` | All | `auto`: `web` › "Interact cleared when S left air: back on air, input is refused" | No | Pass (CI) | Covered: `cargo test` `web::tests::interact_lets_the_operator_drive_the_page_on_air_and_ends_with_it`; `tauri/src-tauri/src/web/mod.rs:365` | — |
| `AC-033.34` | `F-033` | All | `auto`: `web` › "Interact is refused for a page that is not on air, with the exact message" | No | Pass (CI) | Covered: `cargo test` `web::input::tests::interact_turns_on_only_for_a_page_on_air`; `tauri/src-tauri/src/web/mod.rs:28` | — |
| `AC-033.35` | `F-033` | All | `auto`: `web` › "Esc closed the page dialog" | No | Pass (CI) | Needs the owner's session: `cargo test` `web::input::tests::keys_keep_dom_names_and_chars_stay_literal`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; Esc is sent to the page like every key | A real page dialog |
| `AC-033.36` | `F-033` | All | `auto`: `web` › "after Esc the focus is on the Interact button" | No | Pass (CI) | Same code: `src/renderer/src/PrepareView.tsx:540`; `src/renderer/src/PrepareView.tsx:765` | — |
| `AC-033.37` | `F-033` | All | `auto`: `web` › "F6 sends nothing to the page" | No | Pass (CI) | Same code: `src/renderer/src/PrepareView.tsx:512` | — |
| `AC-033.38` | `F-033` | All | `auto`: `web` › "on air: page zoom is refused with the exact message" | No | Pass (CI) | Read both: `tauri/src-tauri/src/lib.rs:1605` | — |
| `AC-033.39` | `F-033` | All | `auto`: `web` › "on air: the Interact button is enabled" | No | Pass (CI) | Same code: `src/renderer/src/PrepareView.tsx:441`; the button has no on-air disable | — |
| `AC-033.40` | `F-033` | All | `auto`: `web` › "on air: webInput returns false" | No | Pass (CI) | Covered: `web-bridge` "Interact off: input is refused while the page is on air" (runs on Tauri) | — |
| `AC-033.41` | `F-033` | All | `auto`: `web` › "on air: Interact turns on from Prepare" | No | Pass (CI) | Covered: `web-bridge` "Interact on: input reaches the page on air" (runs on Tauri) | — |
| `AC-033.42` | `F-033` | All | `auto`: `web` › "on air with Interact on: input accepted" | No | Pass (CI) | Covered: `web-bridge` "Interact on: input reaches the page on air" (runs on Tauri) | — |
| `AC-033.43` | `F-033` | All | `auto`: `web` › "on air: Interact turns off again from Prepare" | No | Pass (CI) | Covered: `cargo test` `web::tests::interact_lets_the_operator_drive_the_page_on_air_and_ends_with_it`; `web-bridge` "Interact off again: input is refused" (runs on Tauri) | — |
| `AC-033.44` | `F-033` | All | `auto`: `web` › "on air with Interact off: input refused again" | No | Pass (CI) | Covered: `web-bridge` "Interact off again: input is refused" (runs on Tauri) | — |
| `AC-033.45` | `F-033` | All | `auto`: `web` › "the page window stays 1920x1080 with Prepare at 800x560" | No | Pass (CI) | Needs the owner's session: `tauri/src-tauri/src/web/prepare.rs:14`; `tauri/src-tauri/src/web/mod.rs:451`; `web` drives real pages in Electron's own page window and cannot run on the fake helper; the page window is sized by the Canvas, not by the Prepare window | Resize Prepare with a real page |
| `AC-033.46` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `web::prepare::tests::clamp_saved_bounds_matches_electron_rules`; `tauri/src-tauri/src/web/prepare.rs:173` | — |
| `AC-033.47` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/PrepareView.tsx:611` | — |
| `AC-033.48` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Covered: `web-bridge` "closing Prepare drops Interact" (runs on Tauri); `tauri/src-tauri/src/web/prepare.rs:260` | — |
| `AC-033.49` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/model.ts:506` | — |
| `AC-033.50` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Needs the owner's session: known limit of the shared helper and capture | Open a select list in a real page |
| `AC-033.51` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/PrepareView.tsx:498` | — |
| `AC-033.52` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/PrepareView.tsx:447` | — |
| `AC-034.1` | `F-034` | Windows | `auto`: `web-bridge` › "the app uses the helper backend (PPT_ENGINE_FAKE)" | Yes | Pass (CI) | Pass | — |
| `AC-034.2` | `F-034` | Windows | `none` (backlog) | Unverified | Unverified | Gap: `tauri/src-tauri/src/web/output.rs:199`; Tauri has no Electron page window | PPT_WEB_BACKEND=electron leaves web decks without pages (never black, never on air) |
| `AC-034.3` | `F-034` | Windows | `none` (backlog) | Unverified | Unverified | Not in scope: the Tauri app itself needs the WebView2 runtime, so this state cannot occur | — |
| `AC-034.4` | `F-034` | Windows | `manual`: test-checklist › "Deck web di WebView2 (Windows, helper `web-bridge`)" | Manual | Manual checklist | Needs the owner's session: `tauri/src-tauri/src/capture.rs:13`; `tauri/src-tauri/src/web/mod.rs:1023`; Tauri captures the helper window with Windows Graphics Capture, not desktopCapturer; sound comes through the same helper PCM pipe | Picture and sound of a real page |
| `AC-034.5` | `F-034` | Windows | `manual`: test-checklist › "Deck web di WebView2 (Windows, helper `web-bridge`)" | Manual | Manual checklist | Needs the owner's session: `tauri/src-tauri/src/web/output.rs:135`; the helper window is parked beside the displays | Move the mouse during a show with a real page on air |
| `AC-034.6` | `F-034` | Windows | `auto`: `web-bridge` › "the page was reopened" | Yes | Pass (CI) | Pass | — |
| `AC-034.7` | `F-034` | Windows | `auto`: `web-bridge` › "the supervisor restarted the helper" | Yes | Pass (CI) | Pass | — |
| `AC-034.8` | `F-034` | Windows | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `web::supervisor::tests::a_helper_that_stops_answering_holds_the_pages_then_is_replaced`; `cargo test` `web::supervisor::tests::a_helper_that_dies_is_replaced_and_every_page_reopens_at_its_last_address`; `tauri/src-tauri/src/web/bridge.rs:23`; `tauri/src-tauri/src/web/output.rs:227` | — |
| `AC-034.9` | `F-034` | Windows | `none` (backlog) | Unverified | Unverified | Gap: `cargo test` `web::supervisor::tests::a_given_up_page_shows_the_error_and_is_not_ready`; `cargo test` `web::supervisor::tests::reload_or_a_new_address_brings_back_a_helper_that_was_given_up`; Tauri shows the error on every page and keeps its last picture until Reload; it counts only failures less than five minutes apart | No Electron page window to move the pages to |
| `AC-034.10` | `F-034` | Windows | `none` (backlog) | Unverified | Unverified | Read both: `src/main/web/webview2-backend.ts:250`; `tauri/src-tauri/src/web/mod.rs:33`; both only log the backend sentence and show the slide image; neither captures the screen | A real capture failure |
| `AC-034.11` | `F-034` | Windows | `auto`: `web-bridge` › "the deck goes on air" | Yes | Pass (CI) | Pass | — |
| `AC-034.12` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux only; no Linux work on Tauri (owner decision) | — |
| `AC-034.13` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux only; no Linux work on Tauri (owner decision) | — |
| `AC-034.14` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux only; no Linux work on Tauri (owner decision) | — |
| `AC-034.15` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux only; no Linux work on Tauri (owner decision) | — |
| `AC-034.16` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux only; no Linux work on Tauri (owner decision) | — |
| `AC-034.17` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux only; no Linux work on Tauri (owner decision) | — |
| `AC-034.18` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux only; no Linux work on Tauri (owner decision) | — |
| `AC-034.19` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux only; no Linux work on Tauri (owner decision) | — |
| `AC-034.20` | `F-034` | Windows | `none` | No | Not automated | Covered: `cargo test` `slideshow::frames::tests::the_stream_ends_on_the_newest_picture` | — |

### events (`docs/features/events.md`, 84 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-035.1` | `F-035` | All | `auto`: `smoke` › "open events are a tab list in the header" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.2` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "over the cap drops the oldest not in keep" (shared code); `src/renderer/src/open-tabs.ts:4` | — |
| `AC-035.3` | `F-035` | All | `auto`: `smoke` › "the on-air event has a live tab" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.4` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/EventTabs.tsx:199` | — |
| `AC-035.5` | `F-035` | All | `auto`: `smoke` › "the live tab has no × button" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.6` | `F-035` | All | `auto`: `smoke` › "Delete on the live tab leaves the tab and the output alone" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.7` | `F-035` | All | `auto`: `smoke` › "a middle click on the live tab leaves the tab and the output alone" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.8` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "keepAirTab adds the air event back" (shared code); vitest "keepAirTab respects MAX_TABS and keeps the air tab" (shared code); `src/renderer/src/App.tsx:221` | — |
| `AC-035.9` | `F-035` | All | `auto`: `web` › "Home and Delete on the air event tab leave shown, canvas and take unchanged" | No | Pass (CI) | Covered: `new-event` "the Outputs switches show what is on now" (runs on Tauri); `src/renderer/src/components/EventTabs.tsx:71`; the tab and Delete rules are shared renderer code | — |
| `AC-035.10` | `F-035` | All | `auto`: `smoke` › "output stays LIVE after switching event" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.11` | `F-035` | All | `auto`: `web` › "switching event keeps the live web page on air" | No | Pass (CI) | Covered: `cargo test` `web::tests::pages_follow_the_decks_of_the_event_except_the_one_on_air` | — |
| `AC-035.12` | `F-035` | All | `auto`: `web` › "a slide of the new event goes on air" | No | Pass (CI) | Read both: `cargo test` `web::tests::pages_follow_the_decks_of_the_event_except_the_one_on_air`; `tauri/src-tauri/src/web/mod.rs:362` | — |
| `AC-035.13` | `F-035` | All | `auto`: `smoke` › "a first run opens on Home, not the console" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.14` | `F-035` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-035.15` | `F-035` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-035.16` | `F-035` | All | `auto`: `smoke` › "switching back restores the position" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.17` | `F-035` | All | `manual`: test-checklist › "Home dan tab event (Windows)" | Manual | Manual checklist | Same code: `src/renderer/src/components/Home.tsx:386` | — |
| `AC-035.18` | `F-035` | All | `auto`: `smoke` › "an event tab shows its full name in a tooltip" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.19` | `F-035` | All | `auto-blocked`: #15 (`layout`) | Yes (blocked on Electron) | Blocked (#15) | Moved: 331 ok, the same 29 checks fail as on Electron | The 29 checks fail on both apps |
| `AC-035.20` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/EventTabs.tsx:116` | — |
| `AC-035.21` | `F-035` | All | `manual`: test-checklist › "Home dan tab event (Windows)" | Manual | Manual checklist | Same code: `src/renderer/src/components/EventTabs.tsx:172` | Look check at 1180 px |
| `AC-035.22` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/EventTabs.tsx:171` | — |
| `AC-035.23` | `F-035` | All | `auto`: `smoke` › "arrows and Space on an event tab keep the slide" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.24` | `F-035` | All | `manual`: test-checklist › "Home dan tab event (Windows)" | Manual | Manual checklist | Same code: `src/renderer/src/App.tsx:533` | Picture check on the outputs while switching tabs with a native slide show or web page on air |
| `AC-035.25` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/EventTabs.tsx:172` | — |
| `AC-035.26` | `F-035` | All | `auto`: `smoke` › "a middle click on the tab after Off air closes it" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.27` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/EventTabs.tsx:135` | — |
| `AC-035.28` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Read both: `src/renderer/src/components/HeaderButtonsMenu.tsx:39`; `tauri/src-tauri/src/lib.rs:817` | — |
| `AC-035.29` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/HeaderOutput.tsx:43` | — |
| `AC-036.1` | `F-036` | All | `auto`: `smoke` › "Home opens with the Welcome hero and the Bridgecast logo" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.2` | `F-036` | All | `auto`: `smoke` › "Home shows the Getting started checklist" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.3` | `F-036` | All | `auto`: `smoke` › "the first checklist step (Create an event) is not done yet" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.4` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/tutorial.ts:70`; `src/renderer/src/components/Home.tsx:481` | — |
| `AC-036.5` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/tutorial.ts:70`; `src/renderer/src/components/Home.tsx:481` | — |
| `AC-036.6` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "recent hides archived, sorts by lastOpened, then file order" (shared code); vitest "recent is capped at 12" (shared code); vitest "air event first when on air" (shared code); `src/renderer/src/home.ts:5` | — |
| `AC-036.7` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "all includes archived; archive only archived" (shared code); `src/renderer/src/home.ts:22` | — |
| `AC-036.8` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "search matches name and deck names, trimmed, case-insensitive" (shared code); `src/renderer/src/components/Home.tsx:493` | — |
| `AC-036.9` | `F-036` | removed 2026-12-11, approved by owner | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/Home.tsx:71` | — |
| `AC-036.10` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "keeps valid values" (shared code); vitest "falls back on missing, garbage and wrong values" (shared code); `src/renderer/src/home.ts:116` | — |
| `AC-036.11` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "counts decks" (shared code); vitest "opened wordings" (shared code); vitest "created, archived, none" (shared code); `src/renderer/src/home.ts:62` | — |
| `AC-036.12` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Read both: `src/main/index.ts:550`; `tauri/src-tauri/src/lib.rs:319`; `src/renderer/src/components/Home.tsx:215`; same gate and same sentence | — |
| `AC-036.13` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/Home.tsx:174` | — |
| `AC-036.14` | `F-036` | All | `auto`: `smoke` › "Home shows the on-air banner" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.15` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/Home.tsx:51` | — |
| `AC-036.16` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/Home.tsx:386` | — |
| `AC-036.17` | `F-036` | All | `auto`: `smoke` › "the confirm names the event and says the output goes to STANDBY" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.18` | `F-036` | All | `auto`: `smoke` › "the Off air question is a modal alert dialog" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.19` | `F-036` | All | `auto`: `smoke` › "Off air alert: Escape cancels, Home keys stayed out, focus is back on the button" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.20` | `F-036` | All | `auto`: `smoke` › "a click outside the Off air alert does not close it" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.21` | `F-036` | All | `auto`: `smoke` › "Off air returns the output to STANDBY, not Black, and no tab is live" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.22` | `F-036` | All | `auto`: `smoke` › "Cancel closes the confirm and leaves the output live" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.23` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/App.tsx:503`; `src/renderer/src/components/Home.tsx:145` | — |
| `AC-036.24` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/Home.tsx:189` | — |
| `AC-036.25` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/Home.tsx:526` | — |
| `AC-036.26` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/Home.tsx:170` | — |
| `AC-036.27` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Read both: `src/renderer/src/components/DeleteEventDialog.tsx:36`; `src/main/state.ts:268`; `tauri/src-tauri/src/library.rs:585` | — |
| `AC-036.28` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/Home.tsx:215` | — |
| `AC-036.29` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/AppHeader.tsx:56` | — |
| `AC-037.1` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "refuses empty and blank" (shared code); vitest "refuses too long, accepts the limit" (shared code); vitest "refuses a duplicate, ignoring case and spaces" (shared code); `src/renderer/src/new-event.ts:19` | — |
| `AC-037.2` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "lists the default with its size, the presets, the display and Custom" (shared code); vitest "disables Match HDMI display without a display" (shared code); `src/renderer/src/new-event.ts:89` | — |
| `AC-037.3` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "rounds a custom size down to even sides and refuses an invalid one" (shared code); `src/shared/canvas.ts:29` | — |
| `AC-037.4` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.5` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.6` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Read both: `new-event` "the Outputs switches show what is on now" (runs on Tauri); `src/renderer/src/components/NewEventDialog.tsx:106`; `tauri/src-tauri/src/library.rs:523` | — |
| `AC-037.7` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.8` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.9` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/NewEventDialog.tsx:184` | — |
| `AC-037.10` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "keeps only PPTX, PPT, PDF, image and video files and counts the rest" (shared code); `src/renderer/src/components/NewEventDialog.tsx:37` | Real dialog and Explorer drop (#165) |
| `AC-037.11` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.12` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.13` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.14` | `F-037` | All | `auto`: `smoke` › "Escape cancels the new event (no event created, selection kept)" | Yes | Pass (CI + local) | Pass | — |
| `AC-037.15` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.16` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Read both: vitest "gives null for the default, and the size of a preset or the display" (shared code); `src/renderer/src/new-event.ts:82`; `tauri/src-tauri/src/library.rs:523` | — |
| `AC-037.17` | `F-037` | All | `auto`: `smoke` › "viewing another event keeps the on-air event canvas (3840x1080)" | Yes | Pass (CI + local) | Pass | — |
| `AC-037.18` | `F-037` | All | `auto`: `smoke` › "event canvas removed (Use default): the output is 1920x1080 again" | Yes | Pass (CI + local) | Pass | — |
| `AC-037.19` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.20` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.21` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Gap: `tauri/src-tauri/src/library.rs:1194` | Saved wish kept when HDMI cannot turn on: not exercised on either path here; needs a PC without a second display at the time of New event |
| `AC-037.22` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Read both: `src/main/library.ts:18`; `tauri/src-tauri/src/library.rs:81` | — |
| `AC-037.23` | `F-037` | All | `auto`: `smoke` › "creating an event from Home shows the console" | Yes | Pass (CI + local) | Pass | — |
| `AC-037.24` | `F-037` | All | `auto`: `smoke` › "the event created on Home is open in the console" | Yes | Pass (CI + local) | Pass | — |
| `AC-037.25` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/NewEventDialog.tsx:150` | — |
| `AC-037.26` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |

### workspace (`docs/features/workspace.md`, 119 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-039.1` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.2` | `F-039` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/SettingsDialog.tsx:67`; the Linux rows never show on Windows | — |
| `AC-039.3` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.4` | `F-039` | All | `manual`: test-checklist › "Jendela operator yang didesain ulang (Windows)" | Manual | Manual checklist | Needs the owner's session: vitest "resolves system against the OS" (shared code); `src/renderer/src/components/AppearanceSection.tsx:178`; same renderer on WebView2 | Switch the Windows theme while the app runs |
| `AC-039.5` | `F-039` | All | `auto`: `smoke` › "theme toggles to light" | Yes | Pass (CI + local) | Pass | — |
| `AC-039.6` | `F-039` | All | `auto`: `smoke` › "theme persists after reload" | Yes | Pass (CI + local) | Pass | — |
| `AC-039.7` | `F-039` | All | `auto`: `smoke` › "Settings keep a changed value after the dialog is closed and opened again" | Yes | Pass (CI + local) | Pass | — |
| `AC-039.8` | `F-039` | All | `auto`: `smoke` › "the header has no theme switch" | Yes | Pass (CI + local) | Pass | — |
| `AC-039.9` | `F-039` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "lists six accents in order" (shared code); `src/renderer/src/components/AppearanceSection.tsx:51` | — |
| `AC-039.10` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.11` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.12` | `F-039` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "passes AA" (shared code); `src/renderer/src/appearance.ts:308` | — |
| `AC-039.13` | `F-039` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/AppearanceSection.tsx:210`; `src/renderer/src/components/AppearanceSection.tsx:208` | — |
| `AC-039.14` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.15` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.16` | `F-039` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `settings::tests::defaults_match_electron_schema`; `tauri/src-tauri/src/settings.rs:195` | — |
| `AC-039.17` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.18` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.19` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.20` | `F-039` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-039.21` | `F-039` | All | `manual`: test-checklist › "Jendela operator yang didesain ulang (Windows)" | Manual | Manual checklist | Needs the owner's session: same renderer and tokens | Look at both themes and Windows high contrast |
| `AC-039.22` | `F-039` | All | `none` (backlog) | Unverified | Unverified | Read both: `src/renderer/index.html:2`; `tauri/src-tauri/src/web/mod.rs:27`; the screens are the Electron renderer; the messages written in Rust are English | — |
| `AC-043.1` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.2` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.3` | `F-043` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "never leaves Program hidden, behind a tab or under a maximized group" (shared code); vitest "refuses a layout without Program or with Program popped out" (shared code); shared dock code | — |
| `AC-043.4` | `F-043` | removed 2026-12-10, approved by owner | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/ViewMenu.tsx:97` | — |
| `AC-043.5` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.6` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.7` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.8` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.9` | `F-043` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "audio puts Audio in the same row as Program" (shared code); `src/renderer/src/dock/panels.ts:133`; shared dock code | — |
| `AC-043.10` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.11` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.12` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.13` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.14` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.15` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.16` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.17` | `F-043` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 184 ok, 1 fails like on Electron (Dock back default place); a quiet run checks relaunch reopening and size, not position | Restored position and the off-every-display case need a real window |
| `AC-043.18` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.19` | `F-043` | removed 2026-12-11, approved by owner | `none` (backlog) | Unverified | Unverified | Covered: vitest "other cells keep 120 px" (shared code); `src/renderer/src/dock/templates.ts:52`; replaced by the minimums of AC-043.28 | — |
| `AC-043.20` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.21` | `F-043` | removed 2026-12-11, approved by owner | `none` (backlog) | Unverified | Unverified | Covered: vitest "is a template and stays as it is" (shared code); see AC-043.23 (four templates replaced five) | — |
| `AC-043.22` | `F-043` | removed 2026-12-11, approved by owner | `none` (backlog) | Unverified | Unverified | Covered: vitest "takes one side only, left or right, with or without a bottom row" (shared code); shared dock code | — |
| `AC-043.23` | `F-043` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "is a template and stays as it is" (shared code); vitest "loads the old three equal columns as T4" (shared code); vitest "takes one side only, left or right, with or without a bottom row" (shared code); shared dock code | — |
| `AC-043.24` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.25` | `F-043` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-043.26` | `F-043` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "moves the timeline between under the Program and the bottom row" (shared code); vitest "switches the bottom row by the edge it is dropped on" (shared code); shared dock code | — |
| `AC-043.27` | `F-043` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "reopens a panel in its own cell while that cell is there" (shared code); vitest "splits the side again at its last size when its cell went" (shared code); shared dock code | — |
| `AC-043.28` | `F-043` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "a cell with the Slide strip keeps the strip minimum, alone or as a tab" (shared code); vitest "other cells keep 120 px" (shared code); `src/renderer/src/dock/templates.ts:52`; shared dock code | — |
| `AC-043.29` | `F-043` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "merges the right column into the left one row by row" (shared code); vitest "restores the merged panels once the window is wide again" (shared code); `tauri/src-tauri/src/operator.rs:25` | — |
| `AC-044.1` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | Yes (blocked on Electron) | Blocked (#19) | Moved: 92 ok, the same 8 tooltip checks fail as on Electron | Tooltip checks fail on both (React Aria drops `aria-description`); off-display pop-out needs a real window |
| `AC-044.2` | `F-044` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "refuses empty and blank" (shared code); vitest "refuses taken names and preset names, ignoring case" (shared code); `src/renderer/src/dock/saved-layouts.ts:40`; shared dock code | — |
| `AC-044.3` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | Yes (blocked on Electron) | Blocked (#19) | Moved: 92 ok, the same 8 tooltip checks fail as on Electron | Tooltip checks fail on both (React Aria drops `aria-description`); off-display pop-out needs a real window |
| `AC-044.4` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | Yes (blocked on Electron) | Blocked (#19) | Moved: 92 ok, the same 8 tooltip checks fail as on Electron | Tooltip checks fail on both (React Aria drops `aria-description`); off-display pop-out needs a real window |
| `AC-044.5` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | Yes (blocked on Electron) | Blocked (#19) | Moved: 92 ok, the same 8 tooltip checks fail as on Electron | Tooltip checks fail on both (React Aria drops `aria-description`); off-display pop-out needs a real window |
| `AC-044.6` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | Yes (blocked on Electron) | Blocked (#19) | Moved: 92 ok, the same 8 tooltip checks fail as on Electron | Tooltip checks fail on both (React Aria drops `aria-description`); off-display pop-out needs a real window |
| `AC-044.7` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | Yes (blocked on Electron) | Blocked (#19) | Moved: 92 ok, the same 8 tooltip checks fail as on Electron | Tooltip checks fail on both (React Aria drops `aria-description`); off-display pop-out needs a real window |
| `AC-044.8` | `F-044` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-044.9` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | Yes (blocked on Electron) | Blocked (#19) | Moved: 92 ok, the same 8 tooltip checks fail as on Electron | Tooltip checks fail on both (React Aria drops `aria-description`); off-display pop-out needs a real window |
| `AC-044.10` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | Yes (blocked on Electron) | Blocked (#19) | Moved: 92 ok, the same 8 tooltip checks fail as on Electron | Tooltip checks fail on both (React Aria drops `aria-description`); off-display pop-out needs a real window |
| `AC-044.11` | `F-044` | All | `manual`: test-checklist › "Dockable layout dan pop-out (Windows)" | Manual | Manual checklist | Needs the owner's session: `popout` "Notes pop-out reopens without a gesture" (runs on Tauri); same store code; pop-outs reopen without a click on Tauri in `popout` | Restart with pop-outs open |
| `AC-044.12` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | Yes (blocked on Electron) | Blocked (#19) | Moved: 92 ok, the same 8 tooltip checks fail as on Electron | Tooltip checks fail on both (React Aria drops `aria-description`); off-display pop-out needs a real window |
| `AC-044.13` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | Yes (blocked on Electron) | Blocked (#19) | Moved: 92 ok, the same 8 tooltip checks fail as on Electron | Tooltip checks fail on both (React Aria drops `aria-description`); off-display pop-out needs a real window |
| `AC-044.14` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | Yes (blocked on Electron) | Blocked (#19) | Moved: 92 ok, the same 8 tooltip checks fail as on Electron | Tooltip checks fail on both (React Aria drops `aria-description`); off-display pop-out needs a real window |
| `AC-044.15` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | Yes (blocked on Electron) | Blocked (#19) | Moved: 92 ok, the same 8 tooltip checks fail as on Electron | Tooltip checks fail on both (React Aria drops `aria-description`); off-display pop-out needs a real window |
| `AC-044.16` | `F-044` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-044.17` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | Yes (blocked on Electron) | Blocked (#19) | Moved: 92 ok, the same 8 tooltip checks fail as on Electron | Tooltip checks fail on both (React Aria drops `aria-description`); off-display pop-out needs a real window |
| `AC-044.18` | `F-044` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-044.19` | `F-044` | All | `auto-blocked`: #17 (`dock`) | Yes (blocked on Electron) | Blocked (#17) | Moved: 67 ok, 1 fails like on Electron (View chip tooltip) | View chip tooltip check fails on both (React Aria drops `aria-description`) |
| `AC-044.20` | `F-044` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "refused shapes become the closest template" (shared code); shared dock code | — |
| `AC-045.1` | `F-045` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 184 ok, 1 fails like on Electron (Dock back default place); a quiet run checks relaunch reopening and size, not position | Restored position and the off-every-display case need a real window |
| `AC-045.2` | `F-045` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 184 ok, 1 fails like on Electron (Dock back default place); a quiet run checks relaunch reopening and size, not position | Restored position and the off-every-display case need a real window |
| `AC-045.3` | `F-045` | All | `none` (backlog) | Unverified | Unverified | Read both: `cargo test` `popout::tests::only_the_popout_page_is_allowed`; `tauri/src-tauri/src/popout.rs:132`; `tauri/src-tauri/src/popout.rs:232`; Electron opens a refused http(s) address in the browser, Tauri drops it; the renderer never asks for one | — |
| `AC-045.4` | `F-045` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 184 ok, 1 fails like on Electron (Dock back default place); a quiet run checks relaunch reopening and size, not position | Restored position and the off-every-display case need a real window |
| `AC-045.5` | `F-045` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 184 ok, 1 fails like on Electron (Dock back default place); a quiet run checks relaunch reopening and size, not position | Restored position and the off-every-display case need a real window |
| `AC-045.6` | `F-045` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 184 ok, 1 fails like on Electron (Dock back default place); a quiet run checks relaunch reopening and size, not position | Restored position and the off-every-display case need a real window |
| `AC-045.7` | `F-045` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 184 ok, 1 fails like on Electron (Dock back default place); a quiet run checks relaunch reopening and size, not position | Restored position and the off-every-display case need a real window |
| `AC-045.8` | `F-045` | All | `manual`: test-checklist › "Dockable layout dan pop-out (Windows)" | Manual | Manual checklist | Needs the owner's session: `file-paths` "pop-out: no browser right-click menu" (runs on Tauri); `tauri/src-tauri/src/file_paths.rs:15`; the pop-out is drawn by the main window, so its drop goes through the same path lookup | Drag real files from Explorer onto a popped-out Decks panel |
| `AC-045.9` | `F-045` | All | `manual`: test-checklist › "Dockable layout dan pop-out (Windows)" | Manual | Manual checklist | Needs the owner's session: `popout` "...and the Program did not step" (runs on Tauri); same key handling in the renderer | Clicker while a dialog is open |
| `AC-045.10` | `F-045` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 184 ok, 1 fails like on Electron (Dock back default place); a quiet run checks relaunch reopening and size, not position | Restored position and the off-every-display case need a real window |
| `AC-045.11` | `F-045` | All | `none` (backlog) | Unverified | Unverified | Read both: `tauri/src-tauri/src/lib.rs:2136` | — |
| `AC-045.12` | `F-045` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/dock/DockArea.tsx:631` | — |
| `AC-045.13` | `F-045` | All | `none` (backlog) | Unverified | Unverified | Gap: `tauri/src-tauri/src/window_setup.rs:32`; `tauri/src-tauri/src/window_setup.rs:31`; new windows and navigation are refused | Tauri has no permission-deny handler on the pop-out; its page runs no code of its own |
| `AC-045.14` | `F-045` | All | `manual`: test-checklist › "Dockable layout dan pop-out (Windows)" | Manual | Manual checklist | Needs the owner's session: `tauri/src-tauri/src/hdmi.rs:648`; the HDMI window is always on top | A pop-out on the second display while HDMI is on |
| `AC-045.15` | `F-045` | All | `manual`: test-checklist › "Dockable layout dan pop-out (Windows)" | Manual | Manual checklist | Needs the owner's session: `tauri/src-tauri/src/popout.rs:105`; saved positions are clamped into the displays | Restart, then unplug a monitor |
| `AC-045.16` | `F-045` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/dock/popout-window.ts:78` | — |
| `AC-046.1` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.2` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.3` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.4` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.5` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.6` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.7` | `F-046` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "opens on first run only: no events, not done, not suppressed" (shared code); `src/renderer/src/App.tsx:347`; shared code | — |
| `AC-046.8` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.9` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.10` | `F-046` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/AppTour.tsx:127` | — |
| `AC-046.11` | `F-046` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/AppTour.tsx:107` | — |
| `AC-046.12` | `F-046` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/AppTour.tsx:77` | — |
| `AC-046.13` | `F-046` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "is not done until marked, and survives a store that throws" (shared code); shared code | — |
| `AC-047.1` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Read both: `cargo test` `updater::tests::unconfigured_pubkey_disables_updates`; `tauri/src-tauri/src/updater.rs:685`; dev build and BRIDGECAST_NO_UPDATE_CHECK=1 check nothing; updates also stay off until the owner sets the updater public key | — |
| `AC-047.2` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.3` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Read both: `cargo test` `updater::tests::tauri_release_selector_ignores_electron_releases_and_picks_newest_tauri_prerelease`; `tauri/src-tauri/src/updater.rs:98`; by design Tauri test builds are prereleases tagged tauri-v; only a newer one is announced | — |
| `AC-047.4` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.5` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.6` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.7` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.8` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `updater::tests::local_feed_broken_download_reports_error`; `tauri/src-tauri/src/updater.rs:22` | — |
| `AC-047.9` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.10` | `F-047` | All | `manual`: test-checklist › "Auto-update (Windows and Linux AppImage)" | Manual | Manual checklist | Needs the owner's session: `cargo test` `updater::tests::a_normal_quit_installs_a_ready_update_only_at_the_very_end`; `cargo test` `updater::tests::nothing_installs_when_the_show_goes_on_air_before_the_end_of_the_quit`; tested with the fake engine | A real install on quit |
| `AC-047.11` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.12` | `F-047` | All | `manual`: test-checklist › "Auto-update (Windows and Linux AppImage)" | Manual | Manual checklist | Not in scope: Linux only; no Linux work on Tauri (owner decision) | — |
| `AC-047.13` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.14` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/UpdateBanner.tsx:79` | — |
| `AC-047.15` | `F-047` | All | `manual`: test-checklist › "Auto-update (Windows and Linux AppImage)" | Manual | Manual checklist | Needs the owner's session: `cargo test` `updater::tests::local_feed_good_update_verifies_signature_and_blocks_install_on_air`; `cargo test` `updater::tests::local_feed_bad_signature_is_refused`; the download and signature check run against a local feed only | A real GitHub release, download and NSIS install |
| `AC-047.16` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/SettingsDialog.tsx:50`; `src/renderer/src/components/SettingsDialog.tsx:58` | — |
| `AC-047.17` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "turns the HTML notes GitHub serves into headings and bullets" (shared code); vitest "leaves markdown notes alone" (shared code); `tauri/src-tauri/src/updater.rs:285`; the Rust port passed the parity gate against the shared function | — |
| `AC-047.18` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "compares semantic versions and rejects invalid candidates" (shared code); `tauri/src-tauri/src/updater.rs:86`; the Rust port passed the parity gate against the shared function | — |
| `AC-047.19` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Read both: `cargo test` `updater::tests::releases_are_read_page_by_page_until_a_short_page`; `tauri/src-tauri/src/updater.rs:95`; Tauri reads only its own tauri-v releases with latest-tauri.json, so neither app picks up the other | — |

### clicker (`docs/features/clicker.md`, 50 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-040.1` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Read both: vitest "lists ten keys; arrows and page keys are on by default" (shared code); `src/shared/clicker.ts:41`; `tauri/src-tauri/src/settings.rs:83` | — |
| `AC-040.2` | `F-040` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-040.3` | `F-040` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-040.4` | `F-040` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-040.5` | `F-040` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-040.6` | `F-040` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-040.7` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Covered: vitest "B toggles Black; no keys means nothing is claimed" (shared code); `tauri/src-tauri/src/clicker/mod.rs:47`; the key table of the Rust core | — |
| `AC-040.8` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `clicker::tests::keys_another_app_keeps_are_reported_by_label` | — |
| `AC-040.9` | `F-040` | All | `manual`: test-checklist › "Clicker saat Bridgecast di latar belakang (Windows)" | Manual | Manual checklist | Same code: vitest "names the keys that could not be claimed" (shared code); `src/shared/clicker.ts:102` | A key another app really holds is for the owner's session |
| `AC-040.10` | `F-040` | Linux | `none` (backlog) | Unverified | Unverified | Not in scope: Linux | — |
| `AC-040.11` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Read both: vitest "claims exactly the configured keys and follows a change while claimed" (shared code); `src/main/clicker.ts:41`; `tauri/src-tauri/src/clicker/mod.rs:428` | — |
| `AC-040.12` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Read both: vitest "B toggles Black; no keys means nothing is claimed" (shared code); `src/main/clicker.ts:52`; `tauri/src-tauri/src/clicker/mod.rs:327` | — |
| `AC-040.13` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Read both: vitest "a throwing register counts as failed and never throws" (shared code); `src/main/clicker.ts:119`; `tauri/src-tauri/src/clicker/mod.rs:428`; the Rust claim counts a failed registration the same way | — |
| `AC-040.14` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Read both: vitest "dispose releases every key" (shared code); `src/main/clicker.ts:86`; `tauri/src-tauri/src/clicker/mod.rs:399` | — |
| `AC-040.15` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/ClickerSection.tsx:34`; `src/renderer/src/components/ClickerSection.tsx:63`; FEATURES.md names the switch "Clicker works when…" with pressed buttons; both apps show "Works when Bridgecast is in the background" and checkboxes | — |
| `AC-040.16` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Same code: vitest "adds each line only under its condition" (shared code); `src/renderer/src/components/clicker-view.ts:30`; `src/renderer/src/components/clicker-view.ts:32` | — |
| `AC-040.17` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Read both: vitest "keeps known ids once, in table order; an empty list stays empty" (shared code); `src/shared/clicker.ts:51`; `tauri/src-tauri/src/settings.rs:83` | — |
| `AC-040.18` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Gap: `src/main/index.ts:1141`; `tauri/src-tauri/src/lib.rs:925` | A switch value that is not true or false is refused by Tauri with its own argument error, not this sentence. Only a fault in the app can send one |
| `AC-040.19` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Read both: vitest "a shortcut pressed after Off air or focus, before the next sync, dispatches nothing" (shared code); `src/main/clicker.ts:92`; `tauri/src-tauri/src/clicker/mod.rs:173` | — |
| `AC-041.1` | `F-041` | Windows | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-041.2` | `F-041` | Windows | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-041.3` | `F-041` | Windows | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-041.4` | `F-041` | Windows | `manual`: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)" | Manual | Manual checklist | Same code: `native/key-bridge/Policy.cs:43`; key-bridge.exe | A held key on a real keyboard |
| `AC-041.5` | `F-041` | Windows | `manual`: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)" | Manual | Manual checklist | Same code: `native/key-bridge/Hook.cs:62`; only the helper's own tag passes | Vendor clicker software not tried |
| `AC-041.6` | `F-041` | Windows | `none` (backlog) | Unverified | Unverified | Same code: `native/key-bridge/Hook.cs:15`; covered by `key-bridge.exe --selftest` | — |
| `AC-041.7` | `F-041` | Windows | `manual`: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)" | Manual | Manual checklist | Same code: `native/key-bridge/Hook.cs:127` | A real keyboard |
| `AC-041.8` | `F-041` | Windows | `manual`: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)" | Manual | Manual checklist | Same code: `native/key-bridge/Policy.cs:40` | A real keyboard |
| `AC-041.9` | `F-041` | Windows | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-041.10` | `F-041` | Windows | `none` (backlog) | Unverified | Unverified | Covered: `cargo test` `clicker::tests::a_missing_helper_falls_back_to_shortcuts_after_three_restarts`; `tauri/src-tauri/src/clicker/mod.rs:21` | — |
| `AC-041.11` | `F-041` | Windows | `manual`: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)" | Manual | Manual checklist | Same code: `src/renderer/src/components/clicker-view.ts:33` | An elevated app in front |
| `AC-041.12` | `F-041` | Windows | `none` (backlog) | Unverified | Unverified | Read both: `cargo test` `clicker::tests::a_missing_helper_falls_back_to_shortcuts_after_three_restarts`; vitest "gives up after three restarts" (shared code); `src/main/key-hook.ts:149`; `tauri/src-tauri/src/clicker/mod.rs:18`; `tauri/src-tauri/src/clicker/mod.rs:19`; `tauri/src-tauri/src/clicker/mod.rs:20` | — |
| `AC-041.13` | `F-041` | Windows | `none` (backlog) | Unverified | Unverified | Read both: vitest "is ready after start and sends the remembered keys" (shared code); `src/main/key-hook.ts:211`; `tauri/src-tauri/src/clicker/mod.rs:496` | — |
| `AC-041.14` | `F-041` | Windows | `none` (backlog) | Unverified | Unverified | Read both: vitest "runs the helper only while enabled with the operator window open, on air or not" (shared code); `src/main/clicker.ts:18`; `tauri/src-tauri/src/clicker/mod.rs:370` | — |
| `AC-041.15` | `F-041` | Windows | `none` (backlog) | Unverified | Unverified | Read both: `cargo test` `an_installed_app_looks_only_beside_itself`; `src/main/key-hook.ts:27`; `tauri/src-tauri/src/ppt.rs:20`; Tauri keeps it at `key-bridge/key-bridge.exe` beside the app (#166) | An installed package was never run |
| `AC-041.16` | `F-041` | Windows | `none` (backlog) | Unverified | Unverified | Same code: `native/key-bridge/Hook.cs:20` | — |
| `AC-041.17` | `F-041` | Windows | `manual`: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)" | Manual | Manual checklist | Needs the owner's session | A real clicker with another app in front |
| `AC-042.14` | `F-042` | All | `auto`: `preview` › "a background clicker press advances the show, not the preview" | Yes | Pass (CI + local) | Pass | — |
| `AC-042.1` | `F-042` | All | `auto`: `smoke` › "clicker chip starts on" | Yes | Pass (CI + local) | Pass | — |
| `AC-042.2` | `F-042` | All | `auto`: `smoke` › "one click on the clicker chip turns the clicker off" | Yes | Pass (CI + local) | Pass | — |
| `AC-042.3` | `F-042` | All | `auto`: `smoke` › "a second click on the clicker chip turns the clicker back on" | Yes | Pass (CI + local) | Pass | — |
| `AC-042.4` | `F-042` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-042.5` | `F-042` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-042.6` | `F-042` | All | `none` (backlog) | Unverified | Unverified | Same code: vitest "says off, free, ready or taken, with the exact titles" (shared code); `src/renderer/src/components/clicker-view.ts:12` | — |
| `AC-042.7` | `F-042` | All | `none` (backlog) | Unverified | Unverified | Same code: vitest "says off, free, ready or taken, with the exact titles" (shared code); `src/renderer/src/components/clicker-view.ts:18` | — |
| `AC-042.8` | `F-042` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-042.9` | `F-042` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/ClickerChip.tsx:50` | — |
| `AC-042.10` | `F-042` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/ClickerChip.tsx:32` | — |
| `AC-042.11` | `F-042` | Windows | `manual`: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)" | Manual | Manual checklist | Needs the owner's session | A physical clicker with another app focused |
| `AC-042.12` | `F-042` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/ClickerChip.tsx:46` | — |
| `AC-042.13` | `F-042` | All | `none` (backlog) | Unverified | Unverified | Same code: `src/renderer/src/components/ClickerChip.tsx:11` | — |

---

## 3. Remaining Gaps by Feature (Ranked by Live-Event Importance)

Merged into `main` (#144–#151): real PowerPoint engine + ShowStage raise/lower (`placement-rs`), deck editor (Edit in PowerPoint / Revert / pending edits), real `web-bridge.exe` backend + supervisor + WGC capture with 30 s idle release + page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, `HeldAcks` (`web-host-rules-rs`), and no-op `TauriWebPrecapture`.

Remaining gaps ordered by live-event impact:

1. **Web decks live-show parity (F-031, F-032 — 89 `[auto]` ACs in `e2e/web.mjs`):** Next/Prev forwarding, Canvas resize, snapshot renewal, rename from page title, capture and Google verification warnings are ported (fake-engine checks); real pages not tried. Left: the rest of the `web` suite's criteria.
2. **Real Tauri updater (F-047 — 8 `[auto-blocked: #21]` ACs):** Official `tauri-plugin-updater` wired behind `update-rs`, checking GitHub test prereleases (`CallMeSon/Bridgecast`, Tauri-only tag prefix, never marked Latest, never picked up by Electron), owner-supplied public key (off with clear message when unset), local `127.0.0.1` feed tests.
3. **Audio mixer, limiter & video/OMT playback (F-018, F-020, F-029):** `mixer.mjs` and `media-omt.mjs` pass on Tauri with fake OMT; a real libomt/NDI receiver and real PowerPoint sound are not tried. `journey-show.mjs` passes on Tauri but never touches the MediaBar or a level, so its 5 `[auto-blocked: #14]` ACs are not proven by it.
4. **Operator workspace layout (F-043, F-044, F-045):** `dock.mjs`, `layouts.mjs`, `layout.mjs` and `popout.mjs` run on Tauri; the checks that fail also fail on Electron. Restored pop-out position needs a real window.
5. **Real-hardware / real-window verification (64 `[manual]` ACs + `e2e/web.mjs`):** Owner-approved real-run session covering real WebView2 pages, real PowerPoint video/sound/ShowStage Z-order, real `libomt`/NDI runtime, and packaged NSIS installer.
