---
name: bridgecast-qa
description: Use when running or reading tests (GitHub Actions first, E2E on the owner's PC only with their yes), verifying features, debugging test failures, or checking Electron vs Tauri test parity. Maps feature areas to targeted suites, documents both drivers, and enforces console-guard and check-features rules.
---

# Bridgecast QA

Pick the targeted suites for the feature area you touched instead of running `smoke.mjs` or `test:e2e:all` blindly. Never add errors to `e2e/allowed-console-errors.json` to make a broken suite pass.

## Where tests run (owner's rule)

- E2E suites, Tauri builds (`cargo` included) and full test runs (`npm test` with no file names) run on **GitHub Actions**: `quick.yml` runs the static checks and the suites you name on one app (use it while you work; keeps `electron` for emergency repairs, see `tauri/README.md`), and `ci.yml` runs `static` and `tauri.yml` side by side on non-draft pull requests into `main` (or `static` only for Markdown, `docs/` or `site/` changes). On any other branch start them with `gh workflow run ci.yml --ref <branch>` (or `tauri.yml`). Read the result with `gh pr checks <pr>` or `gh run view <run-id> --log-failed`.
- On the owner's PC only light checks run by default: `npm run verify:docs`, `npm run typecheck`, `npm run lint`, and `npx vitest run <named files>`.
- One E2E suite on that PC only after the owner said yes for that run. A run that goes on air takes the arrow and Page keys of the whole PC (issue #192).
- Never send real mouse, keyboard or focus input on the owner's PC.
- The commands below are for GitHub Actions and for approved runs. If no workflow on your branch covers a check (see `.github/workflows/`), ask the owner; do not run it on the PC instead.

## 1. Feature area to E2E suite map

| Feature area (`docs/features/`) | Primary suites (`e2e/`) | Tauri (`GROUPS` in `e2e/driver/run-suites.mjs`) |
| --- | --- | --- |
| `never-on-screen.md` | `smoke.mjs`, `native.mjs`, `web-bridge.mjs`, `network.mjs` | all 4 run |
| `show-control.md` | `smoke.mjs`, `preview.mjs`, `native.mjs`, `clicker.mjs`, `slide-latency.mjs`, `zoom.mjs`, `keep-awake.mjs` | all run |
| `output.md` | `smoke.mjs`, `network.mjs`, `output-compare.mjs`, `display-mode.mjs` | `smoke`, `network` run; `output-compare` is run on its own (`test:e2e:output-pixels`); `display-mode` not moved |
| `sound.md` | `smoke.mjs`, `network.mjs`, `mixer.mjs`, `media-omt.mjs`, `web-sound.mjs` | all run (`web-sound` in the `real web page` job) |
| `decks.md` | `smoke.mjs`, `native.mjs`, `journey-show.mjs`, `file-paths.mjs`, `slide-folder.mjs`, `import-lag.mjs` | all run but `import-lag` |
| `web-decks.md` | `web-bridge.mjs`, `web-canvas.mjs`, `web-sound.mjs`, `web-snapshot.mjs`, `web-helper.mjs`, `web.mjs`, `web-regression.mjs`, `web-bridge-real.mjs`, `web-bridge-canvas-real.mjs`, `web-engine-real.mjs`, `web-linux-real.mjs` | `web-bridge` (fake helper), `web-canvas`, `web-sound`, `web-snapshot`, `web-helper` run; `web` needs real pages, not moved |
| `events.md` | `smoke.mjs`, `preview.mjs`, `new-event.mjs` | all run |
| `workspace.md` | `settings.mjs`, `tour.mjs`, `update.mjs`, `popout.mjs`, `dock.mjs`, `layout.mjs`, `layouts.mjs`, `app-scheme.mjs` | all run but `app-scheme` |
| `clicker.md` | `clicker.mjs` | runs |

Only on Tauri: `tauri-crash`, `tauri-live`, `tauri-stream`, `tauri-busy`, `tauri-capture-error`, `tauri-copy`. `soak` runs there too.

### Suite groups in `package.json`

- `npm run test:e2e:ci` — fake-based CI gate: `smoke`, `network`, `web`, `web-bridge`, `native`, `preview`, `slide-latency`, `keep-awake`, `zoom`, `close-on-air`, `focus`, and on GitHub's Windows runners `web-snapshot` and `web-sound` (with a virtual audio device). `-- <suites>` runs only these.
- `npm run test:e2e:all` — local Windows with PowerPoint and owner media (`BRIDGECAST_TEST_MEDIA`, default `C:/bridgecast-test-media`): `smoke`, `network`, `web`, `web-bridge`, `native`, `preview`, `slide-latency`, `keep-awake`, `web-snapshot`, `web-helper`, `web-sound`, `clicker`, `journey-show --real-media`, `media-omt --real-media`.
- `npm run test:e2e:blocked` — blocked Electron suites tracked in `docs/superpowers/plans/README.md` (`settings`, `dock`, `popout`, `layout`, `layouts`, `tour`, `update`, `new-event`, `mixer`, `app-scheme`).
- Single suites: `npm run test:e2e` (`smoke`), `test:e2e:network`, `test:e2e:web`, `test:e2e:web-bridge`, `test:e2e:native`, `test:e2e:preview`, `test:e2e:clicker`, `test:e2e:settings`, `test:e2e:mixer`, `test:e2e:layout`, `test:e2e:dock`, `test:e2e:popout`, `test:e2e:layouts`, `test:e2e:tour`, `test:e2e:update`, `test:e2e:new-event`, `test:e2e:journey`, `test:e2e:real-media`, `test:e2e:app-scheme`, `test:e2e:soak`, `test:e2e:import-lag`, `test:e2e:output-pixels`, `test:e2e:slide-latency`, `test:e2e:keep-awake`, `test:e2e:zoom`, `test:e2e:file-paths`, `test:e2e:web-sound` (shows windows and plays sound).
- Real-window / real-helper diagnostics (owner approval required before running): `test:e2e:web-bridge:real`, `test:e2e:web-bridge:canvas`, `test:e2e:native:open`, `test:e2e:native:engine`, `test:e2e:native:win`, `test:packaged`.

What the less obvious suites cover:

- `web-bridge`: the WebView2 path with `FakeWebEngine` (take, helper killed, HOLD, restart, reopen). `web-bridge:real`: diagnostic with the real Windows helper (prints deck status, `desktopCapturer` windows and a capture test). `web-bridge:canvas`: real helper; a canvas larger than the screen still captures the whole page and Interact clicks land right.
- `journey-show` (`test:e2e:journey`): imports PPT, PDF, video, image and KV and checks both outputs after every step. `test:e2e:real-media` runs it with the owner's files from `BRIDGECAST_TEST_MEDIA`.
- `dock` (`test:e2e:dock`): its random walk (`e2e/dock-walk.mjs`) runs on the Rust app in `dock.yml`: on a pull request that changes the dock, every night with new seeds, and by hand. `tauri.yml` runs the suite without it (`DOCK_SEEDS=0`).
- `media-omt --real-media`: sound and level meter with no output and with OMT only.
- `web-sound` (`test:e2e:web-sound`): Windows only, real web helper and an audio device, **audible**: a web deck is heard once and Mute, Black, KV and the route rule it. Skipped in quiet mode; CI runs it on the Rust app with a virtual audio device (`tauri.yml`, called by `ci.yml`). On the owner's PC only with their yes.
- `web-snapshot`: Windows only, real web helper: a page whose snapshot takes seconds leaves air without HOLD and without a new helper, and a helper that hangs is still replaced. Skipped in quiet mode; `tauri.yml` (called by `ci.yml`) runs it.
- `web-helper`: Windows only, drives the real web helper by itself, without an app: reload while loading, clicks after a quick size change, a pop-up with the focus, the log line of a hang. Skipped in quiet mode; `tauri.yml` runs it.
- `native`: the native slideshow with `FakeEngine` (`PPT_ENGINE_FAKE=1`). The PowerPoint bridge, window capture and sound pipe are Windows-only and not covered by it.

## 2. Running the Electron and Tauri drivers

Suites migrated to `e2e/driver/index.mjs` call `launchApp(options)` and accept `--backend=electron|tauri` or `E2E_BACKEND=electron|tauri` (default: `electron`).

- **Electron driver** (`e2e/driver/electron.mjs` wrapping `e2e/launch.mjs`):
  - Every Electron suite launches through `launchElectron` in `e2e/launch.mjs`, directly or through the driver. A new suite does the same.
  - Spreads `linuxArgs` from `e2e/launch-args.mjs` (`--ozone-platform=x11` on Linux; required on Wayland or self-relaunch drops Playwright's connection).
  - Defaults to quiet mode (`PPT_QUIET_E2E=1`: off-screen, unfocusable, taskbar-free, muted windows; ignored in packaged builds). Pass `--show-windows` or `PPT_QUIET_E2E=0` to show windows for debugging or checks requiring visible windows.
  - Headless Linux: `xvfb-run -a -s '-screen 0 2560x1440x24' npm run test:e2e:web`.
- **Tauri driver** (`e2e/driver/tauri.mjs`, orchestrated by `e2e/driver/run-suites.mjs`, Windows-only in phase 1):
  - Connects via WebView2 CDP (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port>`, plus `--mute-audio` in quiet mode) + Playwright `chromium.connectOverCDP()` + opt-in localhost Rust control server (`tauri/src-tauri/src/control.rs`, compiled only under `--features e2e`).
  - Binary path: `BRIDGECAST_TAURI_BIN`, or `<CARGO_TARGET_DIR|C:\Users\PC\.cache\bridgecast-target>\debug\bridgecast-tauri.exe`.
  - Build once: `npm run build:tauri:e2e`.
  - Run all moved suites: `npm run test:e2e:tauri` (builds if needed).
  - Run one suite reusing the binary: `npm run test:e2e:tauri -- --no-build smoke` or `node e2e/smoke.mjs --backend=tauri`.
  - Debug stderr: `E2E_ECHO_STDERR=1`.
  - Quiet launches of both apps start `e2e/driver/screen-guard.ps1`, which fails the suite when a window shows on a real display.
  - Never skips silently: missing Rust capabilities throw `TAURI_GAP [<feature>]: <reason>`.

### Test environment flags

| Flag | Purpose |
| --- | --- |
| `PPT_QUIET_E2E=1` | Quiet E2E mode (default on via `e2e/launch.mjs`; ignored in packaged builds) |
| `PPT_OUTPUT_DUMP` | Path for E2E state dump / enables debug globals (`__pptWeb`, `__pptOmt`, etc.) |
| `PPT_OMT_FAKE=1` | Fake OMT binding instead of native `libomt` |
| `PPT_NDI_FAKE=1\|missing` | Fake NDI binding or simulate missing NDI runtime |
| `PPT_ENGINE_FAKE=1` | `FakeEngine` instead of PowerPoint, and `FakeWebEngine` instead of `web-bridge` |
| `PPT_KEY_HOOK_FAKE=1\|missing` | Fake clicker hook (only active with `PPT_OUTPUT_DUMP`; without it tests have no hook). Main side: `src/main/clicker.ts`, `key-hook.ts` |
| `PPT_WEB_BACKEND=electron` | Force Electron page backend on Windows instead of WebView2 (Tauri: turns the web helper off) |
| `PPT_ENGINE_REAL=1` | Tauri under test: the real PowerPoint engine (owner approval) |
| `PPT_WEB_REAL=1` | Tauri under test: the real web helper |
| `PPT_BRIDGE_FORCE_WGC=1` | Force WGC mirror fallback in `ppt-bridge` |
| `PPT_SHARE_USER_DATA` | Override user data directory (isolated temp folder in E2E) |
| `PPT_LIBOMT_DIR` | Override native OMT library directory in dev |

## 3. Console guard and allowlist rules

Every E2E suite attaches `installConsoleGuard(app)` from `e2e/console-guard.mjs`. It collects `console.error`, `pageerror`, page `crash`, and main-process `render-process-gone` / `child-process-gone` events across every window and fails the run if any error is unallowed.

- **Strict allowlist rule (`e2e/allowed-console-errors.json`):** Never add a pattern to silence a real bug or make a failing suite pass. Only deliberate test-injected failures (e.g., forced HDMI/OMT renderer crash, broken PDF fixture, deleted video file) may be allowlisted, and every entry must include:
  1. `suites`: exact suite filenames where the error is deliberately triggered.
  2. `pattern`: narrow regex matching only that expected error.
  3. `reason`: explicit justification naming the deliberate failure and fallback behavior.

## 4. Feature inventory and matrix integration

- Run `npm run check:features` (or `npm run verify:docs`) after touching `FEATURES.md`, `docs/features/*.md`, `docs/test-checklist.md`, or E2E `check(...)` messages.
- `scripts/check-features.mjs` validates every `Code`, `Spec`, `Tests`, and `Manual` path, every `[auto: suite › "check message"]` literal against `e2e/*.mjs`, and every `[manual: test-checklist › "## heading"]` against `docs/test-checklist.md`.
- After changing acceptance criteria or E2E suites, regenerate `docs/migration/test-matrix.md` via `node scripts/generate-test-matrix.mjs` — never edit `test-matrix.md` by hand.
