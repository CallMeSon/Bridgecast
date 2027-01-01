---
name: bridgecast-native-bridges
description: Use when editing native helper processes (native/*) or their TypeScript/Rust clients. Maps JSON-lines IPC protocols across 5 languages, ownership/safety rules, and required build and self-test commands.
---

# Bridgecast Native Bridges

All native helpers communicate with the host process over **UTF-8 JSON lines (no BOM)** on stdin (requests) and stdout (replies + unsolicited events); stderr is diagnostics only. Every request carries a numeric `id`; replies carry `{id, ok: true, ...}` or `{id, ok: false, code, message}`; events have no `id`. Closing stdin is the shutdown signal.

## 1. Cross-language contract map (5 languages)

| Helper (`native/`) | Language / Target | Platform | Electron TS client (`src/main/`) | Tauri Rust client (`tauri/src-tauri/src/`) | Protocol README |
| --- | --- | --- | --- | --- | --- |
| `ppt-bridge` | C# (`net48`) | Windows | `slideshow/powerpoint-engine.ts`, `slideshow/bridge-protocol.ts`, `slideshow/audio-pipe.ts` | `ppt.rs`, `helper.rs`, `slideshow/powerpoint.rs`, `slideshow/sound.rs`, `slideshow/frames.rs` | `native/ppt-bridge/README.md` |
| `web-bridge` | C# (`net48`, WebView2) | Windows | `web/web-engine.ts`, `web/webview2-backend.ts`, `slideshow/audio-pipe.ts` | `helper.rs`, `web/engine.rs`, `web/bridge.rs`, `web/supervisor.rs`, `slideshow/frames.rs` | `native/web-bridge/README.md` |
| `key-bridge` | C# (`net48`, `WH_KEYBOARD_LL`) | Windows | `key-hook.ts`, `clicker.ts` | `clicker/hook.rs` | `native/key-bridge/README.md` |
| `mac-ppt-bridge` | Swift (macOS 13+, arm64+x86_64) | macOS | `slideshow/powerpoint-engine.ts`, `slideshow/bridge-protocol.ts`, `slideshow/audio-pipe.ts` | — (deferred past Windows phase 1) | `native/mac-ppt-bridge/README.md` |
| `lo-bridge` | Python 3 (`python3-uno`) | Linux | `slideshow/libreoffice-engine.ts`, `slideshow/bridge-protocol.ts`, `import/libreoffice.ts` | — (deferred past Windows phase 1) | `native/lo-bridge/README.md` |
| `web-bridge-linux` | Node + Python (`bridge.mjs`, `xwin.py`) | Linux (opt-in) | `web/linux-browser.ts`, `web/chrome-signin.ts`, `web/backend-choice.ts` | — (deferred past Windows phase 1) | — |

### Shared protocol highlights

- **Slideshow protocol (`ppt-bridge`, `mac-ppt-bridge`, `lo-bridge`):**
  - Requests: `open`, `next`, `prev`, `goto`, `close`, `move` (`ppt-bridge`), `moveMirror` (`ppt-bridge`), `edit`, `setVolume`, `restoreVolume`, `ping` (+ `import` in `lo-bridge`).
  - Events: `position {deckId, index, step, clicks}` (0-based `index`; `step: -1` before automatic animations on PowerPoint), `error`, `mirrorClosed` (`ppt-bridge`), `app {pid, owned}` (`ppt-bridge`), `exited`.
  - Audio pipe: raw interleaved float32 LE, 48 kHz, stereo, no header (`\\.\pipe\pptshare-audio-<pid>` on Windows, `$TMPDIR/bridgecast-ppt-<pid>.sock` on macOS, `PULSE_SINK` on Linux).
- **Web page protocol (`web-bridge`):**
  - Requests: `open`, `navigate`, `reload`, `back`, `forward`, `setZoom`, `resize`, `input`, `setMuted`, `setLevel` (0 to 1: the page's own playback and its capture, `level.js`), `setLive`, `snapshot`, `signOut`, `close`, `ping`. `open` also takes `muted?` and `level?`. An unanswered ping means the UI thread hangs, `open` ran for more than 50 s, or `signOut` / `setLevel` for more than 20 s. `snapshot` runs beside the other commands and does not count.
  - Events: `nav`, `status`, `crashed`, `app {pid}`, `exited`.
  - Audio pipe: `\\.\pipe\web-audio-<helper pid>-<browser pid>`, same float32 LE 48 kHz stereo PCM format.
  - Window rules: borderless `WS_EX_NOACTIVATE` parked outside all displays, no `WS_EX_TOOLWINDOW` (use `ITaskbarList.DeleteTab` so `desktopCapturer` still sees it).
- **Clicker hook protocol (`key-bridge`):**
  - Requests: `set {keys: number[]}`, `ping`. Event: `key {vk}`.
  - Rules: never log/send unlisted keys; no I/O in hook callback; pass modifiers (Shift/Ctrl/Alt/Win) and injections with `dwExtraInfo == 0x42434B31`; reinstall hook every 5 s.

## 2. Hard safety rules

- **Never kill an unowned `POWERPNT.EXE`**, and **never auto-kill a hung `POWERPNT.EXE`** even if the bridge launched it (PowerPoint is single-instance per user and may hold unsaved operator files). When stopping a hung helper, kill only the helper process; the show falls back to still images.
- **Audio restoration:** `ppt-bridge` persists original PowerPoint session volume/mute to `%LOCALAPPDATA%\Bridgecast\audio-restore.json` and supports `ppt-bridge.exe --restore-audio` after crashes.
- **Native OMT/NDI libraries:** OMT binaries (`resources/omt/**/*.dll`, `*.so`) are never committed (`README.md` explains local placement). NDI is never bundled; it is loaded at runtime via koffi.
- **Always rebuild helpers before judging a helper bug** (`scripts/build-helpers.mjs` auto-rebuilds stale Windows helpers on `npm run dev` / `test:e2e`, or run the commands below explicitly).

## 3. Build & self-test commands (run whenever contracts change)

E2E suites, `cargo test` and package builds in this table do not run on the owner's PC by default (`bridgecast-qa`, "Where tests run").

| Helper | Build command | Self-test / unit test command |
| --- | --- | --- |
| `ppt-bridge` | `npm run build:bridge` (bash) / `npm run build:bridge:win` (PowerShell) -> `native/ppt-bridge/bin/Release/net48/ppt-bridge.exe` (builds on Linux with `dotnet build`, runs only on Windows; `web-bridge` the same) | Windows: `native/ppt-bridge/bin/Release/net48/ppt-bridge.exe --selftest` (`SelfTest.cs`) + `npx vitest run src/main/slideshow/bridge-protocol.test.ts src/main/slideshow/powerpoint-engine.test.ts` (+ `cargo test --features e2e --lib` in `tauri/src-tauri`) |
| `web-bridge` | `npm run build:web-bridge` (bash) / `npm run build:web-bridge:win` (PowerShell) -> `native/web-bridge/bin/Release/net48/web-bridge.exe` | `npx vitest run src/main/web/web-engine.test.ts src/main/web/webview2-backend.test.ts` + `npm run test:e2e:web-bridge`; real helper in CI: `e2e/web-canvas.mjs` (`tauri.yml`) and `e2e/web-sound.mjs` (`ci.yml`, `tauri.yml`) |
| `key-bridge` | `npm run build:key-bridge` (bash) / `npm run build:key-bridge:win` (PowerShell) -> `native/key-bridge/bin/Release/net48/key-bridge.exe` | Windows: `native/key-bridge/bin/Release/net48/key-bridge.exe --selftest` (`SelfTest.cs`, exit code = failure count) + `npm run test:e2e:clicker` |
| `mac-ppt-bridge` | macOS: `bash scripts/build-mac-ppt-bridge.sh` (runs `swift test`, universal release build into `dist/mac-ppt-bridge`, ad-hoc sign) | macOS: `cd native/mac-ppt-bridge && swift test` (`Tests/BridgeCoreTests/`) |
| `lo-bridge` | Pure Python (no compile step) | `python3 -m unittest native/lo-bridge/test_steps.py` + `npx vitest run src/main/slideshow/libreoffice-engine.test.ts` |
| All Windows helpers | `npm run build:helpers` (`scripts/build-helpers.mjs`, no-op off Windows) | `npm run build:unpack` / `build:win` / `build:mac` / `build:linux` for packaging |

When changing any request/reply/event field, update **every** affected language implementation (TS, Rust, C#, Swift, Python) and its protocol README in the same change.
