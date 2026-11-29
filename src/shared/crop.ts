/** The part of a captured slide show window that holds the slide, as fractions 0..1 of the window (macOS: the capture includes the title bar). */
export interface CropRect {
  x: number
  y: number
  width: number
  height: number
  /** Width / height of the slides; the crop area is shown in this shape (absent = fill the box). */
  aspect?: number
}

export function isCropRect(v: unknown): v is CropRect {
  if (typeof v !== 'object' || v === null) return false
  const { x, y, width, height } = v as Record<string, unknown>
  return (
    typeof x === 'number' &&
    Number.isFinite(x) &&
    typeof y === 'number' &&
    Number.isFinite(y) &&
    typeof width === 'number' &&
    Number.isFinite(width) &&
    typeof height === 'number' &&
    Number.isFinite(height) &&
    x >= 0 &&
    y >= 0 &&
    width > 0 &&
    height > 0 &&
    x + width <= 1 &&
    y + height <= 1
  )
}

const formatPercent = (n: number): string =>
  (Object.is(n, -0) || Math.abs(n) < 0.005 ? 0 : n).toFixed(2) + '%'

/**
 * CSS for a <video> (or canvas) that fills a canvas-shaped layer: only the crop area is visible
 * (clip-path), letterboxed or pillarboxed to the slides' aspect like an image; null = no crop.
 */
export function cropStyle(
  c: CropRect | null,
  canvas?: { width: number; height: number }
): { width: string; height: string; left: string; top: string; clipPath: string } | null {
  if (!c) return null
  // The slide's box inside the layer, as fractions of the layer.
  const ratio = c.aspect && canvas ? c.aspect / (canvas.width / canvas.height) : 1
  const boxWidth = Math.min(1, ratio)
  const boxHeight = Math.min(1, 1 / ratio)
  const scaleX = (100 * boxWidth) / c.width
  const scaleY = (100 * boxHeight) / c.height
  const inset = [c.y, 1 - c.x - c.width, 1 - c.y - c.height, c.x]
  return {
    width: formatPercent(scaleX),
    height: formatPercent(scaleY),
    left: formatPercent(50 * (1 - boxWidth) - c.x * scaleX),
    top: formatPercent(50 * (1 - boxHeight) - c.y * scaleY),
    clipPath: `inset(${inset.map((n) => formatPercent(100 * n)).join(' ')})`
  }
}
