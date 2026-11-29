import { BrowserWindow, session } from 'electron'
import * as fs from 'fs'
import { join } from 'path'
import { appUrl } from './app-protocol'

/** The localStorage keys the renderer used while it was loaded from `file://`. */
export const LEGACY_KEYS = [
  'theme',
  'accent',
  'accent-custom',
  'reduce-motion',
  'app-tour',
  'home-view',
  'home-guide',
  'prepare-view',
  'panel-layout',
  'panel-tab',
  'panel-open'
] as const

export function pickLegacyKeys(all: Record<string, unknown>): Record<string, string> {
  const picked: Record<string, string> = {}
  for (const key of LEGACY_KEYS) {
    const value = all[key]
    if (typeof value === 'string') picked[key] = value
  }
  return picked
}

/** The copy is awaited before the first window: a hung hidden page must not block the start. */
const PAGE_TIMEOUT_MS = 5000

/** Runs `script` in a hidden window on the page `load` opens (the page's origin picks the storage). */
async function inHiddenPage(
  load: (win: BrowserWindow) => Promise<void>,
  script: string
): Promise<unknown> {
  const win = new BrowserWindow({ show: false })
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      load(win).then(() => win.webContents.executeJavaScript(script)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('the page did not answer')), PAGE_TIMEOUT_MS)
      })
    ])
  } finally {
    clearTimeout(timer)
    win.destroy()
  }
}

/**
 * localStorage is per origin: copies the saved preferences from `file://` to `app://` once.
 * The marker is written only on success, so a failed copy is tried again at the next start;
 * a key the app origin already has is never overwritten. Never blocks the start.
 * The caller must not quit on `window-all-closed` while this runs.
 * `hadStorage`: whether `<userData>/Local Storage` existed before this run touched a session
 * (Chromium then creates it, so it cannot be checked here). Without it no window is opened.
 */
export async function migrateLocalStorage(
  userData: string,
  rendererDir: string,
  hadStorage = true
): Promise<void> {
  const marker = join(userData, 'ls-migrated')
  if (fs.existsSync(marker)) return
  try {
    // A new install has nothing to copy.
    if (hadStorage) {
      const all = await inHiddenPage(
        (win) => win.loadFile(join(rendererDir, 'popout.html')),
        '({ ...localStorage })'
      )
      const data = pickLegacyKeys(all as Record<string, unknown>)
      if (Object.keys(data).length > 0) {
        await inHiddenPage(
          (win) => win.loadURL(appUrl('popout.html')),
          `for (const [k, v] of Object.entries(${JSON.stringify(data)}))
             if (localStorage.getItem(k) === null) localStorage.setItem(k, v)`
        )
        session.defaultSession.flushStorageData()
      }
    }
    fs.mkdirSync(userData, { recursive: true })
    fs.writeFileSync(marker, '')
  } catch (err) {
    console.error('[storage] preferences not carried over:', (err as Error).message)
  }
}
