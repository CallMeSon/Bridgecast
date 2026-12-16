import type { BrowserWindowConstructorOptions } from 'electron'

/** The single test environment variable that enables quiet e2e mode. */
export const QUIET_E2E_ENV = 'PPT_QUIET_E2E'

export interface QuietBox {
  x: number
  y: number
  width: number
  height: number
}

/** Gap between parked quiet windows and the leftmost real display edge. */
const QUIET_GAP = 400
/** Minimum horizontal headroom so a window resized up to 4K never touches a display. */
const QUIET_MIN_SPAN = 4096

let active = false

/** Pure check: active only when `PPT_QUIET_E2E=1` and never in a packaged build. */
export function isQuietE2e(env: NodeJS.ProcessEnv, packaged: boolean): boolean {
  return !packaged && env[QUIET_E2E_ENV] === '1'
}

/** Reads `PPT_QUIET_E2E` once at startup (ignored in packaged builds). */
export function initQuietE2e(env: NodeJS.ProcessEnv, packaged: boolean): boolean {
  active = isQuietE2e(env, packaged)
  return active
}

/** True when this process was started in quiet e2e mode. */
export function quietE2e(): boolean {
  return active
}

/** Chromium switches that disable occlusion/background throttling and mute speaker output. */
export function quietChromiumSwitches(): readonly string[] {
  return [
    'disable-renderer-backgrounding',
    'disable-background-timer-throttling',
    'disable-backgrounding-occluded-windows',
    'mute-audio'
  ]
}

/**
 * Horizontal offset that moves any rectangle inside `displays` completely left of all displays
 * while preserving relative x deltas (e.g. HDMI re-plug and resize checks).
 */
export function quietShiftX(
  displays: readonly { x: number; width: number }[],
  minSpan = QUIET_MIN_SPAN
): number {
  if (displays.length === 0) return -minSpan - QUIET_GAP
  const left = Math.min(...displays.map((d) => d.x))
  const right = Math.max(...displays.map((d) => d.x + d.width))
  return left - Math.max(right, left + minSpan) - QUIET_GAP
}

/**
 * Off-screen top-left coordinate for a quiet window of `width` (fully outside all displays,
 * with enough room that resizing up to 4096 px wide still stays outside).
 */
export function quietOrigin(
  displays: readonly { x: number; y: number }[],
  width: number
): { x: number; y: number } {
  if (displays.length === 0) return { x: -Math.max(width, QUIET_MIN_SPAN) - QUIET_GAP, y: 0 }
  const left = Math.min(...displays.map((d) => d.x))
  const top = Math.min(...displays.map((d) => d.y))
  return { x: left - Math.max(width, QUIET_MIN_SPAN) - QUIET_GAP, y: top }
}

/** Shifts `rect` left by `quietShiftX(displays)` so it never intersects any display. */
export function quietRect(rect: QuietBox, displays: readonly QuietBox[]): QuietBox {
  const dx = quietShiftX(displays, Math.max(rect.width, QUIET_MIN_SPAN))
  let x = rect.x + dx
  if (displays.length > 0) {
    const left = Math.min(...displays.map((d) => d.x))
    if (x + rect.width > left - QUIET_GAP) x = left - rect.width - QUIET_GAP
  }
  return { x, y: rect.y, width: rect.width, height: rect.height }
}

/** True when `rect` does not intersect any display in `displays`. */
export function isOutsideDisplays(rect: QuietBox, displays: readonly QuietBox[]): boolean {
  return displays.every(
    (d) =>
      rect.x + rect.width <= d.x ||
      rect.x >= d.x + d.width ||
      rect.y + rect.height <= d.y ||
      rect.y >= d.y + d.height
  )
}

/**
 * Rewrites `BrowserWindow` constructor options for quiet e2e mode: off-screen, unfocusable,
 * off the taskbar, and unthrottled. Returns `opts` unchanged when quiet mode is inactive.
 */
export function quietWindowOptions(
  opts: BrowserWindowConstructorOptions,
  displays: readonly QuietBox[] | (() => readonly QuietBox[])
): BrowserWindowConstructorOptions {
  if (!active) return opts
  const boxes = typeof displays === 'function' ? displays() : displays
  const width = opts.width ?? 1440
  const height = opts.height ?? 900
  const pos =
    opts.x !== undefined && opts.y !== undefined
      ? quietRect({ x: opts.x, y: opts.y, width, height }, boxes)
      : quietOrigin(boxes, width)
  return {
    ...opts,
    x: pos.x,
    y: pos.y,
    show: false,
    focusable: false,
    skipTaskbar: true,
    paintWhenInitiallyHidden: true,
    enableLargerThanScreen: true,
    webPreferences: {
      ...opts.webPreferences,
      backgroundThrottling: false
    }
  }
}
