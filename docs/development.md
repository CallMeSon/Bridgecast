# Development guide

How to set up, run, test and ship Bridgecast, and the conventions the code follows.

## Requirements

- **Node.js 22 + npm** (the CI version; Electron 45 is the runtime).
- **Windows** is the shipping platform and **Linux** is supported; macOS is beta. See the
  support matrix in [`PRODUCT.md`](../PRODUCT.md).
- Optional per platform:
  - Windows: Microsoft PowerPoint (PPTX import and native playback), .NET SDK for the C# helpers.
  - Linux: LibreOffice Impress + `python3-uno` (PPTX import and native playback), the
    GStreamer codecs for video inside slides.
  - macOS: Microsoft PowerPoint or Keynote (PPTX → PDF conversion), Xcode for the Swift helper.

## Setup

```bash
npm install
```

`postinstall` runs `electron-builder install-app-deps` (koffi is the native module).

## Commands

### Everyday

| Command                  | What it does                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------- |
| `npm run dev`            | electron-vite dev (passes `--ozone-platform=x11`)                                     |
| `npm run typecheck`      | `typecheck:node` + `typecheck:web` (two tsconfigs)                                    |
| `npm test`               | Vitest, `src/**/*.test.ts(x)` and `scripts/**/*.test.mjs`, node environment, no jsdom |
| `npm run check:features` | Validate `FEATURES.md` and `docs/features/` against code and tests                    |
| `npm run lint`           | ESLint (cached)                                                                       |
| `npm run format`         | Prettier: no semicolons, single quotes, width 100                                     |
| `npm run build`          | Typecheck, then electron-vite build                                                   |

Single test file or test:

```bash
npx vitest run src/shared/program.test.ts
npx vitest run src/shared/program.test.ts -t "next takes the pending position"
```

### E2E (Playwright driving the built Electron app)

Every `test:e2e*` script builds first. On Linux every launch spreads `linuxArgs` from
`e2e/launch-args.mjs` (`--ozone-platform=x11` is required on Wayland, or the app's
self-relaunch drops Playwright's connection).

| Command                                                   | Script                                                                |
| --------------------------------------------------------- | --------------------------------------------------------------------- |
| `npm run test:e2e`                                        | `smoke.mjs`                                                           |
| `npm run test:e2e:network`                                | OMT + NDI with fakes                                                  |
| `npm run test:e2e:web`                                    | web decks                                                             |
| `npm run test:e2e:web-bridge`                             | WebView2 path with the fake engine                                    |
| `npm run test:e2e:web-bridge:real`                        | diagnostic with the real Windows helper                               |
| `npm run test:e2e:web-bridge:canvas`                      | real helper: canvas larger than the screen                            |
| `npm run test:e2e:native`                                 | native slideshow with `FakeEngine`                                    |
| `npm run test:e2e:native:win`                             | native slideshow with real PowerPoint (Windows)                       |
| `npm run test:e2e:native:open`                            | `native-real-open.mjs` (Windows, real PowerPoint)                     |
| `npm run test:e2e:journey`, `:real-media`                 | the show journey; `:real-media` uses files in `BRIDGECAST_TEST_MEDIA` |
| `npm run test:e2e:settings`                               | settings                                                              |
| `npm run test:e2e:layout`, `:layouts`, `:dock`, `:popout` | dockable layout                                                       |
| `npm run test:e2e:media-omt`                              | sound and level meter with OMT                                        |
| `npm run test:e2e:mixer`                                  | audio mixer                                                           |
| `npm run test:e2e:clicker`                                | clicker                                                               |
| `npm run test:e2e:new-event`                              | new event dialog                                                      |
| `npm run test:e2e:tour`                                   | first-run tour                                                        |
| `npm run test:e2e:update`                                 | auto-update with a fake engine                                        |
| `npm run test:e2e:app-scheme`                             | `app://` protocol                                                     |
| `npm run test:e2e:import-lag`, `:soak`                    | performance/long-run checks                                           |
| `npm run test:e2e:all`                                    | local Windows: the CI suites plus clicker, journey and media-omt      |
| `npm run test:e2e:ci`                                     | the CI suites (Electron); `-- smoke web` runs only these              |
| `npm run test:e2e:blocked`                                | the suites that CI does not require                                   |
| `npm run test:packaged`                                   | against an installed build                                            |

Headless Linux:

```bash
xvfb-run -a -s '-screen 0 2560x1440x24' npm run test:e2e:web
```

### CI

`.github/workflows/ci.yml` runs on every non-draft PR to `main` (and by hand, not on push to
`main`): `static` (from `quick.yml`: `check:features`, typecheck, unit tests, lint and helper
self-test) and the Rust app (`tauri.yml`) side by side. A PR that changes only Markdown, `docs/` or
`site/` runs `static` only. See [`tauri/README.md`](../tauri/README.md) for the Electron 0.6.1
freeze policy. `quick.yml` is the short answer while you work: the static checks and only the
suites you name, on one app (and keeps `electron` for emergency repairs):

```bash
gh workflow run quick.yml --ref <branch> -f suite="settings zoom" -f app=tauri
```

The groups are in `e2e/driver/run-suites.mjs`, balanced by the times in the summaries. Other
workflows: `tauri.yml` (called by `ci.yml`, also runnable by hand), `dock.yml` (below), `mac.yml`
and `mac-bridge.yml` (macOS), `windows-beta.yml`, `nightly.yml` (Rust soak on Windows), `site.yml`
(web pages).

`dock.yml` runs the dock suite with its random walk on the Rust app, which takes 8 minutes: on a PR
that changes the dock, every night and by hand. `tauri.yml` runs the dock suite without the walk.
The night plays new seeds and opens an issue when it fails; the failed check names its seed, and
`DOCK_SEED=<n>` plays that one again.

### Native helpers

| Command                        | Helper                                                 |
| ------------------------------ | ------------------------------------------------------ |
| `npm run build:bridge`         | `native/ppt-bridge` (works on Linux with the .NET SDK) |
| `npm run build:web-bridge`     | `native/web-bridge` (bash)                             |
| `npm run build:web-bridge:win` | same, PowerShell                                       |
| `npm run build:key-bridge`     | `native/key-bridge` (bash)                             |
| `npm run build:key-bridge:win` | same, PowerShell                                       |

Package them before building an installer; `electron-builder.yml` copies their output.

### Packaging and release

| Command                 | Result                                                |
| ----------------------- | ----------------------------------------------------- |
| `npm run build:unpack`  | unpacked app in `dist/`                               |
| `npm run build:win`     | NSIS installer                                        |
| `npm run build:linux`   | AppImage + `.deb`                                     |
| `npm run build:mac`     | macOS build (not published)                           |
| `npm run release:win`   | build + publish Windows artifacts to GitHub           |
| `npm run release:linux` | build + publish Linux artifacts to GitHub             |
| `npm run release`       | dry run: prints what it would do (`--publish` to act) |

Releases are described in [`README.md`](../README.md#releases). Each OS publishes only its own
files to GitHub release `vX.Y.Z`; a version may exist for one OS only. Check with
`node scripts/release.mjs --check X.Y.Z [--win|--linux]` before announcing it.

## Testing strategy

| Layer       | Tool                  | Where                 | What it covers                                                                   |
| ----------- | --------------------- | --------------------- | -------------------------------------------------------------------------------- |
| Unit        | Vitest (node)         | `src/**/*.test.ts(x)` | Reducer, sanitizers, layout math, protocols, library, state gates                |
| E2E         | Playwright + Electron | `e2e/*.mjs`           | Real windows, IPC, HDMI planning, web/network/native paths with fakes            |
| Integration | Vitest                | `test/integration`    | With a real LibreOffice (skipped when `soffice` is missing)                      |
| Native      | helper self-tests     | `native/*`            | `key-bridge.exe --selftest`, `dotnet build`, `swift test`, `python3 -m unittest` |

Rules the suite lives by:

- **Logic that needs testing is extracted into a plain `.ts` module** next to its
  component (`components/pdf-page.ts`, `dock/panels.ts`, `model.ts`) and tested in the
  node environment. There is no jsdom.
- **No real PowerPoint/NDI/OMT/WebView2 needed for the default suites**: fakes are
  selected by environment flags (below).
- **Windows-only behavior is usually unverified on real hardware.** Say so in the docs
  and add a line to [`test-checklist.md`](test-checklist.md).

## Environment flags

| Flag                              | Effect                                                                                        |
| --------------------------------- | --------------------------------------------------------------------------------------------- |
| `PPT_SHARE_USER_DATA=<dir>`       | Use this data folder (instead of `bridgecast`/`bridgecast-dev`)                               |
| `PPT_OUTPUT_DUMP`                 | e2e/debug state dump and `globalThis` debug hooks                                             |
| `PPT_SKIP_HOME=1`                 | Operator window opens on the console, not Home                                                |
| `PPT_SKIP_TOUR=1`                 | No first-run tour                                                                             |
| `PPT_ENGINE_FAKE=1`               | `FakeEngine` instead of PowerPoint/LibreOffice, and `FakeWebEngine` instead of the web helper |
| `PPT_OMT_FAKE=1`                  | Recording fake for OMT                                                                        |
| `PPT_NDI_FAKE=1` / `missing`      | Recording fake for NDI / simulate an absent NDI Runtime                                       |
| `PPT_NET_FAKE_RECEIVERS=<n>`      | Number of fake receivers in the network worker                                                |
| `PPT_WEB_BACKEND=electron`        | Force Electron's page window for web decks (even on Windows)                                  |
| `PPT_KEY_HOOK_FAKE=1` / `missing` | Fake keyboard hook / no hook (only with `PPT_OUTPUT_DUMP`)                                    |
| `PPT_UPDATE_FAKE=1`               | Fake update engine                                                                            |
| `PPT_ADBLOCK=0`                   | Turn off web ad/tracker blocking                                                              |
| `PPT_LIBOMT_DIR=<dir>`            | (dev) Folder holding `libomt` and `libvmx`                                                    |
| `PPT_BRIDGE_FORCE_WGC=1`          | Force the WGC mirror instead of the DWM thumbnail (ppt-bridge testing)                        |
| `PPT_BRIDGE_LOCAL_MUTE=1`         | ppt-bridge: mute local PowerPoint sound while capturing                                       |
| `BRIDGECAST_NO_UPDATE_CHECK=1`    | Turn off the update check entirely                                                            |
| `ELECTRON_RENDERER_URL`           | Set by electron-vite in dev; the renderer dev server URL                                      |
| `XDG_SESSION_TYPE`                | Read (never set) for the Wayland/X11 decision                                                 |

## Conventions

- **TypeScript everywhere.** Renderer code is React 19 function components and hooks.
- **Formatting:** Prettier with no semicolons, single quotes, 100 columns. `npm run format`
  before committing.
- **Lint:** ESLint. `npm run lint` must pass; CI runs it.
- **Pure logic first.** If code has a decision in it, move it to a plain `.ts` module and
  give it a node test. Components wire state to the DOM.
- **Untrusted input.** Everything from the renderer, a file or the network is validated
  and sanitized in main (`sanitize*`, `isUuid`, `assertString`).
- **Atomic writes** for every JSON file.
- **IPC-first changes:** contract (`src/shared/ipc.ts`) → main handler → preload → renderer;
  see [ipc.md](ipc.md).
- **UI changes follow the design system:** controls come from
  `src/renderer/src/components/ui/`, Tailwind scans only that folder, and new looks are a
  `ui` component, never a class in `app.css`. Read [`DESIGN.md`](../DESIGN.md) and
  `.claude/skills/bridgecast-ui/SKILL.md` first.
- **User-facing copy is English and actionable:** every error names the problem and the
  recovery action.
- **Comments in English**, explaining why, not what.

## Debugging

- DevTools are available in dev builds.
- `PPT_OUTPUT_DUMP=1` exposes debug objects (`__pptHdmi`, network and slideshow state) and
  the state dump e2e scripts read.
- Web deck problems are logged to `<userData>/web.log`.
- Main process logs go to the terminal that started the app.
- E2E failures: Playwright traces/screenshots are written where the script puts them;
  `xvfb-run` output shows renderer console errors.
- A blank window on Wayland means the X11 flag was lost: use `npm run dev` or the
  `linuxArgs` helper.

Common problems:

| Symptom                                                 | Cause / fix                                                        |
| ------------------------------------------------------- | ------------------------------------------------------------------ |
| Blank operator window (Wayland)                         | app restarted on X11 but the dev server died; use `npm run dev`    |
| "OMT could not start: its library is missing"           | `libomt`/`libvmx` not in `resources/omt` (or `PPT_LIBOMT_DIR`)     |
| "NDI could not start: the NDI Runtime is not installed" | install it from ndi.video                                          |
| Web deck stuck Loading                                  | helper/runtime missing → Electron fallback; check `web.log`        |
| PPTX import fails                                       | PowerPoint (Windows) or LibreOffice (Linux) not installed          |
| Native deck shows still images                          | engine not ready/not installed; the chip says Fallback             |
| No HDMI output                                          | no second display, or the target display holds the operator window |

## Adding a feature

1. Read the affected entries in [`FEATURES.md`](../FEATURES.md) and [`features/`](features/);
   for UI also [`DESIGN.md`](../DESIGN.md). Changing or removing recorded behaviour needs the
   owner's approval. Follow `.claude/skills/bridgecast-workflow/SKILL.md`.
2. Decide where the logic belongs: `src/shared/` if both sides need it, `src/main/` if it
   touches disk/windows/native, renderer `.ts` if it is a view model.
3. If the renderer must talk to main: contract → handler → preload → UI ([ipc.md](ipc.md)).
4. Write the pure logic with its unit test; add or extend an e2e script for the flow.
5. Run `npm run check:features`, `npm run typecheck`, `npm test`, `npm run lint` and the
   affected e2e suite.
6. Update the docs you touched (`docs/features/`, `docs/subsystems/`, `ipc.md`,
   `data-and-storage.md`).

## Platform support at a glance

| Feature                        | Windows                     | Linux                        | macOS                                               |
| ------------------------------ | --------------------------- | ---------------------------- | --------------------------------------------------- |
| Operator console, HDMI, canvas | yes                         | yes                          | yes                                                 |
| PPTX import                    | PowerPoint COM              | LibreOffice                  | PowerPoint/Keynote/LibreOffice → PDF                |
| Native playback                | PowerPoint (`ppt-bridge`)   | LibreOffice (`lo-bridge`)    | PowerPoint for Mac (`mac-ppt-bridge`), not verified |
| Web decks                      | WebView2 helper or Electron | Electron, or Chrome (opt-in) | Electron                                            |
| OMT / NDI                      | libraries needed            | libraries needed             | libraries needed                                    |
| Background clicker             | `key-bridge.exe`            | global shortcuts             | global shortcuts                                    |
| HDMI desktop guard             | no                          | GNOME only                   | no                                                  |
| Auto-update                    | NSIS                        | AppImage, `.deb`             | no UI                                               |
| Shipped                        | yes                         | yes                          | beta, not field-checked                             |
