// Shared Playwright Electron launcher for every suite in e2e/.
// Quiet mode (PPT_QUIET_E2E=1) is on by default so local runs open no visible window, never take
// focus and never play sound on the PC's speakers. Pass --show-windows (or PPT_QUIET_E2E=0) to
// show windows for debugging or to run checks that require real visible windows.
import { _electron as electron } from 'playwright'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { guardScreen, NO_KEYBOARD_TOOLTIPS, suppressTooltips } from './driver/screen-guard.mjs'
import { linuxArgs } from './launch-args.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const SHOW_WINDOWS_FLAG = '--show-windows'

/** True unless --show-windows was passed or PPT_QUIET_E2E=0 was set in the environment. */
export function isQuietMode(argv = process.argv, env = process.env) {
  if (argv.includes(SHOW_WINDOWS_FLAG)) return false
  if (env.PPT_QUIET_E2E === '0') return false
  return true
}

/** Exits 0 with a clear skip line when quiet mode is active and a suite requires visible windows. */
export function skipIfQuiet(reason, argv = process.argv, env = process.env) {
  if (!isQuietMode(argv, env)) return false
  console.log(`skip - ${reason} (re-run with ${SHOW_WINDOWS_FLAG})`)
  process.exit(0)
}

/**
 * Emulates Blink page focus via CDP so off-screen, unfocusable quiet windows still fire DOM focus
 * events, keep popovers open and accept Playwright keyboard/mouse input without touching OS focus.
 */
function attachFocusEmulation(app) {
  const attached = new WeakMap()
  const enable = (page) => {
    let p = attached.get(page)
    if (p) return p
    p = (async () => {
      try {
        if (page.url().includes('#/output')) return
        const cdp = await page.context().newCDPSession(page)
        await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
      } catch {
        // Page closed before CDP attached or does not support focus emulation.
      }
    })()
    attached.set(page, p)
    return p
  }
  for (const page of app.windows()) void enable(page)
  app.on('window', (page) => void enable(page))
  const origFirstWindow = app.firstWindow.bind(app)
  app.firstWindow = async (...args) => {
    const page = await origFirstWindow(...args)
    await enable(page)
    return page
  }
}

/**
 * Launches Bridgecast under Playwright with shared Linux X11 args and quiet mode enabled by
 * default. Pass `executablePath` for packaged runs, `args` for extra Chromium flags, `env` for
 * test variables, and `quiet` to override `isQuietMode()`.
 */
export async function launchElectron(options = {}) {
  const { args = [], cwd = root, executablePath, env = {}, quiet = isQuietMode() } = options
  const mergedEnv = {
    ...process.env,
    ...env,
    PPT_QUIET_E2E: quiet ? '1' : '0'
  }
  const extra = quiet ? [NO_KEYBOARD_TOOLTIPS] : []
  const launchOpts = executablePath
    ? { executablePath, args: [...linuxArgs, ...extra, ...args], env: mergedEnv }
    : { args: [...extra, ...args, ...linuxArgs, root], cwd, env: mergedEnv }
  if (quiet) await guardScreen()
  const app = await electron.launch(launchOpts)
  if (quiet) {
    attachFocusEmulation(app)
    await suppressTooltips(app.context())
  }
  return app
}
