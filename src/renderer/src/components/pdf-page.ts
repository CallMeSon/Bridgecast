/** Longest a page may take to draw before the layer gives up and shows its poster. */
export const PDF_PENDING_MS = 3000

/** Zoom redraw waits this long after the last zoom/pan step so movement stays smooth. */
export const ZOOM_SETTLE_MS = 180

export interface PdfPageHooks {
  /** Draws the page (and renders the next one ahead). */
  render: () => Promise<HTMLCanvasElement>
  onDrawn: (src: HTMLCanvasElement) => void
  /** The page cannot be drawn: caller loads the poster before calling onReady. */
  onFailed: (why: unknown) => void
  /** Fires once, when the page is drawn. */
  onReady: () => void
  /**
   * True when this page is already drawn on screen (resize or fit change): keep that picture
   * while the redraw runs, use a late render instead of timing out, and only fail on error.
   */
  redraw?: boolean
  /** The draw is no longer wanted before it finished (the layer went away or resized). */
  cancel?: () => void
  log?: (msg: string, why?: unknown) => void
}

/**
 * Decodes an image element and reports the outcome only while still active.
 * Returns a cancel function for unmount or superseded loads.
 */
export function decodeLayerImage(
  img: { decode(): Promise<void> },
  onLoaded: () => void,
  onFailed: (why: unknown) => void
): () => void {
  let live = true
  void img.decode().then(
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
  let settled = false
  let done = false
  const giveUp = h.redraw
    ? undefined
    : setTimeout(() => {
        if (!live || done) return
        done = true
        log(`[pdf] ${label} took over ${PDF_PENDING_MS} ms, showing its poster`)
        h.onFailed('timeout')
      }, PDF_PENDING_MS)
  h.render()
    .then((src) => {
      if (!live || done) return
      done = true
      h.onDrawn(src)
      h.onReady()
    })
    .catch((e: unknown) => {
      if (!live || done) return
      done = true
      log(`[pdf] ${label} could not be drawn, showing its poster:`, e)
      h.onFailed(e)
    })
    .finally(() => {
      settled = true
      clearTimeout(giveUp)
    })
  return () => {
    if (live && !settled) h.cancel?.()
    live = false
    clearTimeout(giveUp)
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
  timeoutMs?: number
  log?: (msg: string, why?: unknown) => void
}

/**
 * Waits for zoom/pan movement to settle (`ZOOM_SETTLE_MS`), then renders the visible PDF
 * region and hands it to `onDrawn`. Slow or failed renders leave the soft picture in place
 * (never black); cancelling stops any in-flight render and frees any late canvas.
 */
export function showPdfZoomTile(h: PdfZoomHooks, label: string): () => void {
  const log = h.log ?? ((m, w) => console.warn(m, w))
  const delayMs = h.delayMs ?? ZOOM_SETTLE_MS
  const timeoutMs = h.timeoutMs ?? PDF_PENDING_MS
  let live = true
  let handle: { cancel: () => void } | null = null
  let giveUp: ReturnType<typeof setTimeout> | undefined

  const settle = setTimeout(() => {
    if (!live) return
    const job = h.render()
    handle = job
    giveUp = setTimeout(() => {
      if (!live) return
      live = false
      job.cancel()
      log(`[pdf] ${label} zoom redraw took over ${timeoutMs} ms, keeping soft picture`)
    }, timeoutMs)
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
        clearTimeout(giveUp)
        handle = null
      })
  }, delayMs)

  return () => {
    live = false
    clearTimeout(settle)
    clearTimeout(giveUp)
    handle?.cancel()
    handle = null
  }
}
