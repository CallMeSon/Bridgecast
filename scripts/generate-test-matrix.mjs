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

/** Maps `[auto-blocked: #n]` issue refs to the blocked E2E suite in `e2e/`. */
const BLOCKED_ISSUE_TO_SUITE = {
  '#14': 'journey-show',
  '#15': 'layout',
  '#16': 'popout',
  '#17': 'dock',
  '#18': 'settings',
  '#19': 'layouts',
  '#20': 'tour',
  '#21': 'update',
  '#22': 'new-event',
  '#23': 'clicker',
  '#24': 'mixer',
  '#25': 'app-scheme'
}

/** Metadata per runnable E2E suite in e2e/. */
const SUITE_META = {
  smoke: {
    group: 'CI gate',
    electron: 'Pass (CI + local)',
    tauri: 'Pass (356/356 ok, 0 unallowed errors)',
    missing: '—'
  },
  network: {
    group: 'CI gate',
    electron: 'Pass (CI)',
    tauri: 'Pass (65/65 ok, fake OMT + NDI, off-screen window captured with WGC)',
    missing: '—'
  },
  web: {
    group: 'CI gate',
    electron: 'Pass (CI)',
    tauri: 'Not moved',
    missing:
      'Next/Prev key forwarding on live web pages, Canvas resize of open pages, snapshot renewal, auto-name from title, stall/verification warnings, and real web page run'
  },
  'web-bridge': {
    group: 'CI gate',
    electron: 'Pass (CI)',
    tauri: 'Pass (22/22 ok, fake page helper)',
    missing:
      'Real `web-bridge.exe` run (WebView2 window, capture, sound); the suite itself uses the fake helper on both backends'
  },
  native: {
    group: 'CI gate',
    electron: 'Pass (CI)',
    tauri: 'Pass (61/61 ok)',
    missing:
      'Real run with PowerPoint (`e2e/native-real-engine.mjs`: live picture, sound, ShowStage raise/lower, and Edit in PowerPoint with a real save) in owner real-run session'
  },
  preview: {
    group: 'CI gate',
    electron: 'Pass (CI + local)',
    tauri: 'Pass (51/51 ok)',
    missing: '—'
  },
  'file-paths': {
    group: 'Local',
    electron: 'Pass (local Windows)',
    tauri: 'Pass (13/13 ok)',
    missing: 'Real file dialog and File Explorer drag-and-drop in owner real-run session'
  },
  clicker: {
    group: 'Local Windows (`test:e2e:all`)',
    electron: 'Pass (local Windows)',
    tauri:
      'Pass (23/23 ok, fake key hook and recorded shortcuts; the real key-bridge.exe answers ping in a Rust test)',
    missing: '—'
  },
  'journey-show': {
    group: 'Local Windows (`test:e2e:all`, real media)',
    electron: 'Pass (local Windows)',
    tauri: 'Pass (556/556 ok with fixtures; PowerPoint export simulated, web page matrix skipped)',
    missing: 'Real PowerPoint export, the web page on every canvas, and the owner\'s media'
  },
  'media-omt': {
    group: 'Local Windows (`test:e2e:all`, real media)',
    electron: 'Pass (local Windows)',
    tauri: 'Pass (24/24 ok with a generated clip, 25 with the owner\'s video; fake OMT)',
    missing: '—'
  },
  settings: {
    group: 'Blocked (#18)',
    electron: 'Pass (local Windows; #18 on Linux CI)',
    tauri: 'Pass (39/39 ok)',
    missing: '—'
  },
  dock: {
    group: 'Blocked (#17)',
    electron: 'Blocked (#17): 2 checks fail (View chip tooltip, drag strip to bottom row)',
    tauri: 'Moved: 67 ok, 1 fails like on Electron (View chip tooltip)',
    missing: 'View chip tooltip check fails on both (React Aria drops `aria-description`)'
  },
  popout: {
    group: 'Blocked (#16)',
    electron: 'Blocked (#16): 1 check fails (Dock back default place), same on both',
    tauri:
      'Moved: 184 ok, 1 fails like on Electron (Dock back default place); a quiet run checks relaunch reopening and size, not position',
    missing: 'Restored position and the off-every-display case need a real window'
  },
  layout: {
    group: 'Blocked (#15)',
    electron: 'Blocked (#15): 331 ok, 29 checks fail',
    tauri: 'Moved: 331 ok, the same 29 checks fail as on Electron',
    missing: 'The 29 checks fail on both apps'
  },
  layouts: {
    group: 'Blocked (#19)',
    electron: 'Blocked (#19): the View chip tooltip checks fail',
    tauri: 'Moved: 92 ok, the same 8 tooltip checks fail as on Electron',
    missing:
      'Tooltip checks fail on both (React Aria drops `aria-description`); off-display pop-out needs a real window'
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
    tauri: 'Pass (19/19 ok, fake engine)',
    missing: 'Real Tauri updater engine (`tauri-plugin-updater` via GitHub test prereleases)'
  },
  'new-event': {
    group: 'Blocked (#22)',
    electron: 'Pass (local Windows; #22 on Linux CI)',
    tauri: 'Pass (37/37 ok, 10 runs in a row)',
    missing: '—'
  },
  mixer: {
    group: 'Blocked (#24)',
    electron: 'Pass (local Windows; #24 on Linux CI)',
    tauri: 'Pass (41/41 ok, needs ffmpeg)',
    missing: '—'
  },
  'app-scheme': {
    group: 'Blocked (#25)',
    electron: 'Blocked (#25)',
    tauri: 'Not moved',
    missing:
      'Electron `app://` check; Tauri counterpart is the `slide://` traversal unit test in `protocol.rs` (the app pages themselves are served by Tauri)'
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
    missing:
      'Not moved to the shared driver; `native-real-engine.mjs` covers the engine on both apps (17/17 ok on Tauri)'
  },
  'native-real-engine': {
    group: 'Manual / real PowerPoint (Windows)',
    electron: 'Manual (Windows)',
    tauri: 'Manual (17/17 ok on #144)',
    missing: 'Re-run with video/sound and ShowStage raise/lower in owner real-run session'
  },
  'native-real-open': {
    group: 'Manual / real PowerPoint (Windows)',
    electron: 'Manual (Windows)',
    tauri: 'Not moved',
    missing: 'Production SlideShowManager + PowerPoint open-file safety'
  },
  'output-compare': {
    group: 'Quiet parity check',
    electron: 'Pass (0.00 mean diff)',
    tauri: 'Pass (0.00 mean diff, 0.000% pixels off)',
    missing: '—'
  },
  'output-pixels': {
    group: 'Quiet parity check',
    electron: 'Pass (used by output-compare.mjs)',
    tauri: 'Pass (used by output-compare.mjs)',
    missing: '—'
  },
  'web-engine-real': {
    group: 'Manual / real WebView2 helper (Windows)',
    electron: 'Manual (Windows)',
    tauri: 'Manual (11/11 ok on #145)',
    missing: 'Re-run with Prepare, Sign out, idle capture release in owner real-run session'
  },
  'editor-real': {
    group: 'Manual / real PowerPoint (Windows)',
    electron: 'Manual (Windows)',
    tauri: 'Manual (all ok on #146)',
    missing: 'Live pending edit + leave air check in owner real-run session'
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
    tauri: 'Pass (short mode: 100 video takes, DOM counters flat in all 3 windows)',
    missing: 'Idle and timed modes; the render-cost checks (they fail on Electron today)'
  },
  'web-bridge-real': {
    group: 'Manual / real WebView2 helper (Windows)',
    electron: 'Manual (Windows)',
    tauri: 'Not moved',
    missing: 'Covered by `web-engine-real.mjs` (11/11 ok on #145); full web real-run session pending'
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
    'HDMI lifecycle, crash-cover, OMT crash recovery, native fallback, and web HOLD wired & passing; real web page HOLD (`e2e/web.mjs`) awaits real-run session',
  'show-control':
    'Core `program-rs`, Preview/Live, OMT/NDI, native steps, sections, KV, zoom, and clicker passing; real web page key forwarding not tried',
  output:
    'HDMI placement/guard/unplug/replug, 1:1 pixel parity (`output-pixels` 0.00 diff), OMT/NDI offscreen output & frame clock passing (65/65); real libomt/NDI runtime check pending',
  sound:
    'Settings, deck audio persistence, mixer and limiter (`mixer.mjs`), video over OMT (`media-omt.mjs`) passing; PowerPoint/WebView2 PCM pipe sound not heard by a person',
  decks:
    'Library persistence, sections, KV, PDF/image/folder/video/PPTX import, native slideshow, ShowStage raise/lower, and Edit/Revert wired & passing; real PowerPoint video/sound check pending',
  'web-decks':
    'WebHost, `web-bridge.exe` backend, supervisor, WGC capture (with 30 s idle release), page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, and `HeldAcks` merged (#145/#147/#148/#149/#150); real `e2e/web.mjs` run pending',
  events:
    'Real event CRUD (`events.json`), 0-event Home start, archiving, per-event canvas/outputs & Off-air wired and passing (`e2e/new-event.mjs`)',
  workspace:
    'Settings (39/39), tour (21/21) and fake updater (19/19) pass; dock, layouts, layout and pop-outs run with the same failures as Electron; real `tauri-plugin-updater` pending',
  clicker:
    'Clicker settings, supervised `key-bridge.exe` hook, global-shortcut fallback, and focus gating wired & passing (`e2e/clicker.mjs` 23/23)'
}

/** Moved suites that pass 100% on Tauri (excludes partial `popout`). */
const TAURI_PASSING_SUITES = new Set([
  'smoke',
  'preview',
  'file-paths',
  'native',
  'network',
  'web-bridge',
  'clicker',
  'settings',
  'tour',
  'update',
  'mixer',
  'media-omt',
  'new-event'
])

/** Checks a moved suite skips on Tauri (a named gap): their ACs do not count as passing. */
const TAURI_SKIPPED_CHECKS = {
  popout: ['Dock back puts Notes at its default place']
}

function escCell(text) {
  return String(text ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim()
}

/** Per-criterion evidence that no suite result shows: status and what is still missing. */
const AC_EVIDENCE = JSON.parse(
  fs.readFileSync(path.join(root, 'docs/migration/ac-evidence.json'), 'utf8')
)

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
const blockedCountBySuite = new Map()
let totalAC = 0
let totalAuto = 0
let totalBlocked = 0
let totalManual = 0
let totalNone = 0
let totalMovedAuto = 0
let totalTauriPassAuto = 0
let totalMovedBlocked = 0
let totalTauriPassBlocked = 0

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
        } else if (TAURI_SKIPPED_CHECKS[suiteName]?.some((m) => msg.startsWith(m))) {
          tauriStatus = 'Skipped (named gap)'
          missing = SUITE_META[suiteName]?.missing ?? 'Not ported yet'
        } else if (TAURI_PASSING_SUITES.has(suiteName)) {
          totalTauriPassAuto++
          tauriStatus = 'Pass'
          missing = '—'
        } else {
          tauriStatus = 'Fail (expected gap)'
          missing = AREA_TAURI_GAP[area] ?? 'Not ported yet'
        }
      } else if (blockedTag) {
        totalBlocked++
        const issueRef = blockedTag.ref.trim()
        suiteName = BLOCKED_ISSUE_TO_SUITE[issueRef] ?? null
        if (suiteName) {
          blockedCountBySuite.set(suiteName, (blockedCountBySuite.get(suiteName) ?? 0) + 1)
        }
        checkDesc = suiteName
          ? `\`auto-blocked\`: ${issueRef} (\`${suiteName}\`)`
          : `\`auto-blocked\`: ${issueRef}`
        const isMoved = suiteName ? movedSet.has(suiteName) : false
        suiteMoved = isMoved ? 'Yes (blocked on Electron)' : 'No (blocked)'
        if (isMoved) totalMovedBlocked++
        electronStatus = `Blocked (${issueRef})`
        if (suiteName && isMoved && TAURI_PASSING_SUITES.has(suiteName)) {
          totalTauriPassBlocked++
          tauriStatus = 'Pass'
          missing = SUITE_META[suiteName]?.missing ?? '—'
        } else if (suiteName && isMoved) {
          tauriStatus = SUITE_META[suiteName]?.tauri ?? 'Moved (partial/flaky)'
          missing = SUITE_META[suiteName]?.missing ?? AREA_TAURI_GAP[area] ?? 'Not ported yet'
        } else {
          tauriStatus = 'Not moved'
          missing =
            (suiteName ? SUITE_META[suiteName]?.missing : null) ??
            AREA_TAURI_GAP[area] ??
            'Not ported yet'
        }
      } else if (manualTag) {
        totalManual++
        checkDesc = `\`manual\`: ${manualTag.ref}`
        suiteMoved = 'Manual'
        electronStatus = 'Manual checklist'
        tauriStatus = 'Manual (pending real-run)'
        missing = AREA_TAURI_GAP[area] ?? 'Not ported yet'
      } else if (noneTag) {
        totalNone++
        checkDesc = '`none` (backlog)'
        suiteMoved = 'Unverified'
        electronStatus = 'Unverified'
        tauriStatus = 'Unverified'
        missing = AREA_TAURI_GAP[area] ?? 'Not ported yet'
      }
      const evidence = AC_EVIDENCE[ac.id]
      if (evidence) ({ tauri: tauriStatus, missing } = evidence)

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

const totalAutomated = totalAuto + totalBlocked
const totalTauriPassAll = totalTauriPassAuto + totalTauriPassBlocked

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
  `| Runnable E2E suites in \`e2e/\` (note: plus 5 shared helper modules = ${e2eFiles.length + HELPERS.size} \`.mjs\` files) | ${e2eFiles.length} |`
)
out.push(
  `| Suites moved onto \`e2e/driver/\` | ${MOVED_SUITES.length} (${MOVED_SUITES.map((s) => `\`${s}.mjs\``).join(', ')}) |`
)
out.push(`| Total acceptance criteria (\`FEATURES.md\`) | ${totalAC} |`)
out.push(
  `| Automated ACs (\`[auto]\`) | ${totalAuto} (${totalMovedAuto} in moved suites, **${totalTauriPassAuto} passing on Tauri**) |`
)
out.push(
  `| Blocked automated ACs (\`[auto-blocked]\`) | ${totalBlocked} (${totalMovedBlocked} in moved suites, **${totalTauriPassBlocked} passing in 100%-green Tauri suites**) |`
)
out.push(
  `| **Total automated ACs passing on Tauri (100%-green suites)** | **${totalTauriPassAll} / ${totalAutomated}** (${totalTauriPassAuto} \`[auto]\` + ${totalTauriPassBlocked} \`[auto-blocked]\`) |`
)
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
  '| `e2e/smoke.mjs` | Pass (100%, 0 unallowed errors) | **Pass (356/356 ok, 0 unallowed errors)** | Passed every check: Home, Off-air, KV, vector PDF, Cut/Fade zero-black-frame, Freeze/Black, 4:3 bars, drag-and-drop, folder & video file import, sections, zoom, HDMI crash-cover/unplug/replug/resize/primary-guard, PPTX warnings, restart persistence |'
)
out.push(
  '| `e2e/preview.mjs` | Pass (51/51 ok) | **Pass (51/51 ok)** | Passed every check with the in-memory engine: Preview and Live, OMT, narrow windows, deleting the previewed deck, switching events |'
)
out.push(
  '| `e2e/native.mjs` | Pass (61/61 ok) | **Pass (61/61 ok, 0 unallowed errors)** | Native slideshow with the in-memory engine: Native · Ready chip, take, steps, engine crash falls back to the same slide PNG and never black, restart returns to native, vector and broken PDF/image posters, Black and HDMI on/off with broken slides, Edit in PowerPoint pending save, and Revert |'
)
out.push(
  '| `e2e/web-bridge.mjs` | Pass (22/22 ok) | **Pass (22/22 ok)** | Fake page helper: take, Interact off/on, Prepare window open/reuse/ready-gate refusal/per-deck input/Interact drop on close, Sign out refused on air & accepted off air, `webOutputs`, `webCaptureWarnings`, helper killed -> HOLD -> restart -> reopen -> Resume web |'
)
out.push(
  '| `e2e/network.mjs` | Pass (65/65 ok) | **Pass (65/65 ok)** | Fake OMT and NDI senders: frame size, fps and Canvas changes, Next/Black/KV content, audio route and tap, OMT window crash recovery without a black frame, library missing, NDI missing, Send content only crop, quit while sending. Off-screen window captured with WGC |'
)
out.push(
  '| `e2e/clicker.mjs` | Pass (23/23 ok) | **Pass (23/23 ok)** | Fake key hook and recorded shortcuts: keys claimed only in the background and on air, press steps Program, hook mode takes only picked keys, chip click, missing helper falls back to shortcuts with reason |'
)
out.push(
  '| `e2e/settings.mjs` | Pass (39/39 ok) | **Pass (39/39 ok)** | Theme/accent/reduce-motion, `globalClicker` & `clickerKeys` persistence, audio route/device/monitor, keyboard trap, short-window scroll, New event dialog, PDF import & 400% deck volume |'
)
out.push(
  '| `e2e/tour.mjs` | Pass (21/21 ok) | **Pass (21/21 ok)** | 0-event first-run tour auto-open, cards, 3 spotlights, PDF import, key blocking, done persistence across restart, Settings > About replay & Skip |'
)
out.push(
  '| `e2e/update.mjs` | Blocked (#21), passes locally | **Pass (19/19 ok)** | Update state machine with the fake engine (announce, automatic download, install refused while on air, Space on install button takes the slide, skip survives relaunch, manual check brings it back). Real `tauri-plugin-updater` engine pending |'
)
out.push(
  '| `e2e/popout.mjs` | Blocked (#16) | **Partial (184/185 ok)** | Same 1 failing check as Electron (`Dock back puts Notes at its default place`); relaunch checks reopening and size, not position; off-display section needs `--show-windows` |\n' +
    '| `e2e/dock.mjs` | Blocked (#17) | **Partial (67/68 ok)** | Persistence, repair, Layout dialog, drags; 1 check fails on both (View chip `aria-description`) |\n' +
    '| `e2e/layouts.mjs` | Blocked (#19) | **Partial (92/100 ok)** | Presets, saved layouts, pop-outs, keyboard; the 8 tooltip checks fail on both |\n' +
    '| `e2e/layout.mjs` | Blocked (#15) | **Partial (331/360 ok)** | Window-size sweep; the same 29 checks fail on both |'
)
out.push(
  '| `e2e/file-paths.mjs` | Pass (8/8 ok, PowerPoint steps need PowerPoint) | **Pass (13/13 ok)** | Add files and Key visual dialogs, drag-and-drop of a video, folder, PowerPoint and Key visual, New event folder chosen and dropped, pop-out drop, no browser right-click menu or new window; the app reads every path itself |'
)
out.push(
  '| `e2e/new-event.mjs` | Pass (37/37 ok) | **Pass (37/37 ok)** | New event dialog, custom and 4K canvas; the earlier freeze on the 4K event was a deadlock, fixed |'
)
out.push('')
out.push('### Data Isolation & Format Safety (`tauri/scripts/verify-data-safety.mjs`)')
out.push('')
out.push(
  '- **Separate default folder:** Until the switch to Tauri is approved, `bridgecast-tauri.exe` defaults to `%APPDATA%\\bridgecast-tauri` (never `%APPDATA%\\bridgecast`). Opening another folder requires an explicit CLI option (`--data-dir <path>`) or environment variable (`BRIDGECAST_TAURI_DATA` / `PPT_SHARE_USER_DATA`); all automated tests use temporary folders.'
)
out.push(
  '- **Explicit one-time copy from Electron:** `bridgecast-tauri.exe --copy-from-electron` (or Tauri command `data_copy_from_electron`) copies `events.json`, `settings.json`, `decks/`, `kv/`, and the 13 Electron UI `localStorage` keys strictly read-only into an empty Tauri folder. Refuses when source == destination, when Electron is running on the source folder, or when the Tauri folder already contains events or decks, or an `events.json` that cannot be read. Never writes into `%APPDATA%\\bridgecast`.'
)
out.push(
  "- **Never two writers:** Tauri acquires an exclusive OS lock on `<data_root>/lockfile` (`FILE_SHARE_NONE | FILE_FLAG_DELETE_ON_CLOSE`, matching Chromium/Electron's `ProcessSingleton` lockfile) and checks `<data_root>/Local Storage/leveldb/LOCK` read-only. Verified in all three orders: Electron-first blocks Tauri with a clear error, Tauri-first blocks a second Tauri, and Tauri-first causes Electron's own `requestSingleInstanceLock()` to refuse opening a second writer without changing Electron."
)
out.push('')
out.push('| Artifact written by Tauri | Known to Electron? | Compatibility note |')
out.push('| --- | --- | --- |')
out.push(
  '| `events.json`, `settings.json`, `decks/<uuid>/deck.json`, `kv/<eventId>/*` | Yes (exact schema, zero unknown JSON fields) | Verified by `tauri/scripts/verify-data-safety.mjs`: real Electron opens a Tauri-written folder (custom canvas, OMT output, KV, renamed section, renamed vector PDF deck, settings) and serves PNG/PDF/KV via `slide://` with HTTP 200 |'
)
out.push(
  '| `lockfile` (transient, deleted automatically on close) | Yes (same Chromium `ProcessSingleton` lockfile name) | Held only while running; removed by OS on clean exit or crash |'
)
out.push(
  "| `webview2/` (WebView2 browser profile when `WEBVIEW2_USER_DATA_FOLDER` is unset) | Ignored by Electron | Parallel to Electron's own `Cache/`, `GPUCache/`, `Network/`, `Session Storage/` subdirectories |"
)
out.push(
  '| `tauri-imported-storage.json` (written only in Tauri folder by `--copy-from-electron`) | Ignored by Electron | Plain JSON map of the 13 UI `localStorage` keys imported read-only from Electron; never written into the Electron folder; one-time migration guard lives in WebView2 `localStorage` (`__bridgecast_tauri_ls_migrated`) rather than a file on disk |'
)
out.push('')
out.push('---')
out.push('')
out.push(`## 1. All E2E Suites (${e2eFiles.length} runnable suites + ${HELPERS.size} shared helpers)`)
out.push('')
out.push(
  '| Suite | Category | Driver | Electron | Tauri | `[auto]` ACs | `[auto-blocked]` ACs | What is missing on Tauri |'
)
out.push('| --- | --- | --- | --- | --- | ---: | ---: | --- |')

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
  const blocked = blockedCountBySuite.get(name) ?? 0
  out.push(
    `| \`e2e/${file}\` | ${escCell(meta.group)} | ${moved} | ${escCell(meta.electron)} | ${escCell(meta.tauri)} | ${acs} | ${blocked} | ${escCell(meta.missing)} |`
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
out.push('## 3. Remaining Gaps by Feature (Ranked by Live-Event Importance)')
out.push('')
out.push(
  'Merged into `main` (#144–#151): real PowerPoint engine + ShowStage raise/lower (`placement-rs`), deck editor (Edit in PowerPoint / Revert / pending edits), real `web-bridge.exe` backend + supervisor + WGC capture with 30 s idle release + page sound pipe, Interact, Prepare window, Sign out, capture warnings, `webOutputs`, `HeldAcks` (`web-host-rules-rs`), and no-op `TauriWebPrecapture`.'
)
out.push('')
out.push('Remaining gaps ordered by live-event impact:')
out.push('')
out.push(
  '1. **Web decks live-show parity (F-031, F-032 — 89 `[auto]` ACs in `e2e/web.mjs`):** Next/Prev forwarding, Canvas resize, snapshot renewal, rename from page title, capture and Google verification warnings are ported (fake-engine checks); real pages not tried. Left: the rest of the `web` suite\'s criteria.'
)
out.push(
  '2. **Real Tauri updater (F-047 — 8 `[auto-blocked: #21]` ACs):** Official `tauri-plugin-updater` wired behind `update-rs`, checking GitHub test prereleases (`CallMeSon/Bridgecast`, Tauri-only tag prefix, never marked Latest, never picked up by Electron), owner-supplied public key (off with clear message when unset), local `127.0.0.1` feed tests.'
)
out.push(
  '3. **Audio mixer, limiter & video/OMT playback (F-018, F-020, F-029):** `mixer.mjs` and `media-omt.mjs` pass on Tauri with fake OMT; a real libomt/NDI receiver and real PowerPoint sound are not tried. `journey-show.mjs` passes on Tauri but never touches the MediaBar or a level, so its 5 `[auto-blocked: #14]` ACs are not proven by it.',
)
out.push(
  '4. **Operator workspace layout (F-043, F-044, F-045):** `dock.mjs`, `layouts.mjs`, `layout.mjs` and `popout.mjs` run on Tauri; the checks that fail also fail on Electron. Restored pop-out position needs a real window.'
)
out.push(
  '5. **Real-hardware / real-window verification (64 `[manual]` ACs + `e2e/web.mjs`):** Owner-approved real-run session covering real WebView2 pages, real PowerPoint video/sound/ShowStage Z-order, real `libomt`/NDI runtime, and packaged NSIS installer.'
)
out.push('')

const dest = path.join(root, 'docs', 'migration', 'test-matrix.md')
fs.mkdirSync(path.dirname(dest), { recursive: true })
fs.writeFileSync(dest, out.join('\n'), 'utf8')
console.log(
  `Wrote ${dest}: ${e2eFiles.length} suites, ${totalAC} ACs (${totalAuto} auto [${totalTauriPassAuto} Tauri pass], ${totalBlocked} blocked [${totalTauriPassBlocked} Tauri pass], ${totalManual} manual, ${totalNone} none)`
)
