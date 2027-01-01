import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { awaitPainted, BLACK_WAIT_MS, showPainted } from './black-picture'

/** A picture of one grey; the fake canvas below reads it. */
const picture = (grey: number): CanvasImageSource => ({ grey }) as unknown as CanvasImageSource
const BLACK = picture(0)
const SLIDE = picture(200)

let still: number
let clicks: number
let step: number

beforeEach(() => {
  vi.useFakeTimers()
  still = 200
  clicks = 0
  step = 0
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext(): object {
        let grey = 0
        return {
          drawImage: (p: { grey: number }) => (grey = p.grey),
          getImageData: () => ({ data: [grey, grey, grey, 255] })
        }
      }
    }
  )
  vi.stubGlobal(
    'Image',
    class {
      grey = still
      decode = async (): Promise<void> => {}
    }
  )
  vi.stubGlobal('window', {
    api: {
      getSession: async () => ({ state: { airEvent: 'e', shown: { index: 1, step } } }),
      listDecks: async () => [{ id: 'd', slides: [{}, { clicks }] }]
    }
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the first picture of a slide show (#202)', () => {
  const late = vi.fn()
  const start = (): ReturnType<typeof awaitPainted> => {
    late.mockClear()
    return awaitPainted('d', () => 'still.png', late)
  }

  it('goes on air at once when it shows something', () => {
    expect(start()(SLIDE)).toBe(true)
  })

  it('never goes on air black while the slide is not, and does with its first real picture', async () => {
    const look = start()
    expect(look(BLACK)).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(look(BLACK)).toBe(false)
    expect(late).not.toHaveBeenCalled()
    expect(look(SLIDE)).toBe(true)
    // From here on the show may fade to black.
    expect(look(BLACK)).toBe(true)
  })

  it('may be black on a slide that is black', async () => {
    still = 3
    start()(BLACK)
    await vi.advanceTimersByTimeAsync(BLACK_WAIT_MS)
    expect(late).toHaveBeenCalledTimes(1)
  })

  it('may be black while the content comes with the next click, not after the last one', async () => {
    clicks = 2
    step = 1
    start()(BLACK)
    await vi.advanceTimersByTimeAsync(BLACK_WAIT_MS)
    expect(late).toHaveBeenCalledTimes(1)
    step = 2
    start()(BLACK)
    await vi.advanceTimersByTimeAsync(BLACK_WAIT_MS)
    expect(late).not.toHaveBeenCalled()
  })

  it('is waited for frame by frame in a <video>', async () => {
    const v = {
      grey: 0,
      next: () => {},
      requestVideoFrameCallback(cb: () => void): void {
        this.next = cb
      }
    }
    const shown = vi.fn()
    void showPainted(v as unknown as HTMLVideoElement, 'd', () => 'still.png').then(shown)
    v.next()
    await vi.advanceTimersByTimeAsync(BLACK_WAIT_MS)
    expect(shown).not.toHaveBeenCalled()
    v.grey = 200
    v.next()
    await vi.advanceTimersByTimeAsync(0)
    expect(shown).toHaveBeenCalledTimes(1)
  })
})
