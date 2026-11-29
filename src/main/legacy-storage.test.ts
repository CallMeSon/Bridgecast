import * as fs from 'fs'
import * as os from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LEGACY_KEYS, migrateLocalStorage, pickLegacyKeys } from './legacy-storage'

/** The hidden windows the copy opens; `run` stands for what their pages do. */
const electron = vi.hoisted(() => ({
  opened: 0,
  destroyed: 0,
  flushed: 0,
  scripts: [] as string[],
  run: (async () => ({})) as (script: string) => Promise<unknown>
}))

vi.mock('electron', () => ({
  BrowserWindow: class {
    webContents = {
      executeJavaScript: (script: string) => {
        electron.scripts.push(script)
        return electron.run(script)
      }
    }
    constructor() {
      electron.opened++
    }
    loadFile = async (): Promise<void> => {}
    loadURL = async (): Promise<void> => {}
    destroy(): void {
      electron.destroyed++
    }
  },
  session: { defaultSession: { flushStorageData: () => electron.flushed++ } }
}))

const KEYS = [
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
]

describe('pickLegacyKeys', () => {
  it('keeps exactly the whitelisted keys with string values', () => {
    expect([...LEGACY_KEYS]).toEqual(KEYS)
    const all = Object.fromEntries(KEYS.map((k) => [k, `v-${k}`]))
    expect(pickLegacyKeys({ ...all, other: 'x' })).toEqual(all)
    expect(pickLegacyKeys({ theme: 1, accent: null, 'panel-tab': 'info' })).toEqual({
      'panel-tab': 'info'
    })
  })
})

describe('migrateLocalStorage', () => {
  let userData: string
  const marked = (): boolean => fs.existsSync(join(userData, 'ls-migrated'))

  beforeEach(() => {
    userData = fs.mkdtempSync(join(os.tmpdir(), 'ls-migrate-'))
    Object.assign(electron, { opened: 0, destroyed: 0, flushed: 0, scripts: [] })
    electron.run = async () => ({ theme: 'light', other: 'x' })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    fs.rmSync(userData, { recursive: true, force: true })
  })

  it('copies the whitelisted keys once, then writes the marker', async () => {
    await migrateLocalStorage(userData, 'renderer')
    expect(electron.scripts[1]).toContain('{"theme":"light"}')
    expect([electron.opened, electron.destroyed, electron.flushed]).toEqual([2, 2, 1])
    expect(marked()).toBe(true)
    await migrateLocalStorage(userData, 'renderer')
    expect(electron.opened).toBe(2)
  })

  it('only writes the marker when there was no storage', async () => {
    await migrateLocalStorage(userData, 'renderer', false)
    expect(electron.opened).toBe(0)
    expect(marked()).toBe(true)
  })

  it('writes no marker when the copy fails, and destroys the window', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    electron.run = async () => {
      throw new Error('boom')
    }
    await migrateLocalStorage(userData, 'renderer')
    expect([electron.opened, electron.destroyed]).toEqual([1, 1])
    expect(marked()).toBe(false)
  })

  it('gives up on a hung page after 5 s: window destroyed, no marker', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.useFakeTimers()
    electron.run = () => new Promise(() => {})
    let done = false
    void migrateLocalStorage(userData, 'renderer').then(() => (done = true))
    await vi.advanceTimersByTimeAsync(4999)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(done).toBe(true)
    expect(electron.destroyed).toBe(1)
    expect(marked()).toBe(false)
  })
})
