import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  VECTOR_DELAY_MS,
  ZOOM_SETTLE_MS,
  decodeLayerImage,
  showPdfPage,
  showPdfZoomTile
} from './pdf-page'

const canvas = { width: 10, height: 10 } as HTMLCanvasElement
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

function hooks(render: () => Promise<HTMLCanvasElement>): {
  render: () => Promise<HTMLCanvasElement>
  onDrawn: Mock
  onFailed: Mock
  onReady: Mock
  log: Mock
} {
  return {
    render,
    onDrawn: vi.fn(),
    onFailed: vi.fn(),
    onReady: vi.fn(),
    log: vi.fn()
  }
}

describe('showPdfPage', () => {
  it('an unrenderable page: calls onFailed without onReady so the layer waits for the poster to decode; the next page stays vector', async () => {
    const bad = hooks(() => Promise.reject(new Error('bad page')))
    showPdfPage(bad, 'deck page 2')
    await flush()
    expect(bad.onFailed).toHaveBeenCalledTimes(1)
    expect(bad.onDrawn).not.toHaveBeenCalled()
    expect(bad.log).toHaveBeenCalledTimes(1)
    expect(bad.onReady).not.toHaveBeenCalled()

    const good = hooks(() => Promise.resolve(canvas))
    showPdfPage(good, 'deck page 3')
    await flush()
    expect(good.onDrawn).toHaveBeenCalledWith(canvas)
    expect(good.onFailed).not.toHaveBeenCalled()
    expect(good.log).not.toHaveBeenCalled()
    expect(good.onReady).toHaveBeenCalledTimes(1)
  })

  describe('delay and cancel', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())
    it('a page passed by within VECTOR_DELAY_MS is never drawn', async () => {
      const render = vi.fn(() => Promise.resolve(canvas))
      const cancel = vi.fn()
      showPdfPage({ ...hooks(render), cancel, delayMs: VECTOR_DELAY_MS }, 'x')()
      await vi.advanceTimersByTimeAsync(VECTOR_DELAY_MS * 2)
      expect(render).not.toHaveBeenCalled()
      expect(cancel).not.toHaveBeenCalled()
    })
    it('a page that stays is drawn after the delay, however long it takes', async () => {
      let finishLate: (c: HTMLCanvasElement) => void = () => undefined
      const render = vi.fn(() => new Promise<HTMLCanvasElement>((r) => (finishLate = r)))
      const h = { ...hooks(render), delayMs: VECTOR_DELAY_MS }
      showPdfPage(h, 'x')
      await vi.advanceTimersByTimeAsync(VECTOR_DELAY_MS)
      expect(render).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(h.onFailed).not.toHaveBeenCalled()
      finishLate(canvas)
      await vi.advanceTimersByTimeAsync(0)
      expect(h.onDrawn).toHaveBeenCalledWith(canvas)
      expect(h.onReady).toHaveBeenCalledTimes(1)
    })
    it('a layer that goes away (or resizes) mid-draw gives its render up once and ignores it', async () => {
      let finishLate: (c: HTMLCanvasElement) => void = () => undefined
      const cancel = vi.fn()
      const h = { ...hooks(() => new Promise((r) => (finishLate = r))), cancel }
      const stop = showPdfPage(h, 'x')
      stop()
      stop()
      expect(cancel).toHaveBeenCalledTimes(1)
      finishLate(canvas)
      await vi.advanceTimersByTimeAsync(0)
      expect(h.onDrawn).not.toHaveBeenCalled()
    })
    it('a finished draw is not given up (the page stays cached for the next layer)', async () => {
      const cancel = vi.fn()
      const h = { ...hooks(() => Promise.resolve(canvas)), cancel }
      const stop = showPdfPage(h, 'x')
      await vi.advanceTimersByTimeAsync(0)
      stop()
      expect(cancel).not.toHaveBeenCalled()
    })
  })
})

describe('showPdfZoomTile (issue #96)', () => {
  const rect = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('waits for ZOOM_SETTLE_MS before rendering; cancelling earlier starts no render', async () => {
    const render = vi.fn(() => ({
      promise: Promise.resolve({ canvas, rect }),
      cancel: vi.fn()
    }))
    const onDrawn = vi.fn()
    const stop = showPdfZoomTile({ render, onDrawn, log: vi.fn() }, 'deck page 1')
    await vi.advanceTimersByTimeAsync(ZOOM_SETTLE_MS - 10)
    expect(render).not.toHaveBeenCalled()
    stop()
    await vi.advanceTimersByTimeAsync(ZOOM_SETTLE_MS)
    expect(render).not.toHaveBeenCalled()
    expect(onDrawn).not.toHaveBeenCalled()
  })

  it('renders after settle, calls onDrawn with rect, and releases the temporary canvas', async () => {
    const release = vi.fn()
    const onDrawn = vi.fn()
    showPdfZoomTile(
      {
        render: () => ({ promise: Promise.resolve({ canvas, rect }), cancel: vi.fn() }),
        onDrawn,
        release,
        log: vi.fn()
      },
      'deck page 1'
    )
    await vi.advanceTimersByTimeAsync(ZOOM_SETTLE_MS)
    expect(onDrawn).toHaveBeenCalledWith(canvas, rect)
    expect(release).toHaveBeenCalledWith(canvas)
  })

  it('cancels an in-flight render when superseded and frees any late-resolved canvas', async () => {
    let finish: (v: { canvas: HTMLCanvasElement; rect: typeof rect }) => void = () => undefined
    const cancel = vi.fn()
    const onDrawn = vi.fn()
    const release = vi.fn()
    const stop = showPdfZoomTile(
      {
        render: () => ({
          promise: new Promise((r) => (finish = r)),
          cancel
        }),
        onDrawn,
        release,
        log: vi.fn()
      },
      'deck page 1'
    )
    await vi.advanceTimersByTimeAsync(ZOOM_SETTLE_MS)
    stop()
    expect(cancel).toHaveBeenCalledTimes(1)
    finish({ canvas, rect })
    await vi.advanceTimersByTimeAsync(0)
    expect(onDrawn).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledWith(canvas)
  })

  it('keeps the soft picture when redraw fails (logs, never calls onDrawn)', async () => {
    const onDrawn = vi.fn()
    const log = vi.fn()
    showPdfZoomTile(
      {
        render: () => ({ promise: Promise.reject(new Error('pdf fail')), cancel: vi.fn() }),
        onDrawn,
        log
      },
      'deck page 1'
    )
    await vi.advanceTimersByTimeAsync(ZOOM_SETTLE_MS)
    expect(onDrawn).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('a slow redraw is used when it arrives, however late', async () => {
    let finish: (t: { canvas: HTMLCanvasElement; rect: typeof rect }) => void = () => undefined
    const cancel = vi.fn()
    const onDrawn = vi.fn()
    const canvas = {} as HTMLCanvasElement
    showPdfZoomTile(
      { render: () => ({ promise: new Promise((r) => (finish = r)), cancel }), onDrawn },
      'deck page 1'
    )
    await vi.advanceTimersByTimeAsync(ZOOM_SETTLE_MS + 3000 * 3)
    finish({ canvas, rect })
    await vi.advanceTimersByTimeAsync(0)
    expect(cancel).not.toHaveBeenCalled()
    expect(onDrawn).toHaveBeenCalledWith(canvas, rect)
  })
})

describe('decodeLayerImage', () => {
  const img = (
    decode: () => Promise<void>,
    decoding: 'sync' | 'auto' = 'auto',
    complete = true
  ): Parameters<typeof decodeLayerImage>[0] => ({ decode, decoding, complete })

  it('a picture the window holds decoded does not wait for the decode queue', async () => {
    const onLoaded = vi.fn()
    const decode = vi.fn(() => new Promise<void>(() => undefined))
    decodeLayerImage(img(decode, 'sync'), onLoaded, vi.fn())
    await flush()
    expect(onLoaded).toHaveBeenCalledTimes(1)
    expect(decode).not.toHaveBeenCalled()
  })

  it('but is decoded when its element has not loaded it yet', () => {
    const onLoaded = vi.fn()
    const decode = vi.fn(() => new Promise<void>(() => undefined))
    decodeLayerImage(img(decode, 'sync', false), onLoaded, vi.fn())
    expect(decode).toHaveBeenCalledTimes(1)
  })

  it('calls onLoaded when decode resolves and never onFailed', async () => {
    const onLoaded = vi.fn()
    const onFailed = vi.fn()
    decodeLayerImage(
      img(() => Promise.resolve()),
      onLoaded,
      onFailed
    )
    await flush()
    expect(onLoaded).toHaveBeenCalledTimes(1)
    expect(onFailed).not.toHaveBeenCalled()
  })

  it('calls onFailed when decode rejects and never onLoaded', async () => {
    const onLoaded = vi.fn()
    const onFailed = vi.fn()
    const err = new Error('corrupt image')
    decodeLayerImage(
      img(() => Promise.reject(err)),
      onLoaded,
      onFailed
    )
    await flush()
    expect(onLoaded).not.toHaveBeenCalled()
    expect(onFailed).toHaveBeenCalledWith(err)
  })

  it('ignores both resolve and reject after cancel', async () => {
    let ok: () => void = () => undefined
    let bad: (e: unknown) => void = () => undefined
    const onLoaded = vi.fn()
    const onFailed = vi.fn()
    const c1 = decodeLayerImage(
      img(() => new Promise((r) => (ok = r))),
      onLoaded,
      onFailed
    )
    const c2 = decodeLayerImage(
      img(() => new Promise((_r, j) => (bad = j))),
      onLoaded,
      onFailed
    )
    c1()
    c2()
    ok()
    bad(new Error('late'))
    await flush()
    expect(onLoaded).not.toHaveBeenCalled()
    expect(onFailed).not.toHaveBeenCalled()
  })
})
