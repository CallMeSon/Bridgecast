// Quiet runs must never show a window on the owner's screen. A watcher outside the app (so it
// also works when the app hangs) checks every visible window of every process this suite starts
// against the real displays, kills an offender and fails the suite. Windows only.
import { spawn } from 'node:child_process'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'screen-guard.ps1')

/** Resolves once the watcher is polling. `displays` replaces the real monitors (tests). */
export function startScreenGuard({
  rootPid = process.pid,
  displays = '',
  onViolation,
  keepAlive = true
}) {
  const child = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      script,
      '-RootPid',
      String(rootPid),
      '-Displays',
      displays
    ],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
  )
  return new Promise((resolve, reject) => {
    let buffer = ''
    let errors = ''
    child.stderr.on('data', (d) => (errors = (errors + d).slice(-2000)))
    child.on('error', reject)
    let stopped = false
    child.on('exit', (code) => {
      const why = `screen guard stopped (${code}): ${errors.trim()}`
      reject(new Error(why))
      // A watcher that dies under a running suite leaves the screen unguarded.
      if (!stopped) onViolation({ pid: child.pid, title: why, rect: [] })
    })
    child.stdout.on('data', (d) => {
      buffer += d
      let nl
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim()
        buffer = buffer.slice(nl + 1)
        if (line === 'READY') {
          if (!keepAlive) {
            child.unref()
            for (const pipe of [child.stdin, child.stdout, child.stderr]) pipe?.unref?.()
          }
          resolve({
            stop: () => {
              stopped = true
              child.kill()
            }
          })
        } else if (line.startsWith('VIOLATION ')) onViolation(JSON.parse(line.slice(10)))
      }
    })
  })
}

let started = null

/** Called by every launcher before it starts the app in quiet mode. Idempotent. */
export function guardScreen() {
  if (process.platform !== 'win32') return Promise.resolve()
  started ??= startScreenGuard({
    onViolation(v) {
      console.error(
        `\nSCREEN GUARD: window "${v.title}" (pid ${v.pid}, class ${v.class}, exStyle 0x${(v.exStyle >>> 0).toString(16)}) was visible on a real display at ` +
          `[${v.rect}]. The app was killed; this suite fails.`
      )
      process.exitCode = 1
      process.once('exit', () => (process.exitCode = 1))
    },
    // The suite process may end while the watcher runs; it exits when its stdin closes.
    keepAlive: false
  })
  return started
}

/** Chromium switch for quiet launches: no tooltip for an element focused from the keyboard. */
export const NO_KEYBOARD_TOOLTIPS = '--disable-features=KeyboardAccessibleTooltip'

// Chromium clamps a native tooltip back onto the nearest display, also for an off-screen window,
// so a quiet run would flash it on the owner's screen. Blink reads `title` right after the mouse
// event: hide it for that task only, so the suites still read the attribute.
function holdTitles() {
  if (document.__titlesHeld) return
  document.__titlesHeld = true
  const hold = (e) => {
    const held = []
    for (const n of e.composedPath()) {
      if (n.nodeType === 1 && n.hasAttribute('title')) {
        held.push([n, n.getAttribute('title')])
        n.removeAttribute('title')
      }
    }
    if (held.length === 0) return
    setTimeout(() => {
      for (const [n, title] of held) if (!n.hasAttribute('title')) n.setAttribute('title', title)
    })
  }
  // focusin: Chromium also shows the tooltip of an element focused from the keyboard.
  for (const type of ['mouseover', 'mousemove', 'focusin', 'keydown', 'keyup']) {
    addEventListener(type, hold, true)
  }
}

/** Every current and later page of a quiet Playwright context gets no native tooltips. */
export async function suppressTooltips(context) {
  const hold = (page) => page.evaluate(holdTitles).catch(() => {})
  await context.addInitScript(holdTitles)
  // A pop-out's first about:blank runs no init script, and its document can be replaced.
  context.on('page', (page) => {
    void hold(page)
    for (const event of ['domcontentloaded', 'load']) page.on(event, () => void hold(page))
  })
  await Promise.all(context.pages().map(hold))
}
