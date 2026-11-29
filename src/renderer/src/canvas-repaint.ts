/** The part of a canvas element `repaintCanvases` uses (tests pass fakes). */
export interface RepaintableCanvas {
  width: number
  height: number
  getContext(id: '2d'): Pick<CanvasRenderingContext2D, 'getImageData' | 'putImageData'> | null
}

/**
 * Draws every 2D canvas again with its own pixels, unchanged. An offscreen window's resize can
 * drop what a canvas shows from every later frame (the page stays black until the canvas is
 * drawn again; a style change or invalidate() does not bring it back). Writing back one pixel is
 * enough for the canvas to hand its whole picture to the compositor again. Returns how many
 * canvases were drawn; empty ones and canvases with another kind of context are skipped.
 */
export function repaintCanvases(canvases: Iterable<RepaintableCanvas>): number {
  let n = 0
  for (const c of canvases) {
    if (!c.width || !c.height) continue
    const ctx = c.getContext('2d')
    if (!ctx) continue
    ctx.putImageData(ctx.getImageData(0, 0, 1, 1), 0, 0)
    n++
  }
  return n
}
