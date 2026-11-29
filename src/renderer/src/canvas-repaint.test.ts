import { describe, expect, it, vi } from 'vitest'
import { repaintCanvases, type RepaintableCanvas } from './canvas-repaint'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the inferred fakes are the point
function fake(width: number, height: number, has2d = true) {
  const px = { data: [1, 2, 3, 4] } as unknown as ImageData
  const ctx = { getImageData: vi.fn(() => px), putImageData: vi.fn() }
  const c: RepaintableCanvas = {
    width,
    height,
    getContext: () =>
      has2d ? (ctx as unknown as ReturnType<RepaintableCanvas['getContext']>) : null
  }
  return { c, ctx, px }
}

describe('repaintCanvases', () => {
  it('writes each canvas one of its own pixels back, unchanged', () => {
    const a = fake(1920, 1080)
    expect(repaintCanvases([a.c])).toBe(1)
    expect(a.ctx.getImageData).toHaveBeenCalledWith(0, 0, 1, 1)
    expect(a.ctx.putImageData).toHaveBeenCalledWith(a.px, 0, 0)
  })

  it('skips empty canvases and canvases without a 2D context (WebGL)', () => {
    const empty = fake(0, 0)
    const gl = fake(10, 10, false)
    const ok = fake(10, 10)
    expect(repaintCanvases([empty.c, gl.c, ok.c])).toBe(1)
    expect(empty.ctx.getImageData).not.toHaveBeenCalled()
  })
})
