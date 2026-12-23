import { beforeEach, describe, expect, it, vi } from 'vitest'

const destroy = vi.fn(() => Promise.resolve())
const getDocument = vi.fn()
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  GlobalWorkerOptions: {},
  getDocument: (...a: unknown[]) => getDocument(...a)
}))
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({ default: 'worker.js' }))

import { acquirePdf, dropPdfPage, releasePdf, renderPdfPage, renderPdfZoomTile } from './pdf-doc'

const made: { width: number; height: number }[] = []

beforeEach(() => {
  made.length = 0
  destroy.mockClear()
  getDocument.mockReset()
  getDocument.mockImplementation(() => ({
    destroy,
    promise: Promise.resolve({
      numPages: 20,
      getPage: () =>
        Promise.resolve({
          getViewport: ({ scale }: { scale: number }) => ({
            width: 100 * scale,
            height: 50 * scale
          }),
          render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
          cleanup: vi.fn()
        })
    })
  }))
  vi.stubGlobal('document', {
    createElement: () => {
      const c = { width: 0, height: 0, getContext: () => ({ fillRect: vi.fn(), fillStyle: '' }) }
      made.push(c)
      return c
    }
  })
})

const stage = { width: 100, height: 50 }

describe('pdf-doc', () => {
  it('shares one document per URL and destroys it with the last release', async () => {
    const a = acquirePdf('slide://d/source.pdf')
    const b = acquirePdf('slide://d/source.pdf')
    expect(b).toBe(a)
    expect(getDocument).toHaveBeenCalledTimes(1)
    const page = await renderPdfPage(a, 1, stage, 'fit', 1)
    expect(page.width).toBe(100)
    releasePdf(a)
    expect(destroy).not.toHaveBeenCalled()
    releasePdf(b)
    await flushPromises()
    expect(destroy).toHaveBeenCalledTimes(1)
    expect(page.width).toBe(0)
    expect(page.height).toBe(0)
    // A new acquire loads again.
    releasePdf(acquirePdf('slide://d/source.pdf'))
    expect(getDocument).toHaveBeenCalledTimes(2)
  })

  it('loads with hardware canvases and cleans up only pages older than the last two', async () => {
    const pages = new Map<number, { cleanup: ReturnType<typeof vi.fn> }>()
    getDocument.mockImplementation(() => ({
      destroy,
      promise: Promise.resolve({
        numPages: 20,
        getPage: (n: number) => {
          const p = pages.get(n) ?? {
            getViewport: ({ scale }: { scale: number }) => ({
              width: 100 * scale,
              height: 50 * scale
            }),
            render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
            cleanup: vi.fn()
          }
          pages.set(n, p)
          return Promise.resolve(p)
        }
      })
    }))
    const e = acquirePdf('slide://f/source.pdf')
    expect(getDocument).toHaveBeenCalledWith({ url: 'slide://f/source.pdf', enableHWA: true })
    await renderPdfPage(e, 1, stage, 'fit', 1)
    await renderPdfPage(e, 2, stage, 'fit', 1)
    expect(pages.get(1)!.cleanup).not.toHaveBeenCalled()
    await renderPdfPage(e, 3, stage, 'fit', 1)
    expect(pages.get(1)!.cleanup).toHaveBeenCalledTimes(1)
    expect(pages.get(2)!.cleanup).not.toHaveBeenCalled()
    releasePdf(e)
  })

  it('keeps at most 4 rendered pages, freeing the oldest', async () => {
    const e = acquirePdf('slide://e/source.pdf')
    const pages: HTMLCanvasElement[] = []
    for (let n = 1; n <= 6; n++) pages.push(await renderPdfPage(e, n, stage, 'fit', 1))
    await flushPromises()
    expect(e.pages.size).toBe(4)
    expect(pages[0].width).toBe(0)
    expect(pages[1].width).toBe(0)
    expect(pages[5].width).toBe(100)
    // Asking again for a kept page returns the same canvas (the page rendered ahead).
    expect(await renderPdfPage(e, 6, stage, 'fit', 1)).toBe(pages[5])
    releasePdf(e)
  })

  it('a render no layer waits for any more is cancelled; one still wanted keeps running', async () => {
    let finish = (): void => undefined
    const cancel = vi.fn()
    getDocument.mockImplementation(() => ({
      destroy,
      promise: Promise.resolve({
        numPages: 20,
        getPage: () =>
          Promise.resolve({
            getViewport: ({ scale }: { scale: number }) => ({
              width: 100 * scale,
              height: 50 * scale
            }),
            render: () => ({
              promise: new Promise<void>((r) => (finish = r)),
              cancel
            }),
            cleanup: vi.fn()
          })
      })
    }))
    const e = acquirePdf('slide://f/source.pdf')
    const first = renderPdfPage(e, 1, stage, 'fit', 1)
    const second = renderPdfPage(e, 1, stage, 'fit', 1)
    await flushPromises()
    dropPdfPage(e, 1, stage, 'fit', 1)
    expect(cancel).not.toHaveBeenCalled() // the other layer still waits
    dropPdfPage(e, 1, stage, 'fit', 1)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(e.pages.size).toBe(0)
    finish()
    void first.catch(() => undefined)
    void second.catch(() => undefined)
    // A finished page is never cancelled (it stays cached for the next layer).
    const ok = renderPdfPage(e, 2, stage, 'fit', 1)
    await flushPromises()
    finish()
    await ok
    dropPdfPage(e, 2, stage, 'fit', 1)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(e.pages.size).toBe(1)
    releasePdf(e)
  })

  it('asking for a page gives up a render ahead of any other page', async () => {
    const cancel = vi.fn()
    getDocument.mockImplementation(() => ({
      destroy,
      promise: Promise.resolve({
        numPages: 20,
        getPage: () =>
          Promise.resolve({
            getViewport: ({ scale }: { scale: number }) => ({
              width: 100 * scale,
              height: 50 * scale
            }),
            render: () => ({ promise: new Promise<void>(() => undefined), cancel }),
            cleanup: vi.fn()
          })
      })
    }))
    const e = acquirePdf('slide://g/source.pdf')
    void renderPdfPage(e, 2, stage, 'fit', 1, true)
    await flushPromises()
    void renderPdfPage(e, 7, stage, 'fit', 1)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(e.pages.size).toBe(1)
    releasePdf(e)
  })

  it('renderPdfZoomTile draws only the visible tile, preserves 1x page cache, and cancels cleanly', async () => {
    const renderSpy = vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() }))
    const fillRect = vi.fn()
    const rect = vi.fn()
    const clip = vi.fn()
    const save = vi.fn()
    const restore = vi.fn()
    const beginPath = vi.fn()
    getDocument.mockImplementation(() => ({
      destroy,
      promise: Promise.resolve({
        numPages: 5,
        getPage: () =>
          Promise.resolve({
            getViewport: ({ scale }: { scale: number }) => ({
              width: 100 * scale,
              height: 50 * scale
            }),
            render: renderSpy,
            cleanup: vi.fn()
          })
      })
    }))
    vi.stubGlobal('document', {
      createElement: () => {
        const c = {
          width: 0,
          height: 0,
          getContext: () => ({
            fillRect,
            fillStyle: '',
            rect,
            clip,
            save,
            restore,
            beginPath
          })
        }
        made.push(c)
        return c
      }
    })
    const e = acquirePdf('slide://z/source.pdf')
    await renderPdfPage(e, 1, stage, 'fit', 1)
    expect(e.pages.size).toBe(1)

    const job = renderPdfZoomTile(e, 1, { width: 1920, height: 1080 }, 'fit', 1, {
      scale: 4,
      cx: 0.5,
      cy: 0.5
    })
    const tile = await job.promise
    expect(tile.canvas.width).toBe(1920)
    expect(tile.canvas.height).toBe(1080)
    expect(tile.rect).toEqual({ x: 0.375, y: 0.375, w: 0.25, h: 0.25 })
    // 1x page cache untouched by zoom tile.
    expect(e.pages.size).toBe(1)
    // Passed transparent background so black letterbox stays black, and clipped to paper.
    expect(renderSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ background: 'rgba(0,0,0,0)' })
    )
    expect(clip).toHaveBeenCalledTimes(1)
    expect(restore).toHaveBeenCalledTimes(1)
    releasePdf(e)
  })

  it('cancelling renderPdfZoomTile mid-render cancels pdf.js and frees the tile canvas', async () => {
    const cancel = vi.fn()
    let rejectRender: (e: unknown) => void = () => undefined
    getDocument.mockImplementation(() => ({
      destroy,
      promise: Promise.resolve({
        numPages: 5,
        getPage: () =>
          Promise.resolve({
            getViewport: ({ scale }: { scale: number }) => ({
              width: 100 * scale,
              height: 50 * scale
            }),
            render: () => ({
              promise: new Promise<void>((_, rej) => (rejectRender = rej)),
              cancel
            }),
            cleanup: vi.fn()
          })
      })
    }))
    vi.stubGlobal('document', {
      createElement: () => {
        const c = {
          width: 0,
          height: 0,
          getContext: () => ({
            fillRect: vi.fn(),
            fillStyle: '',
            rect: vi.fn(),
            clip: vi.fn(),
            save: vi.fn(),
            restore: vi.fn(),
            beginPath: vi.fn()
          })
        }
        made.push(c)
        return c
      }
    })
    const e = acquirePdf('slide://zc/source.pdf')
    const job = renderPdfZoomTile(e, 1, stage, 'fit', 1, { scale: 2, cx: 0.5, cy: 0.5 })
    await flushPromises()
    job.cancel()
    expect(cancel).toHaveBeenCalledTimes(1)
    rejectRender(new Error('cancelled'))
    await expect(job.promise).rejects.toThrow()
    // Offscreen tile canvas freed immediately.
    expect(made.at(-1)?.width).toBe(0)
    expect(made.at(-1)?.height).toBe(0)
    releasePdf(e)
  })
})

const flushPromises = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
