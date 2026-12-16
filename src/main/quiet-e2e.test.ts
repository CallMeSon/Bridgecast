import { afterEach, describe, expect, it } from 'vitest'
import {
  initQuietE2e,
  isOutsideDisplays,
  isQuietE2e,
  QUIET_E2E_ENV,
  quietChromiumSwitches,
  quietE2e,
  quietOrigin,
  quietRect,
  quietShiftX,
  quietWindowOptions,
  type QuietBox
} from './quiet-e2e'

const PRIMARY: QuietBox = { x: 0, y: 0, width: 1920, height: 1080 }
const LEFT_SECOND: QuietBox = { x: -1920, y: 0, width: 1920, height: 1080 }
const RIGHT_SECOND: QuietBox = { x: 1920, y: 0, width: 1280, height: 720 }

afterEach(() => {
  initQuietE2e({}, false)
})

describe('isQuietE2e / initQuietE2e', () => {
  it('enables quiet mode only when PPT_QUIET_E2E=1 in an unpackaged build', () => {
    expect(isQuietE2e({ [QUIET_E2E_ENV]: '1' }, false)).toBe(true)
    expect(isQuietE2e({}, false)).toBe(false)
    expect(isQuietE2e({ [QUIET_E2E_ENV]: '0' }, false)).toBe(false)
    expect(isQuietE2e({ [QUIET_E2E_ENV]: 'true' }, false)).toBe(false)
  })

  it('does nothing in a packaged build even when PPT_QUIET_E2E=1', () => {
    expect(isQuietE2e({ [QUIET_E2E_ENV]: '1' }, true)).toBe(false)
    expect(initQuietE2e({ [QUIET_E2E_ENV]: '1' }, true)).toBe(false)
    expect(quietE2e()).toBe(false)

    const opts = { x: 100, y: 50, width: 1440, height: 900, show: true }
    expect(quietWindowOptions(opts, [PRIMARY])).toBe(opts)
  })
})

describe('quietOrigin / quietRect / quietShiftX', () => {
  it('places windows fully outside single and multi-display layouts, even after resizing to 4K', () => {
    for (const displays of [[PRIMARY], [PRIMARY, RIGHT_SECOND], [LEFT_SECOND, PRIMARY]]) {
      const origin = quietOrigin(displays, 1440)
      expect(isOutsideDisplays({ ...origin, width: 1440, height: 900 }, displays)).toBe(true)
      expect(isOutsideDisplays({ ...origin, width: 3840, height: 2160 }, displays)).toBe(true)
    }
  })

  it('shifts rectangles outside all displays while preserving relative horizontal moves', () => {
    const displays = [LEFT_SECOND, PRIMARY, RIGHT_SECOND]
    const a = quietRect({ x: 1440, y: 810, width: 480, height: 270 }, displays)
    const b = quietRect({ x: 1340, y: 810, width: 480, height: 270 }, displays)
    const c = quietRect({ x: 1180, y: 720, width: 640, height: 360 }, displays)
    expect(isOutsideDisplays(a, displays)).toBe(true)
    expect(isOutsideDisplays(b, displays)).toBe(true)
    expect(isOutsideDisplays(c, displays)).toBe(true)
    expect(a.x - b.x).toBe(100)
    expect(c.width).toBe(640)
    expect(c.height).toBe(360)
    expect(a.x - 1440).toBe(quietShiftX(displays))
  })

  it('still parks a window outside displays when its initial x is far right of all displays', () => {
    const far = quietRect({ x: 12000, y: 100, width: 520, height: 420 }, [PRIMARY])
    expect(isOutsideDisplays(far, [PRIMARY])).toBe(true)
  })
})

describe('quietWindowOptions', () => {
  it('returns the original options object when quiet mode is inactive', () => {
    initQuietE2e({}, false)
    const opts = { width: 1440, height: 900, show: false }
    expect(quietWindowOptions(opts, [PRIMARY])).toBe(opts)
  })

  it('applies off-screen placement, no focus, no taskbar and no throttling when active', () => {
    initQuietE2e({ [QUIET_E2E_ENV]: '1' }, false)
    const out = quietWindowOptions(
      { width: 1440, height: 900, show: true, webPreferences: { contextIsolation: true } },
      [PRIMARY]
    )
    expect(out.show).toBe(false)
    expect(out.focusable).toBe(false)
    expect(out.skipTaskbar).toBe(true)
    expect(out.paintWhenInitiallyHidden).toBe(true)
    expect(out.enableLargerThanScreen).toBe(true)
    expect(out.webPreferences).toEqual({
      contextIsolation: true,
      backgroundThrottling: false
    })
    expect(
      isOutsideDisplays({ x: out.x!, y: out.y!, width: out.width!, height: out.height! }, [PRIMARY])
    ).toBe(true)
  })

  it('exposes the Chromium switches for throttling and muted speakers', () => {
    expect(quietChromiumSwitches()).toContain('mute-audio')
    expect(quietChromiumSwitches()).toContain('disable-backgrounding-occluded-windows')
    expect(quietChromiumSwitches()).toContain('disable-background-timer-throttling')
    expect(quietChromiumSwitches()).toContain('disable-renderer-backgrounding')
  })
})
