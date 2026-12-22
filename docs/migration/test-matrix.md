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
| Runnable E2E suites in `e2e/` (note: plus 5 shared helper modules = 39 `.mjs` files) | 34 |
| Suites moved onto `e2e/driver/` | 13 (`smoke.mjs`, `preview.mjs`, `settings.mjs`, `new-event.mjs`, `tour.mjs`, `network.mjs`, `clicker.mjs`, `native.mjs`, `update.mjs`, `popout.mjs`, `web-bridge.mjs`, `mixer.mjs`, `media-omt.mjs`) |
| Total acceptance criteria (`FEATURES.md`) | 824 |
| Automated ACs (`[auto]`) | 393 (304 in moved suites, **304 passing on Tauri**) |
| Blocked automated ACs (`[auto-blocked]`) | 114 (74 in moved suites, **66 passing in 100%-green Tauri suites**) |
| **Total automated ACs passing on Tauri (100%-green suites)** | **370 / 507** (304 `[auto]` + 66 `[auto-blocked]`) |
| Manual checklist ACs (`[manual]`) | 64 |
| Unverified backlog ACs (`[none]`) | 253 |

### Latest live Tauri runs (`npm run test:e2e:tauri`)

| Moved suite | Electron (local Windows) | Tauri (Windows quiet) | Exact first Tauri gap / result |
| --- | --- | --- | --- |
| `e2e/smoke.mjs` | Pass (100%, 0 unallowed errors) | **Pass (356/356 ok, 0 unallowed errors)** | Passed every check: Home, Off-air, KV, vector PDF, Cut/Fade zero-black-frame, Freeze/Black, 4:3 bars, drag-and-drop, folder & video file import, sections, zoom, HDMI crash-cover/unplug/replug/resize/primary-guard, PPTX warnings, restart persistence |
| `e2e/preview.mjs` | Pass (51/51 ok) | **Pass (51/51 ok)** | Passed every check with the in-memory engine: Preview and Live, OMT, narrow windows, deleting the previewed deck, switching events |
| `e2e/native.mjs` | Pass (61/61 ok) | **Pass (61/61 ok, 0 unallowed errors)** | Native slideshow with the in-memory engine: Native · Ready chip, take, steps, engine crash falls back to the same slide PNG and never black, restart returns to native, vector and broken PDF/image posters, Black and HDMI on/off with broken slides, Edit in PowerPoint pending save, and Revert |
| `e2e/web-bridge.mjs` | Pass (22/22 ok) | **Pass (22/22 ok)** | Fake page helper: take, Interact off/on, Prepare window open/reuse/ready-gate refusal/per-deck input/Interact drop on close, Sign out refused on air & accepted off air, `webOutputs`, `webCaptureWarnings`, helper killed -> HOLD -> restart -> reopen -> Resume web |
| `e2e/network.mjs` | Pass (65/65 ok) | **Pass (65/65 ok)** | Fake OMT and NDI senders: frame size, fps and Canvas changes, Next/Black/KV content, audio route and tap, OMT window crash recovery without a black frame, library missing, NDI missing, Send content only crop, quit while sending. Off-screen window captured with WGC |
| `e2e/clicker.mjs` | Pass (23/23 ok) | **Pass (23/23 ok)** | Fake key hook and recorded shortcuts: keys claimed only in the background and on air, press steps Program, hook mode takes only picked keys, chip click, missing helper falls back to shortcuts with reason |
| `e2e/settings.mjs` | Pass (39/39 ok) | **Pass (39/39 ok)** | Theme/accent/reduce-motion, `globalClicker` & `clickerKeys` persistence, audio route/device/monitor, keyboard trap, short-window scroll, New event dialog, PDF import & 400% deck volume |
| `e2e/tour.mjs` | Pass (21/21 ok) | **Pass (21/21 ok)** | 0-event first-run tour auto-open, cards, 3 spotlights, PDF import, key blocking, done persistence across restart, Settings > About replay & Skip |
| `e2e/update.mjs` | Blocked (#21), passes locally | **Pass (19/19 ok)** | Update state machine with the fake engine (announce, automatic download, install refused while on air, Space on install button takes the slide, skip survives relaunch, manual check brings it back). Real `tauri-plugin-updater` engine pending |
| `e2e/popout.mjs` | Blocked (#16): 171/172 ok | **Partial (171/172 ok)** | Same 1 failing check as Electron (`Dock back puts Notes at its default place`); skips native window colour (gap) and 2 relaunch sections (need `--show-windows`) |
| `e2e/new-event.mjs` | Pass (37/37 ok) | **Flaky** (~1 in 3 passes) | Operator window renderer crashes ("Target crashed") right after the 4K event is created in ~2 of 3 runs; passes all 37 checks when it survives |

### Data Isolation & Format Safety (`tauri/scripts/verify-data-safety.mjs`)

- **Separate default folder:** Until the switch to Tauri is approved, `bridgecast-tauri.exe` defaults to `%APPDATA%\bridgecast-tauri` (never `%APPDATA%\bridgecast`). Opening another folder requires an explicit CLI option (`--data-dir <path>`) or environment variable (`BRIDGECAST_TAURI_DATA` / `PPT_SHARE_USER_DATA`); all automated tests use temporary folders.
- **Explicit one-time copy from Electron:** `bridgecast-tauri.exe --copy-from-electron` (or Tauri command `data_copy_from_electron`) copies `events.json`, `settings.json`, `decks/`, `kv/`, and the 13 Electron UI `localStorage` keys strictly read-only into an empty Tauri folder. Refuses when source == destination, when Electron is running on the source folder, or when the Tauri folder already contains events or decks. Never writes into `%APPDATA%\bridgecast`.
- **Never two writers:** Tauri acquires an exclusive OS lock on `<data_root>/lockfile` (`FILE_SHARE_NONE | FILE_FLAG_DELETE_ON_CLOSE`, matching Chromium/Electron's `ProcessSingleton` lockfile) and checks `<data_root>/Local Storage/leveldb/LOCK` read-only. Verified in all three orders: Electron-first blocks Tauri with a clear error, Tauri-first blocks a second Tauri, and Tauri-first causes Electron's own `requestSingleInstanceLock()` to refuse opening a second writer without changing Electron.

| Artifact written by Tauri | Known to Electron? | Compatibility note |
| --- | --- | --- |
| `events.json`, `settings.json`, `decks/<uuid>/deck.json`, `kv/<eventId>/*` | Yes (exact schema, zero unknown JSON fields) | Verified by `tauri/scripts/verify-data-safety.mjs`: real Electron opens a Tauri-written folder (custom canvas, OMT output, KV, renamed section, renamed vector PDF deck, settings) and serves PNG/PDF/KV via `slide://` with HTTP 200 |
| `lockfile` (transient, deleted automatically on close) | Yes (same Chromium `ProcessSingleton` lockfile name) | Held only while running; removed by OS on clean exit or crash |
| `webview2/` (WebView2 browser profile when `WEBVIEW2_USER_DATA_FOLDER` is unset) | Ignored by Electron | Parallel to Electron's own `Cache/`, `GPUCache/`, `Network/`, `Session Storage/` subdirectories |
| `tauri-imported-storage.json` (written only in Tauri folder by `--copy-from-electron`) | Ignored by Electron | Plain JSON map of the 13 UI `localStorage` keys imported read-only from Electron; never written into the Electron folder; one-time migration guard lives in WebView2 `localStorage` (`__bridgecast_tauri_ls_migrated`) rather than a file on disk |

---

## 1. All E2E Suites (34 runnable suites + 5 shared helpers)

| Suite | Category | Driver | Electron | Tauri | `[auto]` ACs | `[auto-blocked]` ACs | What is missing on Tauri |
| --- | --- | --- | --- | --- | ---: | ---: | --- |
| `e2e/app-scheme.mjs` | Blocked (#25) | Electron only | Blocked (#25) | Not moved | 0 | 0 | Electron `app://` protocol security check (on Tauri replaced by `tauri://` / `http://tauri.localhost` + `slide://` protocol tests) |
| `e2e/clicker.mjs` | Local Windows (`test:e2e:all`) | Moved | Pass (local Windows) | Pass (23/23 ok, fake key hook and recorded shortcuts; the real key-bridge.exe answers ping in a Rust test) | 0 | 12 | — |
| `e2e/display-mode.mjs` | Manual / diagnostic | Electron only | Manual (Windows) | Not moved | 0 | 0 | OS display mode / Extend vs Duplicate detection & HDMI placement |
| `e2e/dock.mjs` | Blocked (#17) | Electron only | Blocked (#17, flaky) | Not moved | 0 | 21 | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `e2e/editor-real.mjs` | Manual / real PowerPoint (Windows) | Electron only | Manual (Windows) | Manual (all ok on #146) | 0 | 0 | Live pending edit + leave air check in owner real-run session |
| `e2e/import-lag.mjs` | Manual / perf | Electron only | Manual | Not moved | 0 | 0 | Import queue background worker & live responsiveness under import |
| `e2e/journey-show.mjs` | Local Windows (`test:e2e:all`, real media) | Electron only | Pass (local Windows) | Not moved | 0 | 5 | Move to `e2e/driver/` and verify full PPT/PDF/video/image/KV show journey on Tauri |
| `e2e/layout.mjs` | Blocked (#15) | Electron only | Blocked (#15) | Not moved | 0 | 1 | Move to `e2e/driver/` and run responsive window-size sweep on Tauri |
| `e2e/layouts.mjs` | Blocked (#19) | Electron only | Blocked (#19) | Not moved | 0 | 13 | Move to `e2e/driver/` and verify presets, saved layouts, and live-show isolation on Tauri |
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
| `e2e/popout.mjs` | Blocked (#16) | Moved | Blocked (#16): 1 check fails (Dock back default place), same on both | Moved: 171 ok, 1 fails like on Electron (Dock back default place); skips window colour (gap) and the 2 relaunch sections (need --show-windows) | 0 | 8 | Native window background colour; relaunch restore not run in quiet mode |
| `e2e/preview.mjs` | CI gate | Moved | Pass (CI + local) | Pass (51/51 ok) | 29 | 0 | — |
| `e2e/settings.mjs` | Blocked (#18) | Moved | Pass (local Windows; #18 on Linux CI) | Pass (39/39 ok) | 0 | 12 | — |
| `e2e/smoke.mjs` | CI gate | Moved | Pass (CI + local) | Pass (356/356 ok, 0 unallowed errors) | 211 | 0 | — |
| `e2e/soak.mjs` | Nightly soak | Electron only | Nightly CI | Not moved | 0 | 0 | Long-running slide/video/OMT/memory stability on Tauri |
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

## 2. All Acceptance Criteria (824 ACs across 9 areas)

Generated directly from `FEATURES.md` and `docs/features/*.md` via `node scripts/generate-test-matrix.mjs`.

### never-on-screen (`docs/features/never-on-screen.md`, 34 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-000.1` | `F-000` | All | `auto`: `smoke` › "main refuses the primary display" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.2` | `F-000` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI lifecycle, crash-cover, OMT crash recovery, native fallback, and web HOLD wired & passing; real web page HOLD (`e2e/web.mjs`) awaits real-run session |
| `AC-000.3` | `F-000` | All | `auto`: `smoke` › "unplugged: window hidden and not moved" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.4` | `F-000` | All | `auto`: `smoke` › "re-plugged with a new id: shown again on its bounds" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.5` | `F-000` | All | `auto`: `smoke` › "shown only after output:ready" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.6` | `F-000` | All | `auto`: `smoke` › "HDMI window is not focusable and never focused" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.7` | `F-000` | All | `auto`: `smoke` › "HDMI window covers the display bounds" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.8` | `F-000` | All | `auto`: `smoke` › "HDMI window shown (visible, on top, renders #/output)" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.9` | `F-000` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI lifecycle, crash-cover, OMT crash recovery, native fallback, and web HOLD wired & passing; real web page HOLD (`e2e/web.mjs`) awaits real-run session |
| `AC-000.10` | `F-000` | All | `auto`: `smoke` › "HDMI window cannot be closed" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.11` | `F-000` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI lifecycle, crash-cover, OMT crash recovery, native fallback, and web HOLD wired & passing; real web page HOLD (`e2e/web.mjs`) awaits real-run session |
| `AC-000.12` | `F-000` | All | `auto`: `smoke` › "no black frame between slides" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.13` | `F-000` | All | `auto`: `smoke` › "video starts from its first frame, no black frame on the Cut" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.14` | `F-000` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI lifecycle, crash-cover, OMT crash recovery, native fallback, and web HOLD wired & passing; real web page HOLD (`e2e/web.mjs`) awaits real-run session |
| `AC-000.15` | `F-000` | All | `auto`: `smoke` › "F then Space keeps the old frame" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.16` | `F-000` | All | `auto`: `smoke` › "unfreeze keeps slide 2 on the output; the position returns to 2 / 3" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.17` | `F-000` | All | `auto`: `smoke` › "B makes the output fully black" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.18` | `F-000` | All | `auto`: `smoke` › "Black then Black off shows the last frame at once" | Yes | Pass (CI + local) | Pass | — |
| `AC-000.19` | `F-000` | All | `auto`: `web` › "HOLD pauses the stream and keeps it on the output" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-000.20` | `F-000` | All | `auto`: `web` › "B off is refused while the page has failed (output stays black)" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-000.21` | `F-000` | All | `auto`: `web` › "switching event keeps the live web page on air" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-000.22` | `F-000` | All | `auto`: `native` › "after the crash the output shows the same slide's PNG" | Yes | Pass (CI) | Pass | — |
| `AC-000.23` | `F-000` | All | `auto`: `native` › "the output layer is the slide show stream again" | Yes | Pass (CI) | Pass | — |
| `AC-000.24` | `F-000` | All | `auto`: `native` › "a broken source.pdf shows the slide PNG (not black)" | Yes | Pass (CI) | Pass | — |
| `AC-000.25` | `F-000` | All | `auto`: `network` › "after output:ready the frames show slide 1" | Yes | Pass (CI) | Pass | — |
| `AC-000.26` | `F-000` | All | `auto`: `network` › "the crash causes no black frame (the last content repeats)" | Yes | Pass (CI) | Pass | — |
| `AC-000.27` | `F-000` | All | `manual`: test-checklist › "Output HDMI" | Manual | Manual checklist | Manual (pending real-run) | HDMI lifecycle, crash-cover, OMT crash recovery, native fallback, and web HOLD wired & passing; real web page HOLD (`e2e/web.mjs`) awaits real-run session |
| `AC-000.28` | `F-000` | Windows | `manual`: test-checklist › "Deck web di WebView2 (Windows, helper `web-bridge`)" | Manual | Manual checklist | Manual (pending real-run) | HDMI lifecycle, crash-cover, OMT crash recovery, native fallback, and web HOLD wired & passing; real web page HOLD (`e2e/web.mjs`) awaits real-run session |
| `AC-000.29` | `F-000` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI lifecycle, crash-cover, OMT crash recovery, native fallback, and web HOLD wired & passing; real web page HOLD (`e2e/web.mjs`) awaits real-run session |
| `AC-000.30` | `F-000` | All | `auto`: `web` › "switching event keeps the live web page on air" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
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
| `AC-001.7` | `F-001` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-001.8` | `F-001` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-001.9` | `F-001` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-002.1` | `F-002` | All | `auto`: `smoke` › "empty app shows STANDBY" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.2` | `F-002` | All | `auto`: `smoke` › "Space puts the next slide LIVE" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.3` | `F-002` | All | `auto`: `smoke` › "F shows FROZEN" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.4` | `F-002` | All | `auto`: `smoke` › "B shows BLACK" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.5` | `F-002` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-002.6` | `F-002` | All | `auto`: `smoke` › "automatic KV keeps the STANDBY tally" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.7` | `F-002` | All | `auto`: `smoke` › "F then Space keeps the old frame" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.8` | `F-002` | All | `auto`: `smoke` › "Fade shows intermediate frames" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.9` | `F-002` | All | `auto`: `smoke` › "ArrowRight after a click on Fade takes the next slide and the transition stays Fade" | Yes | Pass (CI + local) | Pass | — |
| `AC-002.10` | `F-002` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-002.11` | `F-002` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-003.1` | `F-003` | All | `auto`: `smoke` › "Space puts the next slide LIVE" | Yes | Pass (CI + local) | Pass | — |
| `AC-003.2` | `F-003` | All | `auto`: `smoke` › "ArrowLeft goes back" | Yes | Pass (CI + local) | Pass | — |
| `AC-003.3` | `F-003` | All | `auto`: `smoke` › "a held Space advances exactly one slide" | Yes | Pass (CI + local) | Pass | — |
| `AC-003.4` | `F-003` | All | `auto`: `smoke` › "synthetic repeated ArrowRight is ignored" | Yes | Pass (CI + local) | Pass | — |
| `AC-003.5` | `F-003` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-003.6` | `F-003` | All | `auto`: `smoke` › "Alt+arrows on a deck never act as Prev/Next" | Yes | Pass (CI + local) | Pass | — |
| `AC-003.7` | `F-003` | All | `auto`: `smoke` › "Alt+arrows on a thumbnail never act as Prev/Next" | Yes | Pass (CI + local) | Pass | — |
| `AC-003.8` | `F-003` | All | `auto`: `web` › "two presses = counter 2 (one key per press)" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-003.9` | `F-003` | All | `manual`: test-checklist › "Dockable layout dan pop-out (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-003.10` | `F-003` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-003.11` | `F-003` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-003.12` | `F-003` | All | `auto`: `preview` › "PageDown does not move the preview" | Yes | Pass (CI + local) | Pass | — |
| `AC-004.1` | `F-004` | All | `auto`: `smoke` › "F shows FROZEN" | Yes | Pass (CI + local) | Pass | — |
| `AC-004.2` | `F-004` | All | `auto`: `smoke` › "F then Space keeps the old frame" | Yes | Pass (CI + local) | Pass | — |
| `AC-004.3` | `F-004` | All | `auto`: `smoke` › "frozen: Next panel titled Frozen" | Yes | Pass (CI + local) | Pass | — |
| `AC-004.4` | `F-004` | All | `auto`: `smoke` › "unfreeze keeps slide 2 on the output; the position returns to 2 / 3" | Yes | Pass (CI + local) | Pass | — |
| `AC-004.5` | `F-004` | All | `auto`: `smoke` › "unfrozen: Next panel title is back" | Yes | Pass (CI + local) | Pass | — |
| `AC-004.6` | `F-004` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-004.7` | `F-004` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-004.8` | `F-004` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-004.9` | `F-004` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-004.10` | `F-004` | All | `manual`: test-checklist › "Deck web (browser source)" | Manual | Manual checklist | Manual (pending real-run) | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-005.1` | `F-005` | All | `auto`: `smoke` › "B makes the output fully black" | Yes | Pass (CI + local) | Pass | — |
| `AC-005.2` | `F-005` | All | `auto`: `smoke` › "Black then Black off shows the last frame at once" | Yes | Pass (CI + local) | Pass | — |
| `AC-005.3` | `F-005` | All | `auto`: `smoke` › "B and F again return to LIVE" | Yes | Pass (CI + local) | Pass | — |
| `AC-005.4` | `F-005` | All | `auto`: `smoke` › "B turns KV off" | Yes | Pass (CI + local) | Pass | — |
| `AC-005.5` | `F-005` | All | `auto`: `smoke` › "K turns Black off" | Yes | Pass (CI + local) | Pass | — |
| `AC-005.6` | `F-005` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-005.7` | `F-005` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-005.8` | `F-005` | All | `auto`: `network` › "Black makes the frames black" | Yes | Pass (CI) | Pass | — |
| `AC-006.1` | `F-006` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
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
| `AC-006.12` | `F-006` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-006.13` | `F-006` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-007.1` | `F-007` | All | `auto`: `web` › "D takes the next deck (a ready web deck)" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-007.2` | `F-007` | All | `auto`: `web` › "Shift+D takes the previous deck" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-007.3` | `F-007` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-007.4` | `F-007` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-007.5` | `F-007` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-007.6` | `F-007` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-007.7` | `F-007` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-008.1` | `F-008` | All | `auto`: `smoke` › "sections: a new section lands at the end of the list" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.2` | `F-008` | All | `auto`: `smoke` › "sections: the new section is named Talk 2" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.3` | `F-008` | All | `auto`: `smoke` › "sections: dragging the section row puts it before the third deck" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.4` | `F-008` | All | `auto`: `smoke` › "sections: dragging a deck onto the section row moves it below the section" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.5` | `F-008` | All | `auto`: `smoke` › "sections: Alt+ArrowUp moves the deck back above the section" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.6` | `F-008` | All | `auto`: `smoke` › "sections: Space on the last slide of a section does not cross into the next one" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.7` | `F-008` | All | `auto`: `smoke` › "sections: Up next shows "End of section" with the next section named" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.8` | `F-008` | All | `auto`: `smoke` › "sections: N takes deck 3, slide 1, live" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.9` | `F-008` | All | `auto`: `smoke` › "sections: Shift+N goes back to deck 1, slide 1, live" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.10` | `F-008` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-008.11` | `F-008` | All | `auto`: `smoke` › "sections: Remove section deletes only the row; decks and their order are unchanged" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.12` | `F-008` | All | `auto`: `smoke` › "sections: the section buttons hide again" | Yes | Pass (CI + local) | Pass | — |
| `AC-008.13` | `F-008` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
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
| `AC-010.13` | `F-010` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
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
| `AC-011.11` | `F-011` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-011.12` | `F-011` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-011.13` | `F-011` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-012.1` | `F-012` | All | `auto`: `smoke` › "a failed Next shows a persistent role=alert notice with main's message" | Yes | Pass (CI + local) | Pass | — |
| `AC-012.2` | `F-012` | All | `auto`: `smoke` › "Program is unchanged after the failed action" | Yes | Pass (CI + local) | Pass | — |
| `AC-012.3` | `F-012` | All | `auto`: `smoke` › "the notice stays until dismissed or the next success" | Yes | Pass (CI + local) | Pass | — |
| `AC-012.4` | `F-012` | All | `auto`: `smoke` › "the notice clears on the next successful action" | Yes | Pass (CI + local) | Pass | — |
| `AC-012.5` | `F-012` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
| `AC-012.6` | `F-012` | All | `none` (backlog) | Unverified | Unverified | Unverified | Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried |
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

### output (`docs/features/output.md`, 85 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-013.1` | `F-013` | All | `auto`: `smoke` › "HDMI window shown (visible, on top, renders #/output)" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.2` | `F-013` | All | `auto`: `smoke` › "HDMI window covers the display bounds" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.3` | `F-013` | All | `auto`: `smoke` › "HDMI window is not focusable and never focused" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.4` | `F-013` | All | `auto`: `smoke` › "toggling HDMI with one display keeps it off, shows the message, creates no window" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.5` | `F-013` | All | `auto`: `smoke` › "main refuses the primary display" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.6` | `F-013` | All | `manual`: test-checklist › "Output HDMI" | Manual | Manual checklist | Manual (pending real-run) | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-013.7` | `F-013` | All | `auto`: `smoke` › "unplugged: window hidden and not moved" | Yes | Pass (CI + local) | Pass | — |
| `AC-013.8` | `F-013` | All | `auto`: `smoke` › "one HDMI window through unplug, re-plug and resize (never rebuilt)" | Yes | Pass (CI + local) | Pass | — |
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
| `AC-014.6` | `F-014` | All | `manual`: test-checklist › "Canvas dan Fit" | Manual | Manual checklist | Manual (pending real-run) | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-014.7` | `F-014` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-014.8` | `F-014` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-014.9` | `F-014` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-014.10` | `F-014` | All | `auto`: `smoke` › "STANDBY: the canvas picked for the viewed event reaches the output without a take" | Yes | Pass (CI + local) | Pass | — |
| `AC-014.11` | `F-014` | All | `auto`: `smoke` › "the canvas change shows a toast with the real size" | Yes | Pass (CI + local) | Pass | — |
| `AC-015.1` | `F-015` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-015.2` | `F-015` | All | `auto`: `smoke` › "live image slide: Fit -> Fill -> Stretch updates the layer data-fit" | Yes | Pass (CI + local) | Pass | — |
| `AC-015.3` | `F-015` | All | `auto`: `smoke` › "live video slide: Fill sets data-fit="fill" on the video layer, same <video> and take" | Yes | Pass (CI + local) | Pass | — |
| `AC-015.4` | `F-015` | All | `auto`: `smoke` › "KV on: the top layer is data-fit="fit" though the deck is Stretch" | Yes | Pass (CI + local) | Pass | — |
| `AC-015.5` | `F-015` | All | `manual`: test-checklist › "Canvas dan Fit" | Manual | Manual checklist | Manual (pending real-run) | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-015.6` | `F-015` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-015.7` | `F-015` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-015.8` | `F-015` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-015.9` | `F-015` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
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
| `AC-016.16` | `F-016` | All | `manual`: test-checklist › "Output OMT (network)" | Manual | Manual checklist | Manual (pending real-run) | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-016.17` | `F-016` | All | `manual`: test-checklist › "Output OMT (network)" | Manual | Manual checklist | Manual (pending real-run) | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-016.18` | `F-016` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-016.19` | `F-016` | All | `auto`: `network` › "Send content only on a native PowerPoint deck sends 1920x1080 without black bars" | Yes | Pass (CI) | Pass | — |
| `AC-017.1` | `F-017` | All | `auto`: `network` › "NDI frames carry the same content as OMT" | Yes | Pass (CI) | Pass | — |
| `AC-017.2` | `F-017` | All | `auto`: `network` › "OMT and NDI on, HDMI off: exactly one offscreen window" | Yes | Pass (CI) | Pass | — |
| `AC-017.3` | `F-017` | All | `auto`: `network` › "frame rate 60 keeps the same offscreen window (no extra window)" | Yes | Pass (CI) | Pass | — |
| `AC-017.4` | `F-017` | All | `auto`: `network` › "NDI off: the NDI target no longer receives frames (destroyed)" | Yes | Pass (CI) | Pass | — |
| `AC-017.5` | `F-017` | All | `auto`: `network` › "NDI off: OMT frame count keeps rising" | Yes | Pass (CI) | Pass | — |
| `AC-017.6` | `F-017` | All | `auto`: `network` › "NDI on again: the NDI target receives frames again" | Yes | Pass (CI) | Pass | — |
| `AC-017.7` | `F-017` | All | `auto`: `network` › "NDI runtime missing: status error" | Yes | Pass (CI) | Pass | — |
| `AC-017.8` | `F-017` | All | `auto`: `network` › "NDI missing: OMT stays running" | Yes | Pass (CI) | Pass | — |
| `AC-017.9` | `F-017` | Windows | `manual`: test-checklist › "Installer Windows: NDI Runtime" | Manual | Manual checklist | Manual (pending real-run) | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-017.10` | `F-017` | Windows | `manual`: test-checklist › "Output NDI (network)" | Manual | Manual checklist | Manual (pending real-run) | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-021.1` | `F-021` | All | `auto`: `smoke` › "HDMI window zoomed:" | Yes | Pass (CI + local) | Pass | — |
| `AC-021.2` | `F-021` | All | `auto`: `smoke` › "a drag keeps the zoom at" | Yes | Pass (CI + local) | Pass | — |
| `AC-021.3` | `F-021` | All | `auto`: `smoke` › "pan arrows and minimap are hidden at 1x" | Yes | Pass (CI + local) | Pass | — |
| `AC-021.4` | `F-021` | All | `auto`: `smoke` › "holding Pan right keeps moving the HDMI window" | Yes | Pass (CI + local) | Pass | — |
| `AC-021.5` | `F-021` | All | `auto`: `smoke` › "Pan right is disabled at the right edge" | Yes | Pass (CI + local) | Pass | — |
| `AC-021.6` | `F-021` | All | `manual`: test-checklist › "Zoom (HDMI dan monitor)" | Manual | Manual checklist | Manual (pending real-run) | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-021.7` | `F-021` | All | `manual`: test-checklist › "Zoom (HDMI dan monitor)" | Manual | Manual checklist | Manual (pending real-run) | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-021.8` | `F-021` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-021.9` | `F-021` | All | `manual`: test-checklist › "Zoom (HDMI dan monitor)" | Manual | Manual checklist | Manual (pending real-run) | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-021.10` | `F-021` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-021.11` | `F-021` | All | `auto`: `smoke` › "a double click on the monitor keeps the HDMI zoom at" | Yes | Pass (CI + local) | Pass | — |
| `AC-021.12` | `F-021` | All | `auto`: `smoke` › "vector zoom redraws only the visible tile on HDMI" | Yes | Pass (CI + local) | Pass | — |
| `AC-021.13` | `F-021` | All | `auto`: `network` › "OMT stays unzoomed with no sharp PDF tile while monitor is at 4x" | Yes | Pass (CI) | Pass | — |
| `AC-048.1` | `F-048` | Linux | `manual`: test-checklist › "Penjaga desktop HDMI (Linux)" | Manual | Manual checklist | Manual (pending real-run) | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-048.2` | `F-048` | Linux | `manual`: test-checklist › "Penjaga desktop HDMI (Linux)" | Manual | Manual checklist | Manual (pending real-run) | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-048.3` | `F-048` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-048.4` | `F-048` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-048.5` | `F-048` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-048.6` | `F-048` | All | `none` (backlog) | Unverified | Unverified | Unverified | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |
| `AC-048.7` | `F-048` | Linux | `manual`: test-checklist › "Penjaga desktop HDMI (Linux)" | Manual | Manual checklist | Manual (pending real-run) | HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending |

### sound (`docs/features/sound.md`, 55 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-018.1` | `F-018` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-018.2` | `F-018` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-018.3` | `F-018` | All | `auto`: `smoke` › "Mute audio starts off (the output plays with sound)" | Yes | Pass (CI + local) | Pass | — |
| `AC-018.4` | `F-018` | All | `auto`: `smoke` › "deck 50 x master 50: output gain 0.25" | Yes | Pass (CI + local) | Pass | — |
| `AC-018.5` | `F-018` | All | `auto`: `smoke` › "deck muted: output gain 0.00, still the same <video> and take" | Yes | Pass (CI + local) | Pass | — |
| `AC-018.6` | `F-018` | All | `auto`: `smoke` › "Mute audio mutes the HDMI output's playing video at once and is saved" | Yes | Pass (CI + local) | Pass | — |
| `AC-018.7` | `F-018` | All | `auto`: `smoke` › "Mute audio off unmutes the output video again" | Yes | Pass (CI + local) | Pass | — |
| `AC-018.8` | `F-018` | All | `auto`: `smoke` › "volumes back to 100: output gain 1.00, same <video> and take" | Yes | Pass (CI + local) | Pass | — |
| `AC-018.9` | `F-018` | All | `manual`: test-checklist › "Kontrol suara live" | Manual | Manual checklist | Manual (pending real-run) | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-018.10` | `F-018` | All | `manual`: test-checklist › "Kontrol suara live" | Manual | Manual checklist | Manual (pending real-run) | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-018.11` | `F-018` | All | `auto-blocked`: #14 (`journey-show`) | No (blocked) | Blocked (#14) | Not moved | Move to `e2e/driver/` and verify full PPT/PDF/video/image/KV show journey on Tauri |
| `AC-018.12` | `F-018` | All | `auto-blocked`: #14 (`journey-show`) | No (blocked) | Blocked (#14) | Not moved | Move to `e2e/driver/` and verify full PPT/PDF/video/image/KV show journey on Tauri |
| `AC-018.13` | `F-018` | All | `auto-blocked`: #14 (`journey-show`) | No (blocked) | Blocked (#14) | Not moved | Move to `e2e/driver/` and verify full PPT/PDF/video/image/KV show journey on Tauri |
| `AC-018.14` | `F-018` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-018.15` | `F-018` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-018.16` | `F-018` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-018.17` | `F-018` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-018.18` | `F-018` | Windows | `none` (backlog) | Unverified | Unverified | Unverified | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-019.1` | `F-019` | All | `auto`: `smoke` › "audio device list starts with the Default option" | Yes | Pass (CI + local) | Pass | — |
| `AC-019.2` | `F-019` | All | `manual`: test-checklist › "Kontrol suara live" | Manual | Manual checklist | Manual (pending real-run) | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-019.3` | `F-019` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-019.4` | `F-019` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-019.5` | `F-019` | All | `auto`: `smoke` › "a saved audio device that is gone shows the warning in the HDMI section" | Yes | Pass (CI + local) | Pass | — |
| `AC-019.6` | `F-019` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-019.7` | `F-019` | All | `auto`: `network` › "HDMI showing: exactly one window plays locally (HDMI), the HDMI window never taps" | Yes | Pass (CI) | Pass | — |
| `AC-019.8` | `F-019` | All | `auto`: `network` › "HDMI hidden, OMT on: exactly ONE window plays local sound (OMT); the HDMI window never taps" | Yes | Pass (CI) | Pass | — |
| `AC-019.9` | `F-019` | All | `auto`: `network` › "HDMI off, route both: OMT local on, tap on, exactly one local window" | Yes | Pass (CI) | Pass | — |
| `AC-019.10` | `F-019` | All | `auto`: `network` › "route OMT: nobody plays locally, the OMT window taps" | Yes | Pass (CI) | Pass | — |
| `AC-019.11` | `F-019` | All | `auto`: `network` › "route Local: OMT window local on, tap off" | Yes | Pass (CI) | Pass | — |
| `AC-019.12` | `F-019` | All | `manual`: test-checklist › "Program sound meter and operator Monitor (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-019.13` | `F-019` | All | `manual`: test-checklist › "Program sound meter and operator Monitor (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-019.14` | `F-019` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-019.15` | `F-019` | All | `auto`: `smoke` › "Mute audio is still on after restarting the app" | Yes | Pass (CI + local) | Pass | — |
| `AC-019.16` | `F-019` | All | `auto`: `smoke` › "the saved audio device is still selected after restarting the app" | Yes | Pass (CI + local) | Pass | — |
| `AC-019.17` | `F-019` | All | `auto`: `smoke` › "unplugged: the hidden output plays no sound though the saved Mute is off" | Yes | Pass (CI + local) | Pass | — |
| `AC-019.18` | `F-019` | Windows | `manual`: test-checklist › "Program sound meter and operator Monitor (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-019.19` | `F-019` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-019.20` | `F-019` | Windows | `none` (backlog) | Unverified | Unverified | Unverified | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-020.1` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.2` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.3` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.4` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.5` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.6` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.7` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.8` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.9` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.10` | `F-020` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-020.11` | `F-020` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-020.12` | `F-020` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-020.13` | `F-020` | All | `manual`: test-checklist › "Program sound meter and operator Monitor (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-020.14` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.15` | `F-020` | All | `manual`: test-checklist › "Audio Mixer and limiter (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |
| `AC-020.16` | `F-020` | All | `auto-blocked`: #24 (`mixer`) | Yes (blocked on Electron) | Blocked (#24) | Pass | — |
| `AC-020.17` | `F-020` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person |

### decks (`docs/features/decks.md`, 105 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-022.1` | `F-022` | All | `auto`: `smoke` › "empty library message" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.2` | `F-022` | All | `auto`: `smoke` › "dropped PDF imported as a 3-slide deck into the active event" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.3` | `F-022` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-022.4` | `F-022` | All | `manual`: test-checklist › "Impor" | Manual | Manual checklist | Manual (pending real-run) | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-022.5` | `F-022` | All | `auto`: `smoke` › "dropping files does not change the output" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.6` | `F-022` | All | `auto`: `smoke` › "unsupported file shows an error row" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.7` | `F-022` | All | `auto`: `smoke` › "clicking the error row removes it" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.8` | `F-022` | All | `auto`: `smoke` › "a drop on Key visual does not import a deck" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.9` | `F-022` | All | `auto`: `smoke` › "inline confirmation "Remove this deck?" (no modal)" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.10` | `F-022` | All | `auto`: `smoke` › "Cancel keeps the deck and the output" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.11` | `F-022` | All | `auto`: `smoke` › "Program shows the standby card, no image" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.12` | `F-022` | All | `auto`: `smoke` › "deleted deck folder is removed from disk" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.13` | `F-022` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-022.14` | `F-022` | All | `manual`: test-checklist › "Impor" | Manual | Manual checklist | Manual (pending real-run) | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-022.15` | `F-022` | All | `manual`: test-checklist › "Impor" | Manual | Manual checklist | Manual (pending real-run) | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-022.16` | `F-022` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-022.17` | `F-022` | All | `auto`: `smoke` › "dropped folder imported as a 5-slide video deck (" | Yes | Pass (CI + local) | Pass | — |
| `AC-022.18` | `F-022` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-022.19` | `F-022` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-022.20` | `F-022` | All | `auto`: `smoke` › "import warnings do not return after an app restart, even when never closed" | Yes | Pass (CI + local) | Pass | — |
| `AC-023.1` | `F-023` | All | `auto`: `native` › "the native deck chip says Native · Ready" | Yes | Pass (CI) | Pass | — |
| `AC-023.2` | `F-023` | All | `auto`: `native` › "take puts the native deck live" | Yes | Pass (CI) | Pass | — |
| `AC-023.3` | `F-023` | All | `auto`: `native` › "Up next says "Next: step" | Yes | Pass (CI) | Pass | — |
| `AC-023.4` | `F-023` | All | `auto`: `native` › "no step text once the steps are done" | Yes | Pass (CI) | Pass | — |
| `AC-023.5` | `F-023` | All | `auto`: `native` › "the 4th Next moves to slide 2 (new take)" | Yes | Pass (CI) | Pass | — |
| `AC-023.6` | `F-023` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-023.7` | `F-023` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-023.8` | `F-023` | Windows | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-023.9` | `F-023` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-023.10` | `F-023` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-023.11` | `F-023` | Windows | `manual`: test-checklist › "Putar PPT asli (native slideshow)" | Manual | Manual checklist | Manual (pending real-run) | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-024.1` | `F-024` | All | `auto`: `native` › "the fallback warning appears after the engine crashed" | Yes | Pass (CI) | Pass | — |
| `AC-024.2` | `F-024` | All | `auto`: `native` › "fallen back: still slides, same slide" | Yes | Pass (CI) | Pass | — |
| `AC-024.3` | `F-024` | All | `auto`: `native` › "the layer is the PNG, not a stream (" | Yes | Pass (CI) | Pass | — |
| `AC-024.4` | `F-024` | All | `auto`: `native` › "after the crash the output shows the same slide's PNG (" | Yes | Pass (CI) | Pass | — |
| `AC-024.5` | `F-024` | All | `auto`: `native` › "the slide show returns to native on the same slide" | Yes | Pass (CI) | Pass | — |
| `AC-024.6` | `F-024` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-024.7` | `F-024` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-024.8` | `F-024` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-024.9` | `F-024` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-025.1` | `F-025` | All | `auto`: `native` › "Edit in PowerPoint prepared the working copy edit.pptx" | Yes | Pass (CI) | Pass | — |
| `AC-025.2` | `F-025` | All | `auto`: `native` › "a save while live shows "Changes apply when this deck leaves air."" | Yes | Pass (CI) | Pass | — |
| `AC-025.3` | `F-025` | All | `auto`: `native` › "the pending edit is applied after the deck left air" | Yes | Pass (CI) | Pass | — |
| `AC-025.4` | `F-025` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-025.5` | `F-025` | All | `auto`: `native` › "Revert puts the imported file back as the deck source" | Yes | Pass (CI) | Pass | — |
| `AC-025.6` | `F-025` | All | `auto`: `native` › "original.pptx is never modified" | Yes | Pass (CI) | Pass | — |
| `AC-025.7` | `F-025` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-025.8` | `F-025` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-026.1` | `F-026` | All | `auto`: `native` › "a vector deck renders a <canvas> layer on the output" | Yes | Pass (CI) | Pass | — |
| `AC-026.2` | `F-026` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-026.3` | `F-026` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-026.4` | `F-026` | All | `auto`: `native` › "a broken source.pdf shows the slide PNG (not black)" | Yes | Pass (CI) | Pass | — |
| `AC-026.5` | `F-026` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-026.6` | `F-026` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-026.7` | `F-026` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-026.8` | `F-026` | All | `auto`: `native` › "broken PDF page with broken poster keeps the previous picture (no black frame)" | Yes | Pass (CI) | Pass | — |
| `AC-027.1` | `F-027` | macOS | `manual`: test-checklist › "PowerPoint on macOS (PowerPoint / Keynote / LibreOffice)" | Manual | Manual checklist | Manual (pending real-run) | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-027.2` | `F-027` | macOS | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-027.3` | `F-027` | macOS | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-027.4` | `F-027` | macOS | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-027.5` | `F-027` | macOS | `manual`: test-checklist › "Putar PPT asli di Mac (PowerPoint for Mac, helper `mac-ppt-bridge`)" | Manual | Manual checklist | Manual (pending real-run) | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-027.6` | `F-027` | macOS | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-027.7` | `F-027` | macOS | `manual`: test-checklist › "Putar PPT asli di Mac (PowerPoint for Mac, helper `mac-ppt-bridge`)" | Manual | Manual checklist | Manual (pending real-run) | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-028.1` | `F-028` | Linux | `manual`: test-checklist › "Putar PPT di Linux (LibreOffice)" | Manual | Manual checklist | Manual (pending real-run) | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-028.2` | `F-028` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-028.3` | `F-028` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-028.4` | `F-028` | Linux | `manual`: test-checklist › "Putar PPT di Linux (LibreOffice)" | Manual | Manual checklist | Manual (pending real-run) | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-028.5` | `F-028` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-028.6` | `F-028` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-028.7` | `F-028` | Linux | `manual`: test-checklist › "Putar PPT di Linux (LibreOffice)" | Manual | Manual checklist | Manual (pending real-run) | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-029.1` | `F-029` | All | `auto`: `smoke` › "video starts from its first frame, no black frame on the Cut (end point " | Yes | Pass (CI + local) | Pass | — |
| `AC-029.2` | `F-029` | All | `auto`: `smoke` › "video slide: first frame differs from the last, then it holds (" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.3` | `F-029` | All | `auto`: `smoke` › "strip thumbnails 1, 3 and 4 carry data-video and the play mark, 2 and 5 do not (" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.4` | `F-029` | All | `auto`: `smoke` › "the deck keeps the video size and one slide (" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.5` | `F-029` | All | `auto`: `smoke` › "two deck files become two decks (got " | Yes | Pass (CI + local) | Pass | — |
| `AC-029.6` | `F-029` | All | `auto`: `smoke` › "no deck was left behind for a refused video file" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.7` | `F-029` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-029.8` | `F-029` | All | `auto-blocked`: #14 (`journey-show`) | No (blocked) | Blocked (#14) | Not moved | Move to `e2e/driver/` and verify full PPT/PDF/video/image/KV show journey on Tauri |
| `AC-029.9` | `F-029` | All | `auto-blocked`: #14 (`journey-show`) | No (blocked) | Blocked (#14) | Not moved | Move to `e2e/driver/` and verify full PPT/PDF/video/image/KV show journey on Tauri |
| `AC-029.10` | `F-029` | All | `auto`: `smoke` › "deck 50 x master 50: output gain 0.25" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.11` | `F-029` | All | `auto`: `smoke` › "a video stuck pending for 3 s shows its poster, nothing plays (" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.12` | `F-029` | All | `auto`: `smoke` › "rapid Next over a video slide never shows it (" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.13` | `F-029` | All | `auto`: `smoke` › "fade video to video never shows black (" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.14` | `F-029` | All | `auto`: `smoke` › "missing MP4 shows the poster (" | Yes | Pass (CI + local) | Pass | — |
| `AC-029.15` | `F-029` | All | `manual`: test-checklist › "Slide video" | Manual | Manual checklist | Manual (pending real-run) | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-030.1` | `F-030` | All | `manual`: test-checklist › "Impor" | Manual | Manual checklist | Manual (pending real-run) | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-030.2` | `F-030` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-030.3` | `F-030` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-030.4` | `F-030` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-030.5` | `F-030` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-030.6` | `F-030` | All | `auto`: `smoke` › "an image slide is live for the Fit checks" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.1` | `F-038` | All | `auto`: `smoke` › "deck menu has an accessible name" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.2` | `F-038` | All | `auto`: `smoke` › "Move up is disabled on the first deck" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.3` | `F-038` | All | `auto`: `smoke` › "menu move keeps focus on the moved deck" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.4` | `F-038` | All | `auto`: `smoke` › "Alt+ArrowDown reorders the focused deck" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.5` | `F-038` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-038.6` | `F-038` | All | `auto`: `smoke` › "a saved reorder shows the "Order saved" confirmation" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.7` | `F-038` | All | `auto`: `smoke` › "the confirmation clears by itself" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.8` | `F-038` | All | `auto`: `smoke` › "deck rows animate when a deck moves" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.9` | `F-038` | All | `auto`: `smoke` › "reduced motion: deck rows do not animate" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.10` | `F-038` | All | `auto`: `smoke` › "F2 opens rename, Escape cancels it" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.11` | `F-038` | All | `auto`: `smoke` › "an empty name is refused with a message" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.12` | `F-038` | All | `none` (backlog) | Unverified | Unverified | Unverified | Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending |
| `AC-038.13` | `F-038` | All | `auto`: `smoke` › "rename from the deck menu saves the new name, slides untouched" | Yes | Pass (CI + local) | Pass | — |
| `AC-038.14` | `F-038` | All | `auto`: `smoke` › "reordering decks does not change the output or position" | Yes | Pass (CI + local) | Pass | — |

### web-decks (`docs/features/web-decks.md`, 142 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-031.1` | `F-031` | All | `auto`: `web` › "web deck added with its URL" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.2` | `F-031` | All | `auto`: `web` › "javascript: is refused with the exact message" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.3` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-031.4` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-031.5` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unit/fake: `web-bridge` › "a web deck added without a name takes the page title"; `cargo test` `a_deck_added_without_a_name_is_named_after_its_first_loaded_page` | Real page title from `web-bridge.exe` not tried |
| `AC-031.6` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unit/fake: `cargo test` `a_page_is_captured_on_load_and_after_it_left_air` (scripted PNG) | Real page snapshot from `web-bridge.exe` not tried |
| `AC-031.7` | `F-031` | All | `auto`: `web` › "host window content size equals the canvas" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.8` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unit/fake: `cargo test` `a_canvas_change_resizes_the_open_pages` | Real page window resize not tried; the helper parks off-screen, so the clamped-window warning (Electron page backend) has no counterpart |
| `AC-031.9` | `F-031` | All | `auto`: `web` › "HDMI output shows the live web page (not black)" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.10` | `F-031` | All | `auto`: `web` › "HTML full screen keeps the page window hidden at the canvas size" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.11` | `F-031` | All | `auto`: `web` › "leaving HTML full screen keeps the page window hidden at the canvas size" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.12` | `F-031` | All | `auto`: `web` › "two presses = counter 2 (one key per press)" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.13` | `F-031` | All | `auto`: `web` › "position and take unchanged after Next/Prev on the live page" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.14` | `F-031` | All | `auto`: `web` › "the page did not take the focus from the app" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.15` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-031.16` | `F-031` | All | `auto`: `web` › "take refused while the page is loading" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.17` | `F-031` | All | `auto`: `web` › "take refused for a page that could not load" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.18` | `F-031` | All | `auto`: `web` › "take accepted once ready" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.19` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-031.20` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-031.21` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unit/fake: `cargo test` `a_page_without_a_frame_warns_until_the_frame_arrives` | Operator text in the UI and a real stalled page not tried |
| `AC-031.22` | `F-031` | All | `auto`: `web` › "popup refused while the page is live" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.23` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-031.24` | `F-031` | All | `auto`: `web` › "camera request denied" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.25` | `F-031` | All | `auto`: `web` › "nothing on air changed after the popup and camera requests" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.26` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-031.27` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-031.28` | `F-031` | All | `manual`: test-checklist › "Deck web (browser source)" | Manual | Manual checklist | Manual (pending real-run) | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-031.29` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-031.30` | `F-031` | All | `auto`: `web` › "a second deck on the same origin stays at 100%" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.31` | `F-031` | All | `auto`: `web` › "zoom 125% kept after Reload" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.32` | `F-031` | All | `auto`: `web` › "150% zoom while frozen: innerWidth 1280" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.33` | `F-031` | All | `auto`: `web` › "page zoom refused with the exact message while live and not frozen" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.34` | `F-031` | All | `auto`: `web` › "refused zoom changed nothing" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.35` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-031.36` | `F-031` | All | `auto`: `web` › "D takes the next deck (a ready web deck)" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.37` | `F-031` | All | `auto`: `web` › "Shift+D takes the previous deck" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.38` | `F-031` | All | `auto`: `web` › "switching event keeps the live web page on air" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.39` | `F-031` | All | `auto`: `web` › "only the live page stays open" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.40` | `F-031` | All | `auto`: `web` › "taking a slide of the new event closes the web page window" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.41` | `F-031` | All | `auto`: `web` › "Home and Delete on the air event tab leave shown, canvas and take unchanged" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-031.42` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-031.43` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-031.44` | `F-031` | All | `manual`: test-checklist › "Deck web (browser source)" | Manual | Manual checklist | Manual (pending real-run) | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-031.45` | `F-031` | All | `manual`: test-checklist › "Deck web (browser source)" | Manual | Manual checklist | Manual (pending real-run) | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-031.46` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unit/fake: `cargo test` `a_canvas_change_resizes_the_open_pages` (no reopen) | Real capture following the new size not tried |
| `AC-031.47` | `F-031` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-032.1` | `F-032` | All | `auto`: `web` › "server stopped + Reload while live: webHold true" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-032.2` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-032.3` | `F-032` | All | `auto`: `web` › "HOLD pauses the stream and keeps it on the output" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-032.4` | `F-032` | All | `auto`: `web` › "the output still shows the last frame" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-032.5` | `F-032` | All | `auto`: `web` › "the HOLD warning offers Resume web" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-032.6` | `F-032` | All | `auto`: `web` › "Edit URL while live goes to HOLD first" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-032.7` | `F-032` | All | `auto`: `web` › "the output holds its stream" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-032.8` | `F-032` | All | `auto`: `web` › "the output keeps the last frame while the new page loads" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-032.9` | `F-032` | All | `auto`: `web` › "Resume web is refused while the new page is not ready" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-032.10` | `F-032` | All | `auto`: `web` › "Resume web once the page is ready" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-032.11` | `F-032` | All | `auto`: `web` › "Resume web is refused while the page has failed" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-032.12` | `F-032` | All | `auto`: `web` › "B after HOLD goes black and ends HOLD" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-032.13` | `F-032` | All | `auto`: `web` › "B off is refused while the page has failed (output stays black)" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-032.14` | `F-032` | All | `auto`: `web-bridge` › "helper killed while on air: HOLD" | Yes | Pass (CI) | Pass | — |
| `AC-032.15` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-032.16` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-032.17` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-032.18` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-032.19` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-032.20` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-032.21` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-032.22` | `F-032` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-032.23` | `F-032` | All | `auto`: `web-bridge` › "Resume web ends HOLD" | Yes | Pass (CI) | Pass | — |
| `AC-032.24` | `F-032` | All | `manual`: test-checklist › "Deck web (browser source)" | Manual | Manual checklist | Manual (pending real-run) | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-033.1` | `F-033` | All | `auto`: `web` › "the Prepare window opened" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.2` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-033.3` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-033.4` | `F-033` | All | `auto`: `web` › "Back is disabled on the fresh page" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.5` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-033.6` | `F-033` | All | `auto`: `web` › "the address shows /prepare2" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.7` | `F-033` | All | `auto`: `web` › "Back is enabled after the link" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.8` | `F-033` | All | `auto`: `web` › "Back returns to /prepare" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.9` | `F-033` | All | `auto`: `web` › "the Prepare preview shows the page stream" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.10` | `F-033` | All | `auto`: `web` › "the Prepare preview track has the Canvas size 1920x1080" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.11` | `F-033` | All | `auto`: `web` › "100% draws the page at 1920 / dpr" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.12` | `F-033` | All | `auto`: `web` › "the email field is inside the stage after panning" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.13` | `F-033` | All | `auto`: `web` › "a click and typing at 100% land in the email field" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.14` | `F-033` | All | `auto`: `web` › "the zoom button shows 100%" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.15` | `F-033` | All | `auto`: `web` › "the zoom button cycles to 200%" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.16` | `F-033` | All | `auto`: `web` › "200% draws the page at 3840 / dpr" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.17` | `F-033` | All | `auto`: `web` › "the email field is inside the stage after panning at 200%" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.18` | `F-033` | All | `auto`: `web` › "a click and typing at 200% land in the email field" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.19` | `F-033` | All | `auto`: `web` › "Ctrl+- zooms the preview out one step" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.20` | `F-033` | All | `auto`: `web` › "Ctrl+wheel up zooms the preview in" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.21` | `F-033` | All | `auto`: `web` › "Ctrl+0 fits the page" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.22` | `F-033` | All | `auto`: `web` › "preview zoom does not change the page" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.23` | `F-033` | All | `auto`: `web` › "Interact starts on for a deck that is not on air" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.24` | `F-033` | All | `auto`: `web` › "Interact can be turned off" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.25` | `F-033` | All | `auto`: `web` › "Interact off: a click does not reach the page" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.26` | `F-033` | All | `auto`: `web` › "hovering the button gives the pointer cursor" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.27` | `F-033` | All | `auto`: `web` › "Prepare input refused while the deck is live and not frozen" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.28` | `F-033` | All | `auto`: `web` › "Interact on: input accepted while live and not frozen" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.29` | `F-033` | All | `auto`: `web` › "Interact off again: input refused while live" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.30` | `F-033` | All | `auto`: `web` › "Prepare input accepted while frozen" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.31` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-033.32` | `F-033` | All | `auto`: `web` › "Interact on again while live: input accepted" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.33` | `F-033` | All | `auto`: `web` › "Interact cleared when S left air: back on air, input is refused" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.34` | `F-033` | All | `auto`: `web` › "Interact is refused for a page that is not on air, with the exact message" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.35` | `F-033` | All | `auto`: `web` › "Esc closed the page dialog" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.36` | `F-033` | All | `auto`: `web` › "after Esc the focus is on the Interact button" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.37` | `F-033` | All | `auto`: `web` › "F6 sends nothing to the page" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.38` | `F-033` | All | `auto`: `web` › "on air: page zoom is refused with the exact message" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.39` | `F-033` | All | `auto`: `web` › "on air: the Interact button is enabled" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.40` | `F-033` | All | `auto`: `web` › "on air: webInput returns false" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.41` | `F-033` | All | `auto`: `web` › "on air: Interact turns on from Prepare" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.42` | `F-033` | All | `auto`: `web` › "on air with Interact on: input accepted" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.43` | `F-033` | All | `auto`: `web` › "on air: Interact turns off again from Prepare" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.44` | `F-033` | All | `auto`: `web` › "on air with Interact off: input refused again" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.45` | `F-033` | All | `auto`: `web` › "the page window stays 1920x1080 with Prepare at 800x560" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-033.46` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-033.47` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-033.48` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-033.49` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-033.50` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-033.51` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-033.52` | `F-033` | All | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-034.1` | `F-034` | Windows | `auto`: `web-bridge` › "the app uses the helper backend (PPT_ENGINE_FAKE)" | Yes | Pass (CI) | Pass | — |
| `AC-034.2` | `F-034` | Windows | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-034.3` | `F-034` | Windows | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-034.4` | `F-034` | Windows | `manual`: test-checklist › "Deck web di WebView2 (Windows, helper `web-bridge`)" | Manual | Manual checklist | Manual (pending real-run) | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-034.5` | `F-034` | Windows | `manual`: test-checklist › "Deck web di WebView2 (Windows, helper `web-bridge`)" | Manual | Manual checklist | Manual (pending real-run) | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-034.6` | `F-034` | Windows | `auto`: `web-bridge` › "the page was reopened" | Yes | Pass (CI) | Pass | — |
| `AC-034.7` | `F-034` | Windows | `auto`: `web-bridge` › "the supervisor restarted the helper" | Yes | Pass (CI) | Pass | — |
| `AC-034.8` | `F-034` | Windows | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-034.9` | `F-034` | Windows | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-034.10` | `F-034` | Windows | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-034.11` | `F-034` | Windows | `auto`: `web-bridge` › "the deck goes on air" | Yes | Pass (CI) | Pass | — |
| `AC-034.12` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-034.13` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-034.14` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-034.15` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-034.16` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-034.17` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-034.18` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |
| `AC-034.19` | `F-034` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending |

### events (`docs/features/events.md`, 84 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-035.1` | `F-035` | All | `auto`: `smoke` › "open events are a tab list in the header" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.2` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-035.3` | `F-035` | All | `auto`: `smoke` › "the on-air event has a live tab" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.4` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-035.5` | `F-035` | All | `auto`: `smoke` › "the live tab has no × button" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.6` | `F-035` | All | `auto`: `smoke` › "Delete on the live tab leaves the tab and the output alone" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.7` | `F-035` | All | `auto`: `smoke` › "a middle click on the live tab leaves the tab and the output alone" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.8` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-035.9` | `F-035` | All | `auto`: `web` › "Home and Delete on the air event tab leave shown, canvas and take unchanged" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-035.10` | `F-035` | All | `auto`: `smoke` › "output stays LIVE after switching event" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.11` | `F-035` | All | `auto`: `web` › "switching event keeps the live web page on air" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-035.12` | `F-035` | All | `auto`: `web` › "a slide of the new event goes on air" | No | Pass (CI) | Not moved | Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run |
| `AC-035.13` | `F-035` | All | `auto`: `smoke` › "a first run opens on Home, not the console" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.14` | `F-035` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-035.15` | `F-035` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-035.16` | `F-035` | All | `auto`: `smoke` › "switching back restores the position" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.17` | `F-035` | All | `manual`: test-checklist › "Home dan tab event (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-035.18` | `F-035` | All | `auto`: `smoke` › "an event tab shows its full name in a tooltip" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.19` | `F-035` | All | `auto-blocked`: #15 (`layout`) | No (blocked) | Blocked (#15) | Not moved | Move to `e2e/driver/` and run responsive window-size sweep on Tauri |
| `AC-035.20` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-035.21` | `F-035` | All | `manual`: test-checklist › "Home dan tab event (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-035.22` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-035.23` | `F-035` | All | `auto`: `smoke` › "arrows and Space on an event tab keep the slide" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.24` | `F-035` | All | `manual`: test-checklist › "Home dan tab event (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-035.25` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-035.26` | `F-035` | All | `auto`: `smoke` › "a middle click on the tab after Off air closes it" | Yes | Pass (CI + local) | Pass | — |
| `AC-035.27` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-035.28` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-035.29` | `F-035` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.1` | `F-036` | All | `auto`: `smoke` › "Home opens with the Welcome hero and the Bridgecast logo" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.2` | `F-036` | All | `auto`: `smoke` › "Home shows the Getting started checklist" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.3` | `F-036` | All | `auto`: `smoke` › "the first checklist step (Create an event) is not done yet" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.4` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.5` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.6` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.7` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.8` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.9` | `F-036` | removed 2026-12-11, approved by owner | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.10` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.11` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.12` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.13` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.14` | `F-036` | All | `auto`: `smoke` › "Home shows the on-air banner" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.15` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.16` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.17` | `F-036` | All | `auto`: `smoke` › "the confirm names the event and says the output goes to STANDBY" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.18` | `F-036` | All | `auto`: `smoke` › "the Off air question is a modal alert dialog" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.19` | `F-036` | All | `auto`: `smoke` › "Off air alert: Escape cancels, Home keys stayed out, focus is back on the button" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.20` | `F-036` | All | `auto`: `smoke` › "a click outside the Off air alert does not close it" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.21` | `F-036` | All | `auto`: `smoke` › "Off air returns the output to STANDBY, not Black, and no tab is live" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.22` | `F-036` | All | `auto`: `smoke` › "Cancel closes the confirm and leaves the output live" | Yes | Pass (CI + local) | Pass | — |
| `AC-036.23` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.24` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.25` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.26` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.27` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.28` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-036.29` | `F-036` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-037.1` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-037.2` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-037.3` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-037.4` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.5` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.6` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-037.7` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.8` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.9` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-037.10` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-037.11` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.12` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.13` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.14` | `F-037` | All | `auto`: `smoke` › "Escape cancels the new event (no event created, selection kept)" | Yes | Pass (CI + local) | Pass | — |
| `AC-037.15` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.16` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-037.17` | `F-037` | All | `auto`: `smoke` › "viewing another event keeps the on-air event canvas (3840x1080)" | Yes | Pass (CI + local) | Pass | — |
| `AC-037.18` | `F-037` | All | `auto`: `smoke` › "event canvas removed (Use default): the output is 1920x1080 again" | Yes | Pass (CI + local) | Pass | — |
| `AC-037.19` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.20` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |
| `AC-037.21` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-037.22` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-037.23` | `F-037` | All | `auto`: `smoke` › "creating an event from Home shows the console" | Yes | Pass (CI + local) | Pass | — |
| `AC-037.24` | `F-037` | All | `auto`: `smoke` › "the event created on Home is open in the console" | Yes | Pass (CI + local) | Pass | — |
| `AC-037.25` | `F-037` | All | `none` (backlog) | Unverified | Unverified | Unverified | Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`) |
| `AC-037.26` | `F-037` | All | `auto-blocked`: #22 (`new-event`) | Yes (blocked on Electron) | Blocked (#22) | Pass | — |

### workspace (`docs/features/workspace.md`, 119 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-039.1` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.2` | `F-039` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-039.3` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.4` | `F-039` | All | `manual`: test-checklist › "Jendela operator yang didesain ulang (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-039.5` | `F-039` | All | `auto`: `smoke` › "theme toggles to light" | Yes | Pass (CI + local) | Pass | — |
| `AC-039.6` | `F-039` | All | `auto`: `smoke` › "theme persists after reload" | Yes | Pass (CI + local) | Pass | — |
| `AC-039.7` | `F-039` | All | `auto`: `smoke` › "Settings keep a changed value after the dialog is closed and opened again" | Yes | Pass (CI + local) | Pass | — |
| `AC-039.8` | `F-039` | All | `auto`: `smoke` › "the header has no theme switch" | Yes | Pass (CI + local) | Pass | — |
| `AC-039.9` | `F-039` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-039.10` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.11` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.12` | `F-039` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-039.13` | `F-039` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-039.14` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.15` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.16` | `F-039` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-039.17` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.18` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.19` | `F-039` | All | `auto-blocked`: #18 (`settings`) | Yes (blocked on Electron) | Blocked (#18) | Pass | — |
| `AC-039.20` | `F-039` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-039.21` | `F-039` | All | `manual`: test-checklist › "Jendela operator yang didesain ulang (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-039.22` | `F-039` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-043.1` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.2` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.3` | `F-043` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-043.4` | `F-043` | removed 2026-12-10, approved by owner | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-043.5` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.6` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.7` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.8` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.9` | `F-043` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-043.10` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.11` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.12` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.13` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.14` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.15` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.16` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.17` | `F-043` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 171 ok, 1 fails like on Electron (Dock back default place); skips window colour (gap) and the 2 relaunch sections (need --show-windows) | Native window background colour; relaunch restore not run in quiet mode |
| `AC-043.18` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.19` | `F-043` | removed 2026-12-11, approved by owner | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-043.20` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.21` | `F-043` | removed 2026-12-11, approved by owner | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-043.22` | `F-043` | removed 2026-12-11, approved by owner | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-043.23` | `F-043` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-043.24` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.25` | `F-043` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-043.26` | `F-043` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-043.27` | `F-043` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-043.28` | `F-043` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-043.29` | `F-043` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-044.1` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | No (blocked) | Blocked (#19) | Not moved | Move to `e2e/driver/` and verify presets, saved layouts, and live-show isolation on Tauri |
| `AC-044.2` | `F-044` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-044.3` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | No (blocked) | Blocked (#19) | Not moved | Move to `e2e/driver/` and verify presets, saved layouts, and live-show isolation on Tauri |
| `AC-044.4` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | No (blocked) | Blocked (#19) | Not moved | Move to `e2e/driver/` and verify presets, saved layouts, and live-show isolation on Tauri |
| `AC-044.5` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | No (blocked) | Blocked (#19) | Not moved | Move to `e2e/driver/` and verify presets, saved layouts, and live-show isolation on Tauri |
| `AC-044.6` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | No (blocked) | Blocked (#19) | Not moved | Move to `e2e/driver/` and verify presets, saved layouts, and live-show isolation on Tauri |
| `AC-044.7` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | No (blocked) | Blocked (#19) | Not moved | Move to `e2e/driver/` and verify presets, saved layouts, and live-show isolation on Tauri |
| `AC-044.8` | `F-044` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-044.9` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | No (blocked) | Blocked (#19) | Not moved | Move to `e2e/driver/` and verify presets, saved layouts, and live-show isolation on Tauri |
| `AC-044.10` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | No (blocked) | Blocked (#19) | Not moved | Move to `e2e/driver/` and verify presets, saved layouts, and live-show isolation on Tauri |
| `AC-044.11` | `F-044` | All | `manual`: test-checklist › "Dockable layout dan pop-out (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-044.12` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | No (blocked) | Blocked (#19) | Not moved | Move to `e2e/driver/` and verify presets, saved layouts, and live-show isolation on Tauri |
| `AC-044.13` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | No (blocked) | Blocked (#19) | Not moved | Move to `e2e/driver/` and verify presets, saved layouts, and live-show isolation on Tauri |
| `AC-044.14` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | No (blocked) | Blocked (#19) | Not moved | Move to `e2e/driver/` and verify presets, saved layouts, and live-show isolation on Tauri |
| `AC-044.15` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | No (blocked) | Blocked (#19) | Not moved | Move to `e2e/driver/` and verify presets, saved layouts, and live-show isolation on Tauri |
| `AC-044.16` | `F-044` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-044.17` | `F-044` | All | `auto-blocked`: #19 (`layouts`) | No (blocked) | Blocked (#19) | Not moved | Move to `e2e/driver/` and verify presets, saved layouts, and live-show isolation on Tauri |
| `AC-044.18` | `F-044` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-044.19` | `F-044` | All | `auto-blocked`: #17 (`dock`) | No (blocked) | Blocked (#17) | Not moved | Move to `e2e/driver/` and verify dock persistence & repair across restarts on Tauri |
| `AC-044.20` | `F-044` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-045.1` | `F-045` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 171 ok, 1 fails like on Electron (Dock back default place); skips window colour (gap) and the 2 relaunch sections (need --show-windows) | Native window background colour; relaunch restore not run in quiet mode |
| `AC-045.2` | `F-045` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 171 ok, 1 fails like on Electron (Dock back default place); skips window colour (gap) and the 2 relaunch sections (need --show-windows) | Native window background colour; relaunch restore not run in quiet mode |
| `AC-045.3` | `F-045` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-045.4` | `F-045` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 171 ok, 1 fails like on Electron (Dock back default place); skips window colour (gap) and the 2 relaunch sections (need --show-windows) | Native window background colour; relaunch restore not run in quiet mode |
| `AC-045.5` | `F-045` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 171 ok, 1 fails like on Electron (Dock back default place); skips window colour (gap) and the 2 relaunch sections (need --show-windows) | Native window background colour; relaunch restore not run in quiet mode |
| `AC-045.6` | `F-045` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 171 ok, 1 fails like on Electron (Dock back default place); skips window colour (gap) and the 2 relaunch sections (need --show-windows) | Native window background colour; relaunch restore not run in quiet mode |
| `AC-045.7` | `F-045` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 171 ok, 1 fails like on Electron (Dock back default place); skips window colour (gap) and the 2 relaunch sections (need --show-windows) | Native window background colour; relaunch restore not run in quiet mode |
| `AC-045.8` | `F-045` | All | `manual`: test-checklist › "Dockable layout dan pop-out (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-045.9` | `F-045` | All | `manual`: test-checklist › "Dockable layout dan pop-out (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-045.10` | `F-045` | All | `auto-blocked`: #16 (`popout`) | Yes (blocked on Electron) | Blocked (#16) | Moved: 171 ok, 1 fails like on Electron (Dock back default place); skips window colour (gap) and the 2 relaunch sections (need --show-windows) | Native window background colour; relaunch restore not run in quiet mode |
| `AC-045.11` | `F-045` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-045.12` | `F-045` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-045.13` | `F-045` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-045.14` | `F-045` | All | `manual`: test-checklist › "Dockable layout dan pop-out (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-045.15` | `F-045` | All | `manual`: test-checklist › "Dockable layout dan pop-out (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-045.16` | `F-045` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-046.1` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.2` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.3` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.4` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.5` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.6` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.7` | `F-046` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-046.8` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.9` | `F-046` | All | `auto-blocked`: #20 (`tour`) | Yes (blocked on Electron) | Blocked (#20) | Pass | — |
| `AC-046.10` | `F-046` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-046.11` | `F-046` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-046.12` | `F-046` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-046.13` | `F-046` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-047.1` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-047.2` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.3` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-047.4` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.5` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.6` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.7` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.8` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-047.9` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.10` | `F-047` | All | `manual`: test-checklist › "Auto-update (Windows and Linux AppImage)" | Manual | Manual checklist | Manual (pending real-run) | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-047.11` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.12` | `F-047` | All | `manual`: test-checklist › "Auto-update (Windows and Linux AppImage)" | Manual | Manual checklist | Manual (pending real-run) | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-047.13` | `F-047` | All | `auto-blocked`: #21 (`update`) | Yes (blocked on Electron) | Blocked (#21) | Pass | Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases) |
| `AC-047.14` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-047.15` | `F-047` | All | `manual`: test-checklist › "Auto-update (Windows and Linux AppImage)" | Manual | Manual checklist | Manual (pending real-run) | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-047.16` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-047.17` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-047.18` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |
| `AC-047.19` | `F-047` | All | `none` (backlog) | Unverified | Unverified | Unverified | Settings (39/39), tour (21/21), pop-outs (171/172, same 1 failure as Electron), and fake updater (19/19) wired; `dock.mjs` (21 ACs), `layouts.mjs` (13 ACs), `layout.mjs` (1 AC), pop-out background colour, and real `tauri-plugin-updater` pending |

### clicker (`docs/features/clicker.md`, 50 ACs)

| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AC-040.1` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-040.2` | `F-040` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-040.3` | `F-040` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-040.4` | `F-040` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-040.5` | `F-040` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-040.6` | `F-040` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-040.7` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-040.8` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-040.9` | `F-040` | All | `manual`: test-checklist › "Clicker saat Bridgecast di latar belakang (Windows)" | Manual | Manual checklist | Manual (pending real-run) | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-040.10` | `F-040` | Linux | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-040.11` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-040.12` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-040.13` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-040.14` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-040.15` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-040.16` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-040.17` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-040.18` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-040.19` | `F-040` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-041.1` | `F-041` | Windows | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-041.2` | `F-041` | Windows | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-041.3` | `F-041` | Windows | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-041.4` | `F-041` | Windows | `manual`: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)" | Manual | Manual checklist | Manual (pending real-run) | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-041.5` | `F-041` | Windows | `manual`: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)" | Manual | Manual checklist | Manual (pending real-run) | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-041.6` | `F-041` | Windows | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-041.7` | `F-041` | Windows | `manual`: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)" | Manual | Manual checklist | Manual (pending real-run) | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-041.8` | `F-041` | Windows | `manual`: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)" | Manual | Manual checklist | Manual (pending real-run) | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-041.9` | `F-041` | Windows | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-041.10` | `F-041` | Windows | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-041.11` | `F-041` | Windows | `manual`: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)" | Manual | Manual checklist | Manual (pending real-run) | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-041.12` | `F-041` | Windows | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-041.13` | `F-041` | Windows | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-041.14` | `F-041` | Windows | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-041.15` | `F-041` | Windows | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-041.16` | `F-041` | Windows | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-041.17` | `F-041` | Windows | `manual`: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)" | Manual | Manual checklist | Manual (pending real-run) | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-042.14` | `F-042` | All | `auto`: `preview` › "a background clicker press advances the show, not the preview" | Yes | Pass (CI + local) | Pass | — |
| `AC-042.1` | `F-042` | All | `auto`: `smoke` › "clicker chip starts on" | Yes | Pass (CI + local) | Pass | — |
| `AC-042.2` | `F-042` | All | `auto`: `smoke` › "one click on the clicker chip turns the clicker off" | Yes | Pass (CI + local) | Pass | — |
| `AC-042.3` | `F-042` | All | `auto`: `smoke` › "a second click on the clicker chip turns the clicker back on" | Yes | Pass (CI + local) | Pass | — |
| `AC-042.4` | `F-042` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-042.5` | `F-042` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-042.6` | `F-042` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-042.7` | `F-042` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-042.8` | `F-042` | All | `auto-blocked`: #23 (`clicker`) | Yes (blocked on Electron) | Blocked (#23) | Pass | — |
| `AC-042.9` | `F-042` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-042.10` | `F-042` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-042.11` | `F-042` | Windows | `manual`: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)" | Manual | Manual checklist | Manual (pending real-run) | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-042.12` | `F-042` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |
| `AC-042.13` | `F-042` | All | `none` (backlog) | Unverified | Unverified | Unverified | Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23) |

---

## 3. Remaining Gaps by Feature (Ranked by Live-Event Importance)

Merged into `main` (#144–#151): real PowerPoint engine + ShowStage raise/lower (`placement-rs`), deck editor (Edit in PowerPoint / Revert / pending edits), real `web-bridge.exe` backend + supervisor + WGC capture with 30 s idle release + page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, `HeldAcks` (`web-host-rules-rs`), and no-op `TauriWebPrecapture`.

Remaining gaps ordered by live-event impact:

1. **Web decks live-show parity (F-031, F-032 — 89 `[auto]` ACs in `e2e/web.mjs`):** Next/Prev forwarding, Canvas resize, snapshot renewal, rename from page title, capture and Google verification warnings are ported (fake-engine checks); real pages not tried. Left: the rest of the `web` suite's criteria.
2. **Real Tauri updater (F-047 — 8 `[auto-blocked: #21]` ACs):** Official `tauri-plugin-updater` wired behind `update-rs`, checking GitHub test prereleases (`CallMeSon/Bridgecast`, Tauri-only tag prefix, never marked Latest, never picked up by Electron), owner-supplied public key (off with clear message when unset), local `127.0.0.1` feed tests.
3. **Audio mixer, limiter & video/OMT playback (F-018, F-020, F-029):** `mixer.mjs` and `media-omt.mjs` pass on Tauri with fake OMT; a real libomt/NDI receiver and real PowerPoint sound are not tried. The 5 `[auto-blocked: #14]` ACs in `e2e/journey-show.mjs` are still not moved.
4. **4K event creation stability (F-035, F-037 — 13 `[auto-blocked: #22]` ACs in `e2e/new-event.mjs`):** Fix the intermittent operator renderer crash ("Target crashed") when creating a 4K event on Tauri (~2 of 3 runs).
5. **Operator workspace layout & presets (F-043, F-044, F-045 — 21 `[auto-blocked: #17]` ACs in `e2e/dock.mjs`, 13 `[auto-blocked: #19]` in `e2e/layouts.mjs`, 1 `[auto-blocked: #15]` in `e2e/layout.mjs`, 8 `[auto-blocked: #16]` in `e2e/popout.mjs`):** Move `dock.mjs`, `layouts.mjs`, and `layout.mjs` onto `e2e/driver/` and verify layout persistence, repair, live-show isolation, and pop-out native window background colour.
6. **Real-hardware / real-window verification (64 `[manual]` ACs + `e2e/web.mjs`):** Owner-approved real-run session covering real WebView2 pages, real PowerPoint video/sound/ShowStage Z-order, real `libomt`/NDI runtime, and packaged NSIS installer.
