// Shared E2E driver selecting between Electron (Playwright _electron) and Tauri 2
// (WebView2 CDP + test-only Rust localhost control API).
//
// Backend selection (default: electron):
//   - CLI flag: --backend=tauri | --backend=electron
//   - Env var:  E2E_BACKEND=tauri | E2E_BACKEND=electron
import { isQuietMode, SHOW_WINDOWS_FLAG, skipIfQuiet } from '../launch.mjs'
import { launchElectronDriver } from './electron.mjs'
import { launchTauriDriver, TauriGapError } from './tauri.mjs'

export { isQuietMode, SHOW_WINDOWS_FLAG, skipIfQuiet, TauriGapError }

/** Returns 'electron' (default) or 'tauri' from CLI args or environment. */
export function getBackend(argv = process.argv, env = process.env) {
  const flag = argv.find((a) => a.startsWith('--backend='))
  const raw = (flag ? flag.slice('--backend='.length) : env.E2E_BACKEND || 'electron')
    .trim()
    .toLowerCase()
  if (raw === 'electron' || raw === 'tauri') return raw
  throw new Error(`Unknown E2E backend "${raw}" (expected "electron" or "tauri")`)
}

/**
 * Launches Bridgecast through the active backend ('electron' or 'tauri') and returns
 * a uniform AppDriver handle.
 */
export async function launchApp(options = {}) {
  const backend = options.backend ?? getBackend()
  if (backend === 'tauri') return launchTauriDriver(options)
  return launchElectronDriver(options)
}

/**
 * Asks the page until the answer is true. For questions to the app (`window.api`): Playwright's
 * `waitForFunction` takes the promise of such a question for a yes and never waits.
 */
export async function waitForAnswer(page, ask, arg, { timeout = 30_000 } = {}) {
  const end = Date.now() + timeout
  while (!(await page.evaluate(ask, arg))) {
    if (Date.now() > end) throw new Error(`no yes within ${timeout} ms: ${ask}`)
    await new Promise((r) => setTimeout(r, 50))
  }
}
