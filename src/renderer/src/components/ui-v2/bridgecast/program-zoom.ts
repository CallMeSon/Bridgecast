export interface ZoomViewportRect {
  /** Left offset of the visible viewport within the slide, normalized [0, 1]. */
  x: number
  /** Top offset of the visible viewport within the slide, normalized [0, 1]. */
  y: number
  /** Visible width fraction of the slide, normalized (0, 1]. */
  width: number
  /** Visible height fraction of the slide, normalized (0, 1]. */
  height: number
}

export type ZoomLabelFormat = 'multiplier' | 'percent'

export const DEFAULT_MIN_ZOOM = 1
export const DEFAULT_MAX_ZOOM = 4

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  if (value < min) return min
  if (value > max) return max
  return value
}

/**
 * Clamps a zoom factor to [min, max], falling back to `min` for non-finite inputs.
 */
export function clampZoomLevel(
  level: number,
  min: number = DEFAULT_MIN_ZOOM,
  max: number = DEFAULT_MAX_ZOOM
): number {
  const safeMin = Number.isFinite(min) && min > 0 ? min : DEFAULT_MIN_ZOOM
  const safeMax = Number.isFinite(max) && max >= safeMin ? max : Math.max(safeMin, DEFAULT_MAX_ZOOM)
  return clamp(level, safeMin, safeMax)
}

/**
 * Formats a zoom level for the Program zoom toolbar label (tabular-nums).
 * - `'multiplier'` (default): `"1×"`, `"1.5×"`, `"2×"`
 * - `'percent'`: `"100%"`, `"150%"`, `"200%"`
 */
export function formatZoomLabel(level: number, format: ZoomLabelFormat = 'multiplier'): string {
  const safe = Number.isFinite(level) && level > 0 ? level : DEFAULT_MIN_ZOOM
  if (format === 'percent') {
    return `${Math.round(safe * 100)}%`
  }
  const rounded = Math.round(safe * 10) / 10
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
  return `${text}\u00D7`
}

/**
 * Clamps a normalized viewport rectangle so it stays strictly inside [0, 1] × [0, 1]
 * without overflowing past the right or bottom edges.
 */
export function clampViewportRect(rect: ZoomViewportRect): ZoomViewportRect {
  const width = clamp(rect.width, 0, 1)
  const height = clamp(rect.height, 0, 1)
  const x = clamp(rect.x, 0, 1 - width)
  const y = clamp(rect.y, 0, 1 - height)
  return { x, y, width, height }
}

/**
 * Computes a clamped viewport rectangle for a given zoom factor and normalized center point.
 */
export function viewportRectFromZoom(
  level: number,
  centerX: number = 0.5,
  centerY: number = 0.5
): ZoomViewportRect {
  const safeZoom = Math.max(DEFAULT_MIN_ZOOM, Number.isFinite(level) ? level : DEFAULT_MIN_ZOOM)
  const width = 1 / safeZoom
  const height = 1 / safeZoom
  const cx = Number.isFinite(centerX) ? centerX : 0.5
  const cy = Number.isFinite(centerY) ? centerY : 0.5
  return clampViewportRect({
    x: cx - width / 2,
    y: cy - height / 2,
    width,
    height
  })
}

/**
 * Converts a normalized viewport rectangle into clamped CSS percentage strings (0..100%).
 */
export function viewportRectToPercentStyle(rect: ZoomViewportRect): {
  left: string
  top: string
  width: string
  height: string
} {
  const clamped = clampViewportRect(rect)
  const pct = (n: number): string => `${Math.round(n * 1000) / 10}%`
  return {
    left: pct(clamped.x),
    top: pct(clamped.y),
    width: pct(clamped.width),
    height: pct(clamped.height)
  }
}
