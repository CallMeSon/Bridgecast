import { afterEach, describe, expect, it } from 'vitest'
import {
  type Box,
  clampToDisplays,
  isPopoutUrl,
  parseWindowFeatures,
  popoutWindowOptions,
  POPOUT_MIN
} from './popout-policy'
import { initQuietE2e, isOutsideDisplays } from './quiet-e2e'

const DEV = 'http://localhost:5173'
const P = { x: 0, y: 0, width: 1920, height: 1040 }
const S = { x: 1920, y: 0, width: 1280, height: 1000 }

describe('isPopoutUrl', () => {
  it('accepts only the app popout page', () => {
    expect(isPopoutUrl('app://bridgecast/popout.html', undefined)).toBe(true)
    expect(isPopoutUrl('app://bridgecast/popout.html?x=1', undefined)).toBe(true)
    expect(isPopoutUrl('http://localhost:5173/popout.html', DEV)).toBe(true)
    for (const [u, d] of [
      ['app://bridgecast/index.html', undefined],
      ['app://other/popout.html', undefined],
      ['file:///C:/app/popout.html', DEV],
      ['javascript:alert(1)', DEV],
      ['http://localhost:5173/popout.html', undefined],
      ['http://evil.test/popout.html', DEV],
      ['not a url', DEV]
    ] as const)
      expect(isPopoutUrl(u, d), u).toBe(false)
  })
})

describe('parseWindowFeatures', () => {
  it('reads dockview features and drops non-numbers', () => {
    expect(parseWindowFeatures('top=10,left=20,width=300,height=200')).toEqual({
      y: 10,
      x: 20,
      width: 300,
      height: 200
    })
    expect(parseWindowFeatures('top=undefined,left=,width=NaN,height=5')).toEqual({ height: 5 })
  })
})

describe('clampToDisplays', () => {
  const b = (x: number, y: number, width = 800, height = 600): Box => ({ x, y, width, height })
  it('keeps a box inside, or on a present second display', () => {
    expect(clampToDisplays(b(100, 100), [P, S], P)).toEqual(b(100, 100))
    expect(clampToDisplays(b(2000, 50), [P, S], P)).toEqual(b(2000, 50))
  })
  it('centres on primary when fully off', () => {
    expect(clampToDisplays(b(5000, 50), [P], P)).toEqual(b(560, 220))
  })
  it('shifts a partly off box inside', () => {
    expect(clampToDisplays(b(1500, 700), [P], P)).toEqual(b(1120, 440))
  })
  it('shrinks a box bigger than the work area', () => {
    expect(clampToDisplays(b(0, 0, 3000, 2000), [P], P)).toEqual(P)
  })
  it('centres when only 20 px show', () => {
    expect(clampToDisplays(b(1900, 100), [P], P)).toEqual(b(560, 220))
  })
})

describe('popoutWindowOptions', () => {
  it('uses content size, min size and hardened prefs without a preload', () => {
    const o = popoutWindowOptions('top=10,left=20,width=300,height=200', [P], P)
    expect(o).toMatchObject({ x: 20, y: 10, width: 300, height: 200, useContentSize: true })
    expect(o.minWidth).toBe(POPOUT_MIN.width)
    expect(o.minHeight).toBe(POPOUT_MIN.height)
    expect(o).toMatchObject({
      autoHideMenuBar: true,
      title: 'Bridgecast',
      backgroundColor: '#13141b'
    })
    expect(o.webPreferences).toEqual({
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    })
    expect(o.webPreferences).not.toHaveProperty('preload')
  })
  it('leaves position to the OS when features carry none', () => {
    const o = popoutWindowOptions('', [P], P)
    expect(o.x).toBeUndefined()
    expect(o.width).toBeGreaterThanOrEqual(POPOUT_MIN.width)
  })

  describe('quiet mode', () => {
    afterEach(() => initQuietE2e({}, false))

    it('opens pop-outs outside all displays without focus or taskbar when active', () => {
      initQuietE2e({ PPT_QUIET_E2E: '1' }, false)
      const o = popoutWindowOptions('top=10,left=20,width=300,height=200', [P], P, [P, S])
      expect(o.show).toBe(false)
      expect(o.focusable).toBe(false)
      expect(o.skipTaskbar).toBe(true)
      expect(
        isOutsideDisplays({ x: o.x!, y: o.y!, width: o.width!, height: o.height! }, [P, S])
      ).toBe(true)
    })

    it('does nothing in a packaged build', () => {
      initQuietE2e({ PPT_QUIET_E2E: '1' }, true)
      const o = popoutWindowOptions('top=10,left=20,width=300,height=200', [P], P, [P, S])
      expect(o.x).toBe(20)
      expect(o.y).toBe(10)
      expect(o.show).toBeUndefined()
      expect(o.focusable).toBeUndefined()
    })
  })
})
