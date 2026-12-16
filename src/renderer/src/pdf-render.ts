import type { DeckFit } from '../../shared/canvas'
import { viewRect, type Zoom } from '../../shared/zoom'

/** Longest side of a rendered page canvas (Chromium's limit is 16384). */
export const MAX_PDF_SIDE = 8192
/** Largest area of a rendered page canvas (~16 MP); 5-7 of them are held at once. */
export const MAX_PDF_PIXELS = 16_000_000

/**
 * Canvas size to render a PDF page at so it is sharp on a `stage` of CSS pixels at
 * device pixel ratio `dpr`. `page` is the page at scale 1 (points). `fit` follows the
 * deck: contain (`fit`) and cover (`fill`) keep the page aspect (the canvas is the
 * whole scaled page and CSS object-fit places it); `stretch` renders exactly the stage
 * and `scale` is its horizontal scale (the caller adds the vertical ratio).
 */
export function pdfRenderSize(
  stage: { width: number; height: number },
  page: { width: number; height: number },
  fit: DeckFit,
  dpr: number
): { width: number; height: number; scale: number } {
  const pw = Math.max(page.width, 1)
  const ph = Math.max(page.height, 1)
  const sx = stage.width / pw
  const sy = stage.height / ph
  let scale: number
  let w: number
  let h: number
  if (fit === 'stretch') {
    w = Math.max(stage.width * dpr, 1)
    h = Math.max(stage.height * dpr, 1)
    scale = sx * dpr
  } else {
    scale = Math.max(fit === 'fill' ? Math.max(sx, sy) : Math.min(sx, sy), 0) * dpr
    w = pw * scale
    h = ph * scale
  }
  // CSS scales the canvas up to the stage, so a clamp only costs sharpness.
  const k = Math.min(
    1,
    MAX_PDF_SIDE / Math.max(w, h, 1),
    Math.sqrt(MAX_PDF_PIXELS / Math.max(w * h, 1))
  )
  return {
    width: Math.max(1, Math.round(w * k)),
    height: Math.max(1, Math.round(h * k)),
    scale: scale * k
  }
}

export interface PdfZoomPlan {
  /** Tile canvas backing dimensions (bounded to 1x stage pixels, never zoomed^2). */
  width: number
  height: number
  /** Visible normalized rectangle inside `.pdf-box` (matches `viewRect(zoom)`). */
  rect: { x: number; y: number; w: number; h: number }
  /** Scale passed to `page.getViewport({ scale })` so fonts and patterns render crisp. */
  viewportScale: number
  /** Affine transform `[a, 0, 0, d, tx, ty]` applied after `viewport` into tile pixels. */
  transform: [number, number, number, number, number, number]
  /** Page paper rectangle in tile canvas pixel coordinates (for white fill + clipping). */
  paper: { x: number; y: number; width: number; height: number }
}

/**
 * Tile geometry for rendering only the visible zoomed region of a PDF page at native
 * stage resolution (`stage * dpr`, capped by `MAX_PDF_SIDE` / `MAX_PDF_PIXELS`). Matches
 * the 1x base canvas's `object-fit` placement for Fit, Fill and Stretch on any canvas aspect.
 */
export function pdfZoomPlan(
  stage: { width: number; height: number },
  page: { width: number; height: number },
  fit: DeckFit,
  dpr: number,
  zoom: Zoom
): PdfZoomPlan {
  const sw = Math.max(stage.width, 1)
  const sh = Math.max(stage.height, 1)
  const pw = Math.max(page.width, 1)
  const ph = Math.max(page.height, 1)

  const rawW = Math.max(sw * dpr, 1)
  const rawH = Math.max(sh * dpr, 1)
  const cap = Math.min(
    1,
    MAX_PDF_SIDE / Math.max(rawW, rawH, 1),
    Math.sqrt(MAX_PDF_PIXELS / Math.max(rawW * rawH, 1))
  )
  const width = Math.max(1, Math.round(rawW * cap))
  const height = Math.max(1, Math.round(rawH * cap))

  let sx: number
  let sy: number
  let offX: number
  let offY: number
  if (fit === 'stretch') {
    sx = sw / pw
    sy = sh / ph
    offX = 0
    offY = 0
  } else {
    const s = fit === 'fill' ? Math.max(sw / pw, sh / ph) : Math.min(sw / pw, sh / ph)
    sx = s
    sy = s
    offX = (sw - pw * s) / 2
    offY = (sh - ph * s) / 2
  }

  const rect = viewRect(zoom)
  const visX = rect.x * sw
  const visY = rect.y * sh
  const pxPerCssX = width / (rect.w * sw)
  const pxPerCssY = height / (rect.h * sh)
  const scaleX = sx * pxPerCssX
  const scaleY = sy * pxPerCssY
  const tx = (offX - visX) * pxPerCssX
  const ty = (offY - visY) * pxPerCssY
  const viewportScale = Math.max(scaleX, scaleY, 1e-6)

  return {
    width,
    height,
    rect,
    viewportScale,
    transform: [scaleX / viewportScale, 0, 0, scaleY / viewportScale, tx, ty],
    paper: { x: tx, y: ty, width: pw * scaleX, height: ph * scaleY }
  }
}
