import { QUICK_SLIDES } from '../../../shared/ipc'

/**
 * A page not yet drawn waits this long before pdf.js starts: the PNG is already on screen, and
 * quick clicking then never starts drawings nobody will see. A drawing also holds up the next key.
 */
export const VECTOR_DELAY_MS = QUICK_SLIDES ? 400 : 120

/**
 * Zoom redraw waits this long after the last zoom/pan step so movement stays smooth: longer than
 * the gap between wheel notches, so a render does not start in the middle of a scroll.
 */
export const ZOOM_SETTLE_MS = 300

export interface PdfPageHooks {
  /** Draws the page (and renders the next one ahead). */
  render: () => Promise<HTMLCanvasElement>
  onDrawn: (src: HTMLCanvasElement) => void
  /** The page cannot be drawn: the caller keeps the PNG. */
  onFailed: (why: unknown) => void
  /** Fires once, when the page is drawn. */
  onReady: () => void
  /** Wait before drawing; a cancel in that time starts nothing. */
  delayMs?: number
  /** The draw is no longer wanted before it finished (the layer went away or resized). */
  cancel?: () => void
  log?: (msg: string, why?: unknown) => void
}

/**
 * Decodes an image element and reports the outcome only while still active; one the window already
 * holds decoded (`layerDecoding`) is not queued again behind its neighbours.
 * Returns a cancel function for unmount or superseded loads.
 */
export function decodeLayerImage(
  img: Pick<HTMLImageElement, 'decode' | 'decoding' | 'complete'>,
  onLoaded: () => void,
  onFailed: (why: unknown) => void
): () => void {
  let live = true
  const ready = img.decoding === 'sync' && img.complete ? Promise.resolve() : img.decode()
  void ready.then(
    () => {
      if (live) onLoaded()
    },
    (e: unknown) => {
      if (live) onFailed(e)
    }
  )
  return () => {
    live = false
  }
}

/** Runs one page draw for a layer; the returned function cancels it (the layer went away). */
export function showPdfPage(h: PdfPageHooks, label: string): () => void {
  const log = h.log ?? ((m, w) => console.error(m, w))
  let live = true
  let drawing = false
  const draw = (): void => {
    drawing = true
    h.render()
      .then((src) => {
        if (!live) return
        h.onDrawn(src)
        h.onReady()
      })
      .catch((e: unknown) => {
        if (!live) return
        log(`[pdf] ${label} could not be drawn, showing its poster:`, e)
        h.onFailed(e)
      })
      .finally(() => {
        drawing = false
      })
  }
  const wait = h.delayMs ? setTimeout(draw, h.delayMs) : undefined
  if (wait === undefined) draw()
  return () => {
    clearTimeout(wait)
    if (live && drawing) h.cancel?.()
    live = false
  }
}

export interface PdfZoomRect {
  x: number
  y: number
  w: number
  h: number
}

export interface PdfZoomHooks {
  render: () => {
    promise: Promise<{ canvas: HTMLCanvasElement; rect: PdfZoomRect }>
    cancel: () => void
  }
  onDrawn: (src: HTMLCanvasElement, rect: PdfZoomRect) => void
  release?: (src: HTMLCanvasElement) => void
  delayMs?: number
  log?: (msg: string, why?: unknown) => void
}

/**
 * Waits for zoom/pan movement to settle (`ZOOM_SETTLE_MS`), then renders the visible PDF
 * region and hands it to `onDrawn`. Until then, and if the render fails, the soft picture stays
 * (never black); cancelling stops any in-flight render and frees any late canvas.
 */
export function showPdfZoomTile(h: PdfZoomHooks, label: string): () => void {
  const log = h.log ?? ((m, w) => console.warn(m, w))
  const delayMs = h.delayMs ?? ZOOM_SETTLE_MS
  let live = true
  let handle: { cancel: () => void } | null = null

  const settle = setTimeout(() => {
    if (!live) return
    const job = h.render()
    handle = job
    job.promise
      .then(({ canvas, rect }) => {
        if (live) h.onDrawn(canvas, rect)
        h.release?.(canvas)
      })
      .catch((e: unknown) => {
        if (!live) return
        log(`[pdf] ${label} zoom redraw failed, keeping soft picture:`, e)
      })
      .finally(() => {
        handle = null
      })
  }, delayMs)

  return () => {
    live = false
    clearTimeout(settle)
    handle?.cancel()
    handle = null
  }
}
