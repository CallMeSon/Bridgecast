import type { BrowserWindowConstructorOptions } from 'electron'
import { APP_ORIGIN } from './app-protocol'
import { quietWindowOptions } from './quiet-e2e'

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export const POPOUT_MIN = { width: 240, height: 160 }
const DEFAULT_SIZE = { width: 640, height: 480 }
/** A window with less than this much on one display is taken for lost (monitor unplugged). */
const VISIBLE_MIN = { width: 100, height: 60 }

/** Only the app's own `popout.html` (dev: on the dev server origin); query and hash are fine. */
export function isPopoutUrl(url: string, devUrl: string | undefined): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.pathname !== '/popout.html' || u.username || u.password) return false
  if (u.protocol === 'app:') return `${u.protocol}//${u.host}` === APP_ORIGIN
  if (!devUrl || !u.protocol.startsWith('http')) return false
  try {
    return u.origin === new URL(devUrl).origin
  } catch {
    return false
  }
}

/** dockview sends `top=…,left=…,width=…,height=…`; anything not a finite number is dropped. */
export function parseWindowFeatures(features: string): Partial<Box> {
  const out: Partial<Box> = {}
  const key = { left: 'x', top: 'y', width: 'width', height: 'height' } as const
  for (const part of features.split(',')) {
    const [k, v] = part.split('=').map((s) => s.trim())
    const name = key[k as keyof typeof key]
    const n = v === undefined || v === '' ? NaN : Number(v)
    if (name && Number.isFinite(n)) out[name] = Math.round(n)
  }
  return out
}

function overlap(a: Box, b: Box): { width: number; height: number } {
  return {
    width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
    height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  }
}

/**
 * Keeps a window on the connected displays: wholly inside the work area it mostly sits on,
 * shrunk if bigger, and centred on the primary display when (almost) nothing of it is visible.
 */
export function clampToDisplays(box: Box, workAreas: Box[], primary: Box): Box {
  const fit = (b: Box, area: Box): Box => {
    const width = Math.min(b.width, area.width)
    const height = Math.min(b.height, area.height)
    return {
      width,
      height,
      x: Math.min(Math.max(b.x, area.x), area.x + area.width - width),
      y: Math.min(Math.max(b.y, area.y), area.y + area.height - height)
    }
  }
  let best: Box | null = null
  let bestArea = 0
  for (const w of workAreas) {
    const o = overlap(box, w)
    if (
      o.width >= Math.min(VISIBLE_MIN.width, box.width) &&
      o.height >= Math.min(VISIBLE_MIN.height, box.height) &&
      o.width * o.height > bestArea
    ) {
      best = w
      bestArea = o.width * o.height
    }
  }
  if (best) return fit(box, best)
  const c = fit({ ...box, x: 0, y: 0 }, { ...primary, x: 0, y: 0 })
  return {
    ...c,
    x: primary.x + Math.round((primary.width - c.width) / 2),
    y: primary.y + Math.round((primary.height - c.height) / 2)
  }
}

/**
 * Options for a pop-out. The features size is dockview's INNER size, so it is applied as content
 * size (`useContentSize`); otherwise each restore shrinks the window by its frame. The caller
 * clamps the real outer bounds again on `did-create-window`, when the frame is known.
 */
export function popoutWindowOptions(
  features: string,
  workAreas: Box[],
  primary: Box,
  displays: readonly Box[] = workAreas
): BrowserWindowConstructorOptions {
  const f = parseWindowFeatures(features)
  const size = {
    width: Math.max(f.width ?? DEFAULT_SIZE.width, POPOUT_MIN.width),
    height: Math.max(f.height ?? DEFAULT_SIZE.height, POPOUT_MIN.height)
  }
  const placed =
    f.x !== undefined && f.y !== undefined
      ? clampToDisplays({ ...size, x: f.x, y: f.y }, workAreas, primary)
      : size
  return quietWindowOptions(
    {
      ...placed,
      minWidth: POPOUT_MIN.width,
      minHeight: POPOUT_MIN.height,
      useContentSize: true,
      autoHideMenuBar: true,
      title: 'Bridgecast',
      backgroundColor: '#0a0a0a',
      webPreferences: {
        sandbox: false,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    },
    displays
  )
}
