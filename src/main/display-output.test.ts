import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fake Electron: just enough BrowserWindow for HdmiOutput's lifecycle.
const h = vi.hoisted(() => {
  class FakeWin {
    static all: FakeWin[] = []
    visible = false
    destroyed = false
    bounds = { x: 0, y: 0, width: 0, height: 0 }
    hideCalls = 0
    wcHandlers = new Map<string, (...a: unknown[]) => void>()
    ipcHandlers = new Map<string, () => void>()
    webContents = {
      ipc: { on: (ch: string, fn: () => void) => void this.ipcHandlers.set(ch, fn) },
      on: (ev: string, fn: (...a: unknown[]) => void) => void this.wcHandlers.set(ev, fn),
      setWindowOpenHandler: () => undefined
    }
    constructor(o: { x: number; y: number; width: number; height: number }) {
      this.bounds = { x: o.x, y: o.y, width: o.width, height: o.height }
      FakeWin.all.push(this)
    }
    on = (): void => undefined
    isDestroyed = (): boolean => this.destroyed
    isVisible = (): boolean => this.visible
    isFocusable = (): boolean => false
    getBounds = (): typeof this.bounds => this.bounds
    setBounds = (b: typeof this.bounds): void => void (this.bounds = b)
    setAlwaysOnTop = (): void => undefined
    showInactive = (): void => void (this.visible = true)
    hide = (): void => {
      this.hideCalls++
      this.visible = false
    }
    destroy = (): void => {
      this.destroyed = true
      this.visible = false
    }
    crash = (): void => this.wcHandlers.get('render-process-gone')?.({}, { reason: 'crashed' })
    ready = (): void => this.ipcHandlers.get('output:ready')?.()
  }
  return { FakeWin }
})

vi.mock('electron', () => ({
  BrowserWindow: h.FakeWin,
  screen: {
    on: vi.fn(),
    removeListener: vi.fn(),
    getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }],
    getPrimaryDisplay: () => ({ id: 1 })
  }
}))
vi.mock('./renderer-load', () => ({ loadRenderer: () => Promise.resolve() }))

import { HdmiOutput } from './display-output'
import type { ScreenDisplay } from './hdmi-plan'
import { initQuietE2e, isOutsideDisplays } from './quiet-e2e'

const rect = { x: 1920, y: 0, width: 1920, height: 1080 }
const second: ScreenDisplay = {
  id: 2,
  label: 'HDMI',
  width: 1920,
  height: 1080,
  primary: false,
  bounds: rect,
  place: rect
}
const first: ScreenDisplay = {
  id: 1,
  label: 'Laptop',
  width: 1920,
  height: 1080,
  primary: true,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 }
}

describe('HdmiOutput renderer crash', () => {
  let displays: ScreenDisplay[]
  let out: HdmiOutput
  let statuses: string[]

  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    h.FakeWin.all = []
    displays = [first, second]
    statuses = []
    out = new HdmiOutput(
      { enabled: true, displayId: 2 },
      (s) => statuses.push(s.state),
      () => undefined,
      () => undefined,
      () => displays
    )
    out.start()
    h.FakeWin.all[0].ready()
    statuses.length = 0 // only the rebuild is of interest
  })
  afterEach(() => {
    out.shutdown()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('keeps the crashed window on screen until the rebuilt one is ready', () => {
    const [dead] = h.FakeWin.all
    expect(dead.visible).toBe(true)
    dead.crash()
    expect(dead.visible).toBe(true) // never the desktop while waiting
    expect(out.getStatus().state).toBe('showing') // Linux guard stays on

    vi.advanceTimersByTime(1000)
    expect(h.FakeWin.all).toHaveLength(2)
    expect(dead.visible).toBe(true) // still covering while the new one loads
    expect(dead.destroyed).toBe(false)
    expect(out.getStatus().state).toBe('showing')

    h.FakeWin.all[1].ready()
    expect(h.FakeWin.all[1].visible).toBe(true)
    expect(dead.destroyed).toBe(true)
    expect(statuses).not.toContain('hidden')
  })

  it('a display event during the restart wait does not touch the dead window', () => {
    const [dead] = h.FakeWin.all
    dead.crash()
    const shows = out.debug.plans.filter((p) => p === 'show').length
    out.onScreen()
    expect(out.debug.plans.filter((p) => p === 'show').length).toBe(shows)
    expect(out.debug.ready).toBe(false)
    expect(dead.hideCalls).toBe(0)
  })

  it('removes the dead cover when its display goes away', () => {
    const [dead] = h.FakeWin.all
    dead.crash()
    displays = [first]
    out.onScreen()
    expect(dead.visible).toBe(false)
  })
})

describe('HdmiOutput quiet mode', () => {
  afterEach(() => {
    initQuietE2e({}, false)
    h.FakeWin.all = []
  })

  it('parks the HDMI window outside all real displays while keeping plan lifecycle unchanged', () => {
    initQuietE2e({ PPT_QUIET_E2E: '1' }, false)
    h.FakeWin.all = []
    const displays = [first, second]
    const out = new HdmiOutput(
      { enabled: true, displayId: 2 },
      () => undefined,
      () => undefined,
      () => undefined,
      () => displays
    )
    out.start()
    const [win] = h.FakeWin.all
    win.ready()
    expect(win.visible).toBe(true)
    expect(isOutsideDisplays(win.bounds, [first.bounds])).toBe(true)
    expect(win.bounds.width).toBe(rect.width)
    expect(win.bounds.height).toBe(rect.height)
    expect(out.debug.plans).toEqual(['create', 'show'])
    out.onScreen()
    expect(out.debug.plans).toEqual(['create', 'show'])
    out.shutdown()
  })

  it('ignores PPT_QUIET_E2E in a packaged build', () => {
    initQuietE2e({ PPT_QUIET_E2E: '1' }, true)
    h.FakeWin.all = []
    const out = new HdmiOutput(
      { enabled: true, displayId: 2 },
      () => undefined,
      () => undefined,
      () => undefined,
      () => [first, second]
    )
    out.start()
    const [win] = h.FakeWin.all
    win.ready()
    expect(win.bounds).toEqual(rect)
    out.shutdown()
  })
})
