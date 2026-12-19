// Shared console and crash guard for every e2e suite (spec 5.10 item 1).
//
// Attach it to an Electron app right after `electron.launch`:
//
//   import { installConsoleGuard } from './console-guard.mjs'
//   const app = await electron.launch(...)
//   await installConsoleGuard(app)
//
// It follows every window the app has or opens later and collects:
// - `console` messages of type `error`,
// - `pageerror` (uncaught renderer exceptions),
// - page `crash`,
// - main-process `render-process-gone` / `child-process-gone` with a real failure reason.
//
// The collected errors are printed at process exit (so an early ASSERT still shows them) and
// the process fails when any error does not match a pattern in `allowed-console-errors.json`.
// A suite can also call `await checkConsoleGuard()` itself for an earlier, async check.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const allowlistPath = path.join(here, 'allowed-console-errors.json')
/** The suite being run (`node e2e/<suite>.mjs`); an allowlist entry only applies in its suites. */
const suite = path.basename(process.argv[1] ?? '')

/** @type {{ kind: string, page?: import('playwright').Page, text: string }[]} */
const entries = []
const watched = new WeakSet()
const titles = new WeakMap()
let crashLog = null
let exitHookInstalled = false
let checked = false

function loadAllowlist() {
  let raw
  try {
    raw = JSON.parse(fs.readFileSync(allowlistPath, 'utf8'))
  } catch (e) {
    throw new Error(`console guard: cannot read ${allowlistPath}: ${e.message}`)
  }
  if (!Array.isArray(raw))
    throw new Error('console guard: allowed-console-errors.json must be an array')
  return raw.map((entry, i) => {
    if (!entry || typeof entry.pattern !== 'string' || !entry.pattern) {
      throw new Error(`console guard: allowlist entry ${i} needs a pattern`)
    }
    if (typeof entry.reason !== 'string' || !entry.reason.trim()) {
      throw new Error(`console guard: allowlist entry ${i} (${entry.pattern}) needs a reason`)
    }
    if (
      !Array.isArray(entry.suites) ||
      !entry.suites.length ||
      entry.suites.some((name) => typeof name !== 'string' || !name)
    ) {
      throw new Error(
        `console guard: allowlist entry ${i} (${entry.pattern}) needs a non-empty suites array`
      )
    }
    for (const name of entry.suites) {
      if (!fs.existsSync(path.join(here, name))) {
        throw new Error(`console guard: allowlist entry ${i} names an unknown suite: ${name}`)
      }
    }
    try {
      new RegExp(entry.pattern)
    } catch (e) {
      throw new Error(`console guard: allowlist entry ${i} is not a valid regex: ${e.message}`)
    }
    return entry
  })
}

/** The allowlist entry that covers `line` in the suite `suiteName`, if any. */
export function allowedBy(line, suiteName, allowlist) {
  return allowlist.find(
    (candidate) => candidate.suites.includes(suiteName) && new RegExp(candidate.pattern).test(line)
  )
}

/** The window role the app gave this page, from its URL (see src/renderer/src/main.tsx). */
function roleOf(url) {
  if (url.includes('#/output')) return url.includes('role=omt') ? 'output omt' : 'output hdmi'
  if (url.includes('#/prepare')) return 'prepare'
  if (url.includes('popout.html')) return 'popout'
  if (url.includes('index.html')) return 'operator'
  return 'web page'
}

function labelOf(entry) {
  const page = entry.page
  if (!page) return 'main process'
  let url = ''
  try {
    url = page.url()
  } catch {
    // The page is gone; keep the role unknown.
  }
  const title = titles.get(page)
  return `${roleOf(url)}${title ? ` "${title}"` : ''}${url ? ` ${url}` : ''}`
}

function crashEntries() {
  if (!crashLog) return []
  let text
  try {
    text = fs.readFileSync(crashLog, 'utf8')
  } catch {
    return []
  }
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line)
      } catch {
        return { kind: 'crash log', text: line }
      }
    })
}

function watch(page) {
  if (watched.has(page)) return
  watched.add(page)
  page
    .title()
    .then((title) => titles.set(page, title))
    .catch(() => {})
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    let where = ''
    try {
      const location = message.location()
      if (location?.url)
        where = ` (${location.url}:${location.lineNumber}:${location.columnNumber})`
    } catch {
      // Location is best effort.
    }
    entries.push({ kind: 'console.error', page, text: `${message.text()}${where}` })
  })
  page.on('pageerror', (error) => {
    entries.push({ kind: 'pageerror', page, text: String(error?.stack || error) })
  })
  page.on('crash', () => {
    let url = ''
    try {
      url = page.url()
    } catch {
      // The page is gone.
    }
    entries.push({ kind: 'crash', page, text: `the page crashed${url ? `: ${url}` : ''}` })
  })
}

/**
 * Watches one Electron app (every window, now and later) and the main-process crash events.
 * Call it after each `electron.launch`; several apps in one suite share the same report.
 */
export async function installConsoleGuard(app) {
  for (const page of app.windows()) watch(page)
  app.on('window', watch)
  if (!crashLog) {
    crashLog = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-console-guard-')),
      'crashes.log'
    )
  }
  if (!exitHookInstalled) {
    exitHookInstalled = true
    process.on('exit', onExit)
  }
  if (typeof app.installCrashWatcher === 'function') {
    await app.installCrashWatcher(crashLog)
    return
  }
  await app.evaluate(({ app: electronApp }, logFile) => {
    // app.evaluate runs in the main process without a `require` in scope; the main
    // module still has one, and the main process is CommonJS.
    const nodeFs = process.mainModule?.require?.('node:fs') ?? null
    const write = (entry) => {
      try {
        nodeFs?.appendFileSync(logFile, `${JSON.stringify(entry)}\n`)
      } catch {
        // Losing a crash line must never break the app.
      }
    }
    electronApp.on('render-process-gone', (_event, contents, details) => {
      if (details.reason === 'clean-exit' || details.reason === 'killed') return
      let url = ''
      try {
        url = contents?.getURL?.() ?? ''
      } catch {
        // The contents may already be gone.
      }
      write({
        kind: `render-process-gone (${details.reason})`,
        text: `${url} exitCode ${details.exitCode}`
      })
    })
    electronApp.on('child-process-gone', (_event, details) => {
      if (details.reason === 'clean-exit' || details.reason === 'killed') return
      write({
        kind: `child-process-gone (${details.type}, ${details.reason})`,
        text: `exitCode ${details.exitCode}`
      })
    })
  }, crashLog)
}

/** Groups every collected error, marks allowlisted ones and prints them. */
function report() {
  const allowlist = loadAllowlist()
  const all = [...entries, ...crashEntries()]
  const groups = new Map()
  for (const entry of all) {
    const label = labelOf(entry)
    const haystack = `${entry.kind}: ${entry.text}`
    const allowed = allowedBy(haystack, suite, allowlist)
    const key = `${allowed ? 'allowed' : 'error'}\n${label}\n${haystack}`
    const group = groups.get(key)
    if (group) group.count++
    else groups.set(key, { entry, label, haystack, allowed, count: 1 })
  }
  const unallowed = [...groups.values()].filter((group) => !group.allowed)
  if (!groups.size) return { unallowed, lines: '' }
  const lines = []
  lines.push(
    `console guard${suite ? ` (${suite})` : ''}: ${unallowed.length} unallowed error(s), ${groups.size - unallowed.length} allowlisted`
  )
  for (const group of groups.values()) {
    const tag = group.allowed ? 'allowed' : 'ERROR'
    const times = group.count > 1 ? ` (x${group.count})` : ''
    lines.push(`  ${tag} [${group.entry.kind}] ${group.label}${times}: ${group.entry.text}`)
    if (group.allowed) lines.push(`    reason: ${group.allowed.reason}`)
  }
  console.error(lines.join('\n'))
  return { unallowed, lines: lines.join('\n') }
}

/** Prints the report now and throws when any collected error is not allowlisted. */
export async function checkConsoleGuard() {
  checked = true
  const { unallowed, lines } = report()
  if (unallowed.length) {
    throw new Error(`console guard failed with ${unallowed.length} unallowed error(s):\n${lines}`)
  }
}

function onExit() {
  if (checked) return
  const { unallowed } = report()
  if (unallowed.length) process.exitCode = 1
}
