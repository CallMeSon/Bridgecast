#!/usr/bin/env node
/**
 * Generates docs/migration/test-matrix.md from:
 * - e2e/*.mjs and e2e/driver/run-tauri.mjs (moved suites)
 * - package.json (test:e2e:ci, test:e2e:all, test:e2e:blocked)
 * - FEATURES.md and docs/features/*.md (all 50 features and all 824 acceptance criteria)
 *
 * Run: node scripts/generate-test-matrix.mjs
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseFeatures, parseIndex } from './check-features.mjs'
import { MOVED_SUITES } from '../e2e/driver/run-tauri.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

const HELPERS = new Set([
  'console-guard.mjs',
  'frames.mjs',
  'launch-args.mjs',
  'launch.mjs',
  'select.mjs'
])

/** Metadata per runnable E2E suite in e2e/. */
const SUITE_META = {
  smoke: {
    group: 'CI gate',
    electron: 'Pass (CI + local)',
    tauri: 'Fail (32 ok; hits HDMI gap)',
    missing:
      'HDMI display enumeration & fakeDisplays (`display-output.ts`), folder/video/PPTX import queue (`decks:import`, `addMedia`), crash recovery'
  },
  network: {
    group: 'CI gate',
    electron: 'Pass (CI)',
    tauri: 'Not moved',
    missing:
      'OMT/NDI fake bindings, offscreen network output window, frame clock, OMT/NDI settings & status IPC, audio route/tap'
  },
  web: {
    group: 'CI gate',
    electron: 'Pass (CI)',
    tauri: 'Not moved',
    missing:
      'WebHost, web deck CRUD, Prepare window, HOLD/reload/nav, zoom/interact, web capture & audio'
  },
  'web-bridge': {
    group: 'CI gate',
    electron: 'Pass (CI)',
    tauri: 'Not moved',
    missing: 'WebEngineSupervisor, FakeWebEngine hook, web-bridge.exe integration in Rust core'
  },
  native: {
    group: 'CI gate',
    electron: 'Pass (CI)',
    tauri: 'Not moved',
    missing:
      'SlideShowManager, FakeEngine hook, heartbeat/fallback, deck edit/revert, PowerPoint audio pipe'
  },
  preview: {
    group: 'CI gate',
    electron: 'Pass (CI + local)',
    tauri: 'Fail (0 ok; seeded library loads, hits HDMI gap)',
    missing:
      'HDMI display enumeration & fakeDisplays, offscreen OMT output window, FakeEngine, clicker hook'
  },
  clicker: {
    group: 'Local Windows (`test:e2e:all`)',
    electron: 'Pass (local Windows)',
    tauri: 'Not moved',
    missing: 'key-bridge.exe supervision, exclusive clicker hook, clicker settings & focus tracking'
  },
  'journey-show': {
    group: 'Local Windows (`test:e2e:all`, real media)',
    electron: 'Pass (local Windows)',
    tauri: 'Not moved',
    missing:
      'Full PPT/PDF/video/image/KV import queue, HDMI + OMT outputs, native slideshow, real media playback'
  },
  'media-omt': {
    group: 'Local Windows (`test:e2e:all`, real media)',
    electron: 'Pass (local Windows)',
    tauri: 'Not moved',
    missing: 'OMT offscreen audio tap, AudioWorklet level meter, media playback & route switching'
  },
  settings: {
    group: 'Blocked (#18)',
    electron: 'Pass (local Windows; #18 on Linux CI)',
    tauri: 'Pass (39/39 ok)',
    missing: '—'
  },
  dock: {
    group: 'Blocked (#17)',
    electron: 'Blocked (#17, flaky)',
    tauri: 'Not moved',
    missing: 'Window resize hooks, library/event persistence across reloads'
  },
  popout: {
    group: 'Blocked (#16)',
    electron: 'Blocked (#16)',
    tauri: 'Not moved',
    missing: 'Pop-out window policy (`popout.html`), multi-window Tauri pop-out support'
  },
  layout: {
    group: 'Blocked (#15)',
    electron: 'Blocked (#15)',
    tauri: 'Not moved',
    missing:
      'Event creation, PDF/video/web deck import, KV upload, deck rename, window resize sweep'
  },
  layouts: {
    group: 'Blocked (#19)',
    electron: 'Blocked (#19)',
    tauri: 'Not moved',
    missing: 'Window resize hooks, saved layout persistence & preset reload checks'
  },
  tour: {
    group: 'Blocked (#20)',
    electron: 'Pass (local Windows; #20 on Linux CI)',
    tauri: 'Pass (21/21 ok)',
    missing: '—'
  },
  update: {
    group: 'Blocked (#21)',
    electron: 'Blocked (#21)',
    tauri: 'Not moved',
    missing: 'Tauri updater plugin (`latest.json`), update status/download/skip IPC'
  },
  'new-event': {
    group: 'Blocked (#22)',
    electron: 'Pass (local Windows; #22 on Linux CI)',
    tauri: 'Pass (37/37 ok)',
    missing: '—'
  },
  mixer: {
    group: 'Blocked (#24)',
    electron: 'Blocked (#24)',
    tauri: 'Not moved',
    missing: 'Audio mixer IPC, deck volume/mute persistence, Web Audio / Rust audio routing'
  },
  'app-scheme': {
    group: 'Blocked (#25)',
    electron: 'Blocked (#25)',
    tauri: 'Not moved',
    missing:
      'Electron `app://` protocol security check (on Tauri replaced by `tauri://` / `http://tauri.localhost` + `slide://` protocol tests)'
  },
  'display-mode': {
    group: 'Manual / diagnostic',
    electron: 'Manual (Windows)',
    tauri: 'Not moved',
    missing: 'OS display mode / Extend vs Duplicate detection & HDMI placement'
  },
  'import-lag': {
    group: 'Manual / perf',
    electron: 'Manual',
    tauri: 'Not moved',
    missing: 'Import queue background worker & live responsiveness under import'
  },
  'native-real': {
    group: 'Manual / real PowerPoint (Windows)',
    electron: 'Manual (Windows)',
    tauri: 'Not moved',
    missing: 'Production SlideShowManager driving `ppt-bridge.exe` + WGC + audio pipe'
  },
  'native-real-open': {
    group: 'Manual / real PowerPoint (Windows)',
    electron: 'Manual (Windows)',
    tauri: 'Not moved',
    missing: 'Production SlideShowManager + PowerPoint open-file safety'
  },
  packaged: {
    group: 'Manual / release artifact',
    electron: 'Manual (packaged)',
    tauri: 'Not moved',
    missing: 'Packaged Tauri release binary + NSIS bundle smoke check'
  },
  soak: {
    group: 'Nightly soak',
    electron: 'Nightly CI',
    tauri: 'Not moved',
    missing: 'Long-running slide/video/OMT/memory stability on Tauri'
  },
  'web-bridge-real': {
    group: 'Manual / real WebView2 helper (Windows)',
    electron: 'Manual (Windows)',
    tauri: 'Not moved',
    missing: 'Real `web-bridge.exe` integration + WGC capture in Rust core'
  },
  'web-bridge-canvas-real': {
    group: 'Manual / real WebView2 helper (Windows)',
    electron: 'Manual (Windows)',
    tauri: 'Not moved',
    missing: 'Real `web-bridge.exe` oversized canvas capture + interact coordinate mapping'
  },
  'web-linux-real': {
    group: 'Manual / Linux Chrome helper',
    electron: 'Manual (Linux)',
    tauri: 'Not moved (Windows-first)',
    missing: 'Linux Chrome helper (`web-bridge-linux`) — deferred past Windows phase 1'
  },
  'web-regression': {
    group: 'Manual / web regression',
    electron: 'Manual',
    tauri: 'Not moved',
    missing: 'WebHost lifecycle, capture fallback & HOLD regressions'
  }
}

/** High-level Rust gap note per feature area for AC rows. */
const AREA_TAURI_GAP = {
  'never-on-screen':
    'HDMI display/window lifecycle, crash recovery, web HOLD/fallback, native fallback not yet ported',
  'show-control':
    'Core `program-rs` reducer, library & sections are wired; HDMI output window & preview checks pending HDMI port',
  output:
    'OS display enumeration, HDMI placement/guard & OMT/NDI frame pipelines not yet ported',
  sound:
    'Settings & deck audio persistence wired; WebView2/Rust audio mixer, level meter & OMT/PPT sound pipes not yet ported',
  decks:
    'Library persistence (`events.json`, `deck.json`), sections, KV, `addRendered`/`stagePage` wired; folder/video/PPTX `importDecks` & edit/revert pending',
  'web-decks':
    'WebHost, `web-bridge.exe` supervision, Prepare window, HOLD & interact not yet ported',
  events:
    'Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air flow wired; HDMI output checks pending',
  workspace:
    'Settings persistence, Electron `Local Storage` layout migration, Home & first-run tour wired; pop-out windows & updater pending',
  clicker:
    'Clicker settings persistence (`globalClicker`, `clickerKeys`) wired; `key-bridge.exe` hook daemon & focus gating pending'
}

/** Smoke checks that actually passed in the live Tauri run (`npm run test:e2e:tauri -- smoke`). */
const TAURI_SMOKE_PASSED = new Set([
  'empty app shows STANDBY',
  'empty strip',
  'a first run opens on Home, not the console',
  'Home opens with the Welcome hero and the Bridgecast logo',
  'Home shows the Getting started checklist',
  'the first checklist step (Create an event) is not done yet',
  'creating an event from Home shows the console',
  'the event created on Home is open in the console',
  'a slide is on air',
  'the on-air event has a live tab',
  'the live tab has no × button',
  'Delete on the live tab leaves the tab and the output alone',
  'a middle click on the live tab leaves the tab and the output alone',
  'ArrowRight after a click on Fade takes the next slide and the transition stays Fade',
  'Controls has no Off air button',
  'the header confirm says Take off air and opens with Cancel focused',
  'the Off air alert blocks show keys and ignores a click outside',
  'Cancel on the header Off air leaves the output live',
  'Home shows the on-air banner',
  'on air, Back to console and New event are primary',
  'the confirm names the event and says the output goes to STANDBY',
  'the Off air question is a modal alert dialog',
  'a click on the scrim leaves the focus in the Off air alert',
  'Off air alert: Escape cancels, Home keys stayed out, focus is back on the button',
  'a click outside the Off air alert does not close it',
  'Escape cancels the Off air alert after a click on its text',
  'Cancel closes the confirm and leaves the output live',
  'Off air returns the output to STANDBY, not Black, and no tab is live',
  'the console shows STANDBY after Off air',
  'the tab after Off air has an × button',
  'the header has no Off air button while nothing is on air',
  'a middle click on the tab after Off air closes it'
])

/** Moved suites that passed 100% on Tauri. */
const TAURI_PASSING_SUITES = new Set(['settings', 'new-event', 'tour'])

function escCell(text) {
  return String(text ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim()
}

const movedSet = new Set(MOVED_SUITES)
const e2eFiles = fs
  .readdirSync(path.join(root, 'e2e'))
  .filter((f) => f.endsWith('.mjs') && !HELPERS.has(f))
  .sort()

// Load all features & ACs from FEATURES.md + docs/features/*.md
const idx = parseIndex(fs.readFileSync(path.join(root, 'FEATURES.md'), 'utf8'))
const areaFiles = [...new Set(idx.rows.map((r) => r.areaFile))]
const areasData = []
const acCountBySuite = new Map()
let totalAC = 0
let totalAuto = 0
let totalBlocked = 0
let totalManual = 0
let totalNone = 0
let totalMovedAuto = 0
let totalTauriPass = 0

for (const areaFile of areaFiles) {
  const area = path.basename(areaFile, '.md')
  const parsed = parseFeatures(fs.readFileSync(path.join(root, areaFile), 'utf8'))
  const rows = []
  for (const f of parsed.features) {
    for (const ac of f.acceptance) {
      totalAC++
      const autoTag = ac.tags.find((t) => t.kind === 'auto')
      const blockedTag = ac.tags.find((t) => t.kind === 'auto-blocked')
      const manualTag = ac.tags.find((t) => t.kind === 'manual')
      const noneTag = ac.tags.find((t) => t.kind === 'none')

      let checkDesc = ''
      let suiteName = null
      let suiteMoved = '—'
      let electronStatus = ''
      let tauriStatus = ''
      let missing = ''

      if (autoTag) {
        totalAuto++
        const [rawSuite, rawMsg] = autoTag.ref.split(' › ')
        suiteName = rawSuite.replace(/^e2e\//, '').replace(/\.mjs$/, '')
        const msg = rawMsg ? rawMsg.replace(/^"|"$/g, '') : ''
        acCountBySuite.set(suiteName, (acCountBySuite.get(suiteName) ?? 0) + 1)
        checkDesc = `\`auto\`: \`${suiteName}\` › "${msg}"`
        const isMoved = movedSet.has(suiteName)
        suiteMoved = isMoved ? 'Yes' : 'No'
        if (isMoved) totalMovedAuto++
        electronStatus = SUITE_META[suiteName]?.electron ?? 'Pass'
        if (!isMoved) {
          tauriStatus = 'Not moved'
          missing = SUITE_META[suiteName]?.missing ?? AREA_TAURI_GAP[area] ?? 'Not ported yet'
        } else if (
          TAURI_PASSING_SUITES.has(suiteName) ||
          (suiteName === 'smoke' && TAURI_SMOKE_PASSED.has(msg))
        ) {
          totalTauriPass++
          tauriStatus = 'Pass'
          missing = '—'
        } else {
          tauriStatus = 'Fail (expected gap)'
          missing = AREA_TAURI_GAP[area] ?? 'Not ported yet'
        }
      } else if (blockedTag) {
        totalBlocked++
        checkDesc = `\`auto-blocked\`: ${blockedTag.ref}`
        suiteMoved = 'Blocked'
        electronStatus = `Blocked (${blockedTag.ref})`
        tauriStatus = 'Not moved'
        missing = AREA_TAURI_GAP[area] ?? 'Not ported yet'
      } else if (manualTag) {
        totalManual++
        checkDesc = `\`manual\`: ${manualTag.ref}`
        suiteMoved = 'Manual'
        electronStatus = 'Manual checklist'
        tauriStatus = 'Manual (pending port)'
        missing = AREA_TAURI_GAP[area] ?? 'Not ported yet'
      } else if (noneTag) {
        totalNone++
        checkDesc = '`none` (backlog)'
        suiteMoved = 'Unverified'
        electronStatus = 'Unverified'
        tauriStatus = 'Unverified'
        missing = AREA_TAURI_GAP[area] ?? 'Not ported yet'
      }

      rows.push({
        acId: ac.id,
        featureId: f.id,
        featureTitle: f.title,
        platform: ac.platform ?? 'All',
        checkDesc,
        suiteMoved,
        electronStatus,
        tauriStatus,
        missing
      })
    }
  }
  areasData.push({ area, areaFile, rows })
}

const out = []
out.push('# Bridgecast Rust / Tauri 2 Migration — E2E & Acceptance Criteria Matrix')
out.push('')
out.push(
  'Tracks every E2E suite in `e2e/` and every acceptance criterion in `FEATURES.md` (`docs/features/*.md`) against both the shipping **Electron** app and the **Tauri 2** app in `tauri/`.'
)
out.push('')
out.push(
  '> **Rule:** Electron remains the shipping product until Tauri passes every E2E suite, every automated acceptance criterion, and an owner field check at a real event. On Tauri, a moved suite never skips silently: it either passes or fails with the exact missing capability (`TAURI_GAP [...]` or assertion failure).'
)
out.push('')
out.push('## Shared Driver Architecture & Backend Choice')
out.push('')
out.push(
  '- **Driver layer:** `e2e/driver/` (`index.mjs`, `electron.mjs`, `tauri.mjs`, `png.mjs`, `run-tauri.mjs`). Suites call `launchApp(options)` instead of `launchElectron(options)` and use backend-agnostic methods (`setWindowSize`, `evalInWindow`, `captureWindowPng`, `sampleWindowPixels`, `setFakeDisplays`, `setDispatchError`, etc.) with pure-Node PNG encoding/decoding (`png.mjs`, zero external dependencies).'
)
out.push(
  '- **Chosen Tauri backend: WebView2 CDP (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port> --mute-audio`) + Playwright `chromium.connectOverCDP()` + opt-in localhost Rust control API (`tauri/src-tauri/src/control.rs`, compiled only under `--features e2e`).**'
)
out.push('  - **Why this over `tauri-driver` + `msedgedriver` (WebDriver / WebdriverIO):**')
out.push(
  '    1. **Zero suite rewrite & zero new npm dependencies:** Reuses Playwright 1.64.1 and every existing `Page` API (`locator`, `getByRole`, `setInputFiles`, `waitForFunction`, `screenshot`, `console`/`pageerror` events) identically across Electron and Tauri.'
)
out.push(
  '    2. **Multi-window support:** `connectOverCDP` exposes all Tauri WebView2 windows (operator, output, prepare) as Playwright `Page` objects in one `BrowserContext`.'
)
out.push(
  '    3. **No evergreen `msedgedriver` version drift:** Microsoft Edge WebView2 auto-updates on Windows, which routinely breaks pinned `msedgedriver.exe` binaries; CDP connects directly across versions.'
)
out.push(
  '    4. **Quiet mode without OS focus changes:** CDP provides `Emulation.setFocusEmulationEnabled`, letting off-screen `WS_EX_NOACTIVATE` Tauri windows accept keyboard/mouse events and keep popovers open without stealing focus.'
)
out.push(
  '    5. **Release safety:** No debugging port is ever placed in `tauri.conf.json`; the flag is passed only via test-process env (and `ppt.rs` strips it before spawning `web-bridge.exe`). `control.rs` is excluded from release builds unless `--features e2e` is explicitly passed.'
)
out.push('')
out.push('### Running the suites')
out.push('')
out.push('```powershell')
out.push('# Electron (unchanged shipping gate)')
out.push('npm run test:e2e:ci')
out.push('')
out.push('# Tauri (Windows, quiet mode, runs all suites moved to e2e/driver/)')
out.push('npm run test:e2e:tauri')
out.push('npm run test:e2e:tauri -- smoke        # single suite')
out.push('node e2e/smoke.mjs --backend=tauri     # direct invocation')
out.push('```')
out.push('')
out.push('## Summary')
out.push('')
out.push('| Metric | Count |')
out.push('| --- | ---: |')
out.push(
  `| Runnable E2E suites in \`e2e/\` (note: plus 5 shared helper modules = 34 \`.mjs\` files; the prototype report counted 31 before two helpers were separated) | ${e2eFiles.length} |`
)
out.push(
  `| Suites moved onto \`e2e/driver/\` | ${MOVED_SUITES.length} (${MOVED_SUITES.map((s) => `\`${s}.mjs\``).join(', ')}) |`
)
out.push(`| Total acceptance criteria (\`FEATURES.md\`) | ${totalAC} |`)
out.push(
  `| Automated ACs (\`[auto]\`) | ${totalAuto} (${totalMovedAuto} in moved suites, ${totalTauriPass} passing on Tauri) |`
)
out.push(`| Blocked automated ACs (\`[auto-blocked]\`) | ${totalBlocked} |`)
out.push(`| Manual checklist ACs (\`[manual]\`) | ${totalManual} |`)
out.push(`| Unverified backlog ACs (\`[none]\`) | ${totalNone} |`)
out.push('')
out.push('### Latest live Tauri runs (`npm run test:e2e:tauri`)')
out.push('')
out.push(
  '| Moved suite | Electron (local Windows) | Tauri (Windows quiet) | Exact first Tauri gap / result |'
)
out.push('| --- | --- | --- | --- |')
out.push(
  '| `e2e/smoke.mjs` | Pass (100%, 0 unallowed errors) | Fail (32 ok) | Passed all 32 Home, first-run, event creation, live tab, Fade, Off-air dialog & STANDBY checks; hits `TAURI_GAP [F-010/HDMI]` at `startProbe` (`getDisplays` / `fakeDisplays`) |'
)
out.push(
  '| `e2e/preview.mjs` | Pass (51/51 ok) | Fail (0 ok) | Seeded `events.json` and all 5 decks load and render; hits `TAURI_GAP [F-010/HDMI]` at `app.getDisplays()` (line 190) |'
)
out.push(
  '| `e2e/settings.mjs` | Pass (39/39 ok) | **Pass (39/39 ok)** | Passed every check (theme/accent/reduce-motion, globalClicker & clickerKeys persistence, audio route/device/monitor, keyboard trap, short-window scroll, New event dialog, PDF import & 400% deck volume) |'
)
out.push(
  '| `e2e/new-event.mjs` | Pass (37/37 ok) | **Pass (37/37 ok)** | Passed every check (0-event Home start, New event dialog, natural folder sorting, 4K canvas & per-event outputs switching, PDF import, restart persistence) |'
)
out.push(
  '| `e2e/tour.mjs` | Pass (21/21 ok) | **Pass (21/21 ok)** | Passed every check (0-event first-run tour auto-open, cards, 3 spotlights, PDF import, key blocking, done persistence across restart, Settings > About replay & Skip) |'
)
out.push('')
out.push('---')
out.push('')
out.push(`## 1. All E2E Suites (${e2eFiles.length} runnable suites + 5 shared helpers)`)
out.push('')
out.push(
  '| Suite | Category | Driver | Electron | Tauri | `[auto]` ACs | What is missing on Tauri |'
)
out.push('| --- | --- | --- | --- | --- | ---: | --- |')

for (const file of e2eFiles) {
  const name = file.replace(/\.mjs$/, '')
  const meta = SUITE_META[name] ?? {
    group: 'Other',
    electron: 'Unknown',
    tauri: 'Not moved',
    missing: 'Not yet classified'
  }
  const moved = movedSet.has(name) ? 'Moved' : 'Electron only'
  const acs = acCountBySuite.get(name) ?? 0
  out.push(
    `| \`e2e/${file}\` | ${escCell(meta.group)} | ${moved} | ${escCell(meta.electron)} | ${escCell(meta.tauri)} | ${acs} | ${escCell(meta.missing)} |`
  )
}

out.push('')
out.push(
  '**Shared E2E helper modules (not standalone suites):** `e2e/launch.mjs`, `e2e/launch-args.mjs`, `e2e/frames.mjs` (updated for driver), `e2e/console-guard.mjs` (updated for driver), `e2e/select.mjs`, plus `e2e/audio-sessions.ps1` and `e2e/allowed-console-errors.json`.'
)
out.push('')
out.push('---')
out.push('')
out.push(`## 2. All Acceptance Criteria (${totalAC} ACs across ${areasData.length} areas)`)
out.push('')
out.push(
  'Generated directly from `FEATURES.md` and `docs/features/*.md` via `node scripts/generate-test-matrix.mjs`.'
)
out.push('')

for (const { area, areaFile, rows } of areasData) {
  out.push(`### ${area} (\`${areaFile}\`, ${rows.length} ACs)`)
  out.push('')
  out.push(
    '| AC ID | Feature | Platform | Check / Tag | Suite moved? | Electron | Tauri | Missing on Tauri |'
  )
  out.push('| --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const r of rows) {
    out.push(
      `| \`${r.acId}\` | \`${r.featureId}\` | ${escCell(r.platform)} | ${escCell(r.checkDesc)} | ${r.suiteMoved} | ${escCell(r.electronStatus)} | ${escCell(r.tauriStatus)} | ${escCell(r.missing)} |`
    )
  }
  out.push('')
}

out.push('---')
out.push('')
out.push('## 3. Next for Phase 1 Step 2 (Porting Core Units)')
out.push('')
out.push(
  'The live Tauri `smoke.mjs` run shows the exact order in which porting core units unlocks real E2E assertions:'
)
out.push('')
out.push(
  "1. **Events & library store (`src/main/library.ts`, `src/main/state.ts`):** Replace `tauri/src-tauri/src/state.rs`'s hardcoded `proto-event-0001` with real disk persistence (`events.json`, `decks/<uuid>/deck.json`, `kv/`), starting cleanly with 0 events on an empty `BRIDGECAST_TAURI_DATA` folder. Immediately unblocks the Home first-run checks, empty-console checks, `new-event.mjs`, and `tour.mjs`."
)
out.push(
  '2. **Settings store (`src/shared/settings.ts`, `src/main/settings.ts`):** Persist `settings.json` (theme/audio/hdmi/omt/ndi/canvas/clicker/importFormat) and implement `setAudio` / `patchAudio` / `setDefaultCanvas` / `setClicker`. Unblocks `settings.mjs` and `smoke.mjs` restart persistence checks.'
)
out.push(
  '3. **HDMI display management & fakeDisplays hook (`src/main/display-output.ts`, `src/main/hdmi-plan.ts`):** Enumerate real Windows monitors via Win32/Tauri, enforce primary-display guard and bounds placement, and expose `/e2e/fake-displays` + `/e2e/hdmi-debug` under `--features e2e`. Unblocks `startProbe` and the entire Program/HDMI verification path in `smoke.mjs` and `preview.mjs`.'
)
out.push(
  '4. **Import queue & rendered deck storage (`src/main/import/`, `src/main/import-queue.ts`):** Implement `addRendered`, `stagePage`, `addMedia`, `importDecks` (folder/video/image/PDF), `setKv`/`clearKv`, reorder and delete. Unblocks PDF/video/image/KV checks in `smoke.mjs`, `preview.mjs`, and `journey-show.mjs`.'
)
out.push(
  '5. **Port pure shared units via `rust-anything`:** `src/shared/canvas.ts`, `src/shared/audio-levels.ts`, `src/shared/playback.ts`, `src/shared/zoom.ts`, `src/shared/web.ts`, `src/shared/omt.ts`, `src/shared/clicker.ts`, `src/main/hdmi-plan.ts`, `src/main/park.ts` — each gated with `rust-anything gate` before wiring into `tauri/src-tauri/`.'
)
out.push('')

const dest = path.join(root, 'docs', 'migration', 'test-matrix.md')
fs.mkdirSync(path.dirname(dest), { recursive: true })
fs.writeFileSync(dest, out.join('\n'), 'utf8')
console.log(
  `Wrote ${dest}: ${e2eFiles.length} suites, ${totalAC} ACs (${totalAuto} auto, ${totalBlocked} blocked, ${totalManual} manual, ${totalNone} none)`
)
