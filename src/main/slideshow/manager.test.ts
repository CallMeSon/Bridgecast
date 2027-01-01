import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { AppState } from '../state'
import type { Library } from '../library'
import type { DeckMeta } from '../../shared/types'
import { FakeEngine } from './fake-engine'
import { MIRROR_CAPTURE_FAILED, SlideShowManager } from './manager'
import { slideshowSourceId, SOURCE_NOT_FOUND } from './capture'

function deck(id: string, playback: DeckMeta['playback'], clicks: number[]): DeckMeta {
  return {
    id,
    name: id,
    source: playback === 'native' ? 'pptx' : 'pdf',
    width: 1920,
    height: 1080,
    playback,
    slides: clicks.map((c, i) => ({ file: `${id}-${i}.png`, notes: '', clicks: c }))
  }
}

let decks: DeckMeta[]
let canvas: { width: number; height: number }
let screen: { width: number; height: number }
let engine: FakeEngine
let app: AppState
let mgr: SlideShowManager
let dispatched: string[]

async function goLive(id: string): Promise<void> {
  app.dispatch({ type: 'selectDeck', deckId: id })
  await flush()
  app.dispatch({ type: 'goto', index: 0 })
  await flush()
  engine.calls.length = 0
}

const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0)
}

function setup(): void {
  const lib = {
    listEvents: () => [{ id: 'e', name: 'E', deckIds: decks.map((d) => d.id) }],
    getDecks: () => decks,
    eventOfDeck: () => 'e'
  } as unknown as Library
  engine = new FakeEngine(() => decks)
  app = new AppState(lib, false, undefined, undefined, undefined, (id) => mgr.ready(id))
  const orig = app.dispatch.bind(app)
  dispatched = []
  app.dispatch = (a) => {
    dispatched.push(a.type)
    return orig(a)
  }
  mgr = new SlideShowManager(
    engine,
    app,
    () => decks,
    () => canvas,
    (id) => `${id}.pptx`,
    undefined,
    true,
    () => screen
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  canvas = { width: 1920, height: 1080 }
  screen = { width: 1920, height: 1080 }
  decks = [
    deck('a', 'native', [2, 0, 1]),
    deck('b', 'native', [0, 0]),
    deck('img', 'images', [0]),
    deck('c', 'native', [0])
  ]
  setup()
})
afterEach(() => {
  mgr.dispose()
  vi.useRealTimers()
})

describe('SlideShowManager', () => {
  it('is not ready until the open resolves', async () => {
    engine.delayReady(500)
    mgr.sync()
    app.dispatch({ type: 'selectDeck', deckId: 'a' })
    await vi.advanceTimersByTimeAsync(100)
    expect(mgr.ready('a')).toBe(false)
    expect(mgr.windowId('a')).toBeNull()
    await vi.advanceTimersByTimeAsync(500)
    expect(mgr.ready('a')).toBe(true)
    expect(mgr.windowId('a')).toMatch(/^\d+$/)
  })

  it('logs a failing open once, until the message changes or the deck opened', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const open = engine.open.bind(engine)
    const fail = vi.spyOn(engine, 'open').mockRejectedValue(new Error('one'))
    decks = [deck('a', 'native', [0])]
    mgr.sync()
    app.dispatch({ type: 'selectDeck', deckId: 'a' })
    await vi.advanceTimersByTimeAsync(10000)
    expect(fail.mock.calls.length).toBeGreaterThan(2)
    expect(warn).toHaveBeenCalledTimes(1)
    fail.mockRejectedValue(new Error('two'))
    await vi.advanceTimersByTimeAsync(10000)
    expect(warn).toHaveBeenCalledTimes(2)
    fail.mockImplementation(open)
    await vi.advanceTimersByTimeAsync(3000)
    expect(mgr.ready('a')).toBe(true)
    warn.mockRestore()
  })

  it('offAir from a live native deck goes to STANDBY without a fallback or a ready change', async () => {
    await goLive('a')
    expect(mgr.ready('a')).toBe(true)
    dispatched.length = 0
    expect(() => app.dispatch({ type: 'offAir' })).not.toThrow()
    await flush()
    expect(app.state).toMatchObject({ shown: null, deckId: 'a' })
    expect(mgr.ready('a')).toBe(true)
    expect(dispatched).toContain('offAir')
    expect(dispatched).not.toContain('nativeFallback')
    expect(engine.calls).toEqual([])
  })

  it('pre-opens the next native deck and never has more than 2 sessions', async () => {
    app.dispatch({ type: 'selectDeck', deckId: 'a' })
    await flush()
    expect(mgr.ready('a')).toBe(true)
    expect(mgr.ready('b')).toBe(true)
    expect(mgr.ready('c')).toBe(false)
    app.dispatch({ type: 'selectDeck', deckId: 'b' })
    await flush()
    app.dispatch({ type: 'nextDeck' })
    await flush()
    await flush()
    expect(engine.maxOpen).toBeLessThanOrEqual(2)
    expect(engine.openCount).toBeLessThanOrEqual(2)
    expect(mgr.ready('a')).toBe(false)
  })

  it('tells listeners when a session becomes ready', async () => {
    const seen: boolean[] = []
    mgr.onStatus(() => seen.push(mgr.ready('a')))
    await goLive('a')
    expect(seen).toContain(true)
  })

  it('resumeNative returns a fallen deck to the slide show once its session is open', async () => {
    await goLive('a')
    ;(mgr as unknown as { fallBack(id: string): void }).fallBack('a')
    expect(app.state.shown?.playback).toBe('images')
    expect(mgr.fellBack('a')).toBe(true)
    expect(mgr.sessionOpen('a')).toBe(true)
    mgr.resumeNative('a')
    expect(mgr.fellBack('a')).toBe(false)
    expect(app.state.shown?.playback).toBe('native')
  })

  it('step forward calls next and dispatches the engine position', async () => {
    await goLive('a')
    dispatched.length = 0
    app.dispatch({ type: 'next' })
    await flush()
    expect(engine.calls).toContain('next:a')
    expect(dispatched).toContain('enginePosition')
    expect(app.state.shown?.step).toBe(1)
  })

  it('a jump calls goto', async () => {
    await goLive('a')
    app.dispatch({ type: 'goto', index: 2 })
    await flush()
    expect(engine.calls).toContain('goto:a:2')
    expect(app.state.shown?.index).toBe(2)
  })

  it('stepping back calls prev', async () => {
    await goLive('a')
    app.dispatch({ type: 'next' })
    await flush()
    app.dispatch({ type: 'prev' })
    await flush()
    expect(engine.calls).toContain('prev:a')
    expect(app.state.shown?.step).toBe(0)
  })

  it('a hung engine falls back after 3000 ms and ready is false', async () => {
    await goLive('a')
    expect(app.state.shown?.playback).toBe('native')
    engine.delayReady(10_000) // the restart takes a while
    engine.hang()
    await vi.advanceTimersByTimeAsync(2000)
    expect(app.state.shown?.playback).toBe('native')
    await vi.advanceTimersByTimeAsync(1100)
    expect(dispatched).toContain('nativeFallback')
    expect(app.state.shown?.playback).toBe('images')
    expect(mgr.ready('a')).toBe(false)
  })

  it('restarts the engine in the background and resumes once a session is ready', async () => {
    await goLive('a')
    engine.hang()
    await vi.advanceTimersByTimeAsync(4500)
    expect(engine.shutdowns).toBeGreaterThan(0)
    await vi.advanceTimersByTimeAsync(1500)
    expect(dispatched).toContain('resumeNative')
    expect(app.state.shown?.playback).toBe('native')
    expect(mgr.ready('a')).toBe(true)
  })

  it('a crashed engine falls back too', async () => {
    await goLive('a')
    engine.delayReady(10_000)
    engine.crash()
    await flush()
    expect(app.state.shown?.playback).toBe('images')
    expect(mgr.ready('a')).toBe(false)
  })

  it('stays on images (not ready) while fallen back and the engine is still down', async () => {
    await goLive('a')
    engine.delayReady(10_000)
    engine.hang()
    await vi.advanceTimersByTimeAsync(3100)
    expect(mgr.ready('a')).toBe(false)
    app.dispatch({ type: 'goto', index: 1 })
    expect(app.state.shown?.playback).toBe('images')
  })

  it('opens the show at the slides size; only a larger canvas on a larger screen reopens', async () => {
    await goLive('a')
    expect(engine.opens.map((o) => o.deckId)).toEqual(['a', 'b'])
    expect(engine.opens[0].canvas).toEqual({ width: 1920, height: 1080 })
    canvas = { width: 2550, height: 1080 }
    mgr.sync()
    await flush()
    expect(engine.opens).toHaveLength(2) // a 1920x1080 screen holds no larger window
    screen = { width: 3840, height: 2160 }
    mgr.sync()
    await flush()
    await flush()
    const reopened = engine.opens.slice(2)
    expect(reopened.map((o) => o.deckId)).toEqual(['b'])
    expect(reopened[0].canvas).toEqual({ width: 3840, height: 2160 })
    expect(engine.maxOpen).toBeLessThanOrEqual(2)
  })

  it('the engine position wins when it counts other clicks than SlideMeta', async () => {
    await goLive('a')
    engine.setEngineClicks('a', [0, 0, 0]) // meta says 2 on slide 0
    const takes: number[] = []
    const orig = app.dispatch
    app.dispatch = (a) => {
      const before = app.state.take
      const r = orig(a)
      if (a.type === 'enginePosition') takes.push(app.state.take - before)
      return r
    }
    app.dispatch({ type: 'next' }) // reducer: step 1 of slide 0
    expect(app.state.shown?.step).toBe(1)
    await flush()
    expect(engine.calls).toContain('next:a')
    expect(takes.length).toBeGreaterThan(0)
    expect(takes.every((d) => d === 0)).toBe(true)
    expect(app.state.shown?.index).toBe(1)
    expect(app.state.shown?.step).toBe(0)
    // Next is not stuck
    app.dispatch({ type: 'next' })
    await flush()
    expect(app.state.shown?.index).toBe(2)
  })

  it('an engine with more clicks than SlideMeta is never pulled back (deck imported without clicks)', async () => {
    await goLive('a')
    engine.setEngineClicks('a', [2, 3, 1]) // meta says 0 on slide 1
    for (let i = 0; i < 3; i++) {
      app.dispatch({ type: 'next' })
      await flush()
    }
    expect(app.state.shown?.index).toBe(1) // PowerPoint is at the start of slide 1 (3 clicks)
    engine.calls.length = 0
    for (let i = 0; i < 4; i++) {
      app.dispatch({ type: 'next' })
      await flush()
    }
    expect(engine.calls.filter((c) => c.startsWith('next:')).length).toBe(4)
    expect(engine.calls.some((c) => c.startsWith('prev:') || c.startsWith('goto:'))).toBe(false)
    expect(app.state.shown?.index).toBe(2) // through all of slide 1's animations to slide 2
  })

  it('a Next that only ends a running animation leaves the label on its slide (#190)', async () => {
    await goLive('b')
    engine.runAnimation('b')
    app.dispatch({ type: 'next' })
    await flush()
    expect(app.state.shown?.index).toBe(0)
    app.dispatch({ type: 'next' })
    await flush()
    expect(app.state.shown?.index).toBe(1)
    expect(engine.calls).toEqual(['next:b', 'next:b'])
  })

  it('a move whose engine position arrives after the reply is not undone or repeated', async () => {
    await goLive('a')
    // lo-bridge replies first and reports the position afterwards.
    const cbs = (engine as unknown as { posCbs: ((p: unknown) => void)[] }).posCbs
    const real = cbs.splice(0)
    cbs.push((p) => setTimeout(() => real.forEach((cb) => cb(p)), 50))
    app.dispatch({ type: 'next' })
    await flush()
    expect(app.state.shown?.step).toBe(1) // not pulled back to the stale position
    mgr.sync() // any other state change before the report arrives
    await flush()
    expect(engine.calls.filter((c) => c.startsWith('next:'))).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(50)
    expect(app.state.shown?.step).toBe(1)
  })

  it('a restarted session jumps to the shown slide, not through the slides before it', async () => {
    await goLive('a')
    app.dispatch({ type: 'goto', index: 2 })
    await flush()
    engine.crash()
    engine.calls.length = 0
    await vi.advanceTimersByTimeAsync(5000)
    expect(app.state.shown?.playback).toBe('native')
    expect(engine.calls.filter((c) => /^(next|prev|goto):/.test(c))).toEqual(['goto:a:2', 'next:a'])
  })

  describe('a press while the engine is still moving is not undone', () => {
    const at = (): string => `${app.state.shown?.index}:${app.state.shown?.step}`
    const done = (): Promise<unknown> => vi.advanceTimersByTimeAsync(1000)

    it('a jump while the slide is being built up after a failure', async () => {
      engine.slowMoves(100)
      app.dispatch({ type: 'selectDeck', deckId: 'a' })
      app.dispatch({ type: 'nativeFallback', deckId: 'a' })
      await flush()
      expect(at()).toBe('0:2')
      app.dispatch({ type: 'goto', index: 2 })
      await done()
      expect(at()).toBe('2:0')
    })

    it('Next while a jump is on its way', async () => {
      await goLive('a')
      engine.slowMoves(100)
      app.dispatch({ type: 'goto', index: 2 })
      await flush()
      app.dispatch({ type: 'next' })
      await done()
      expect(at()).toBe('2:1')
      expect(engine.calls).toEqual(['goto:a:2', 'next:a'])
    })
  })

  describe('a take before the slide show is ready', () => {
    const at = (): string =>
      `${app.state.shown?.playback} ${app.state.shown?.index}:${app.state.shown?.step}`
    const moves = (): string[] => engine.calls.filter((c) => /^(next|prev|goto):/.test(c))
    const take = (index: number): void => {
      engine.delayReady(500)
      app.dispatch({ type: 'take', deckId: 'a', file: `a-${index}.png` })
      expect(at()).toBe(`images ${index}:0`)
    }
    const handOver = (): Promise<unknown> => vi.advanceTimersByTimeAsync(600)

    it('starts the first slide, so that Next plays its first animation', async () => {
      take(0)
      await handOver()
      expect(at()).toBe('native 0:0')
      app.dispatch({ type: 'next' })
      await flush()
      expect(at()).toBe('native 0:1')
      expect(moves()).toEqual(['next:a'])
    })

    it('starts a later slide', async () => {
      take(2)
      await handOver()
      expect(at()).toBe('native 2:0')
      expect(moves()).toEqual(['goto:a:2'])
    })

    it('a Next during the hand-over is not lost', async () => {
      engine.slowMoves(200)
      take(2)
      await handOver()
      app.dispatch({ type: 'next' })
      await vi.advanceTimersByTimeAsync(1000)
      expect(at()).toBe('native 2:1')
      expect(moves()).toEqual(['goto:a:2', 'next:a'])
    })

    it('keeps the finished slide after a Next, a Back or a jump', async () => {
      take(0)
      app.dispatch({ type: 'next' })
      app.dispatch({ type: 'prev' })
      await handOver()
      expect(at()).toBe('native 0:2')
      mgr.dispose()
      setup()
      take(0)
      app.dispatch({ type: 'goto', index: 2 })
      await handOver()
      expect(at()).toBe('native 2:1')
    })

    it('keeps the finished slide when the slide show failed first', async () => {
      take(0)
      app.dispatch({ type: 'nativeFallback', deckId: 'a' })
      await handOver()
      expect(at()).toBe('native 0:2')
    })

    it('is captured once the show stands on the slide', async () => {
      engine.slowMoves(200)
      take(2)
      await handOver()
      let settled = false
      void mgr.settled().then(() => (settled = true))
      await flush()
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(200)
      expect(settled).toBe(true)
    })
  })

  it('gives the crop the aspect of the deck slides', async () => {
    const open = engine.open.bind(engine)
    const rect = { x: 0, y: 0.1, width: 1, height: 0.9 }
    engine.open = async (...args) => ({ ...(await open(...args)), crop: rect })
    decks[0] = { ...decks[0], width: 1440, height: 1080 }
    await goLive('a')
    expect(mgr.crop('a')).toEqual({ ...rect, aspect: 4 / 3 })
  })

  it('navigation during a hang is abandoned and the engine is driven again after the restart', async () => {
    await goLive('a')
    engine.hang()
    app.dispatch({ type: 'next' })
    await vi.advanceTimersByTimeAsync(3100)
    expect(dispatched).toContain('nativeFallback')
    await vi.advanceTimersByTimeAsync(2000)
    expect(app.state.shown?.playback).toBe('native')
    engine.calls.length = 0
    app.dispatch({ type: 'goto', index: 2 })
    await flush()
    expect(engine.calls).toContain('goto:a:2')
    expect(app.state.shown?.index).toBe(2)
  })

  it('a healthy engine is not declared hung again after a restart', async () => {
    await goLive('a')
    engine.hang()
    await vi.advanceTimersByTimeAsync(4500)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(dispatched.filter((t) => t === 'nativeFallback')).toHaveLength(1)
    expect(app.state.shown?.playback).toBe('native')
    expect(mgr.ready('a')).toBe(true)
  })

  it('restarts even if shutdown hangs', async () => {
    await goLive('a')
    engine.hangShutdown()
    engine.hang()
    await vi.advanceTimersByTimeAsync(3100)
    expect(app.state.shown?.playback).toBe('images')
    await vi.advanceTimersByTimeAsync(4000)
    expect(app.state.shown?.playback).toBe('native')
    expect(mgr.ready('a')).toBe(true)
  })

  it('an engine error for a deck closes its session and a retry stays within 2 sessions', async () => {
    await goLive('a')
    engine.emitError('a', 'boom')
    await flush()
    expect(engine.calls).toContain('close:a')
    expect(app.state.shown?.playback).toBe('images')
    expect(mgr.ready('a')).toBe(false)
    await vi.advanceTimersByTimeAsync(3100)
    expect(engine.maxOpen).toBeLessThanOrEqual(2)
    expect(engine.openCount).toBeLessThanOrEqual(2)
    expect(mgr.ready('a')).toBe(true)
    expect(app.state.shown?.playback).toBe('native')
  })

  it('rapid take changes A,B,C,A in one tick stay within 2 sessions', async () => {
    for (const id of ['a', 'b', 'c', 'a']) app.dispatch({ type: 'selectDeck', deckId: id })
    for (let i = 0; i < 5; i++) await flush()
    expect(engine.maxOpen).toBeLessThanOrEqual(2)
    expect(engine.openCount).toBeLessThanOrEqual(2)
    expect(mgr.ready('a')).toBe(true)
  })

  it('a restart racing a close recovers within the cap', async () => {
    await goLive('a')
    engine.hang()
    app.dispatch({ type: 'selectDeck', deckId: 'c' }) // closes a and b, which hang
    await vi.advanceTimersByTimeAsync(8000)
    expect(engine.openCount).toBeLessThanOrEqual(2)
    expect(engine.maxOpen).toBeLessThanOrEqual(2)
    expect(mgr.ready('c')).toBe(true)
  })

  it('dispose leaves no timers', async () => {
    await goLive('a')
    mgr.dispose()
    await flush()
    expect(vi.getTimerCount()).toBe(0)
  })
  describe('Back on a slide with an automatic animation (PowerPoint rewinds it first)', () => {
    let seen: string[]
    const label = (): string => `${app.state.shown?.index}:${app.state.shown?.step ?? 0}`
    const back = async (): Promise<void> => {
      app.dispatch({ type: 'prev' })
      await vi.advanceTimersByTimeAsync(5000)
    }
    const prevs = (): number => engine.calls.filter((c) => c.startsWith('prev:')).length

    /** The deck on air at `index`, step 0, with the slide show following. */
    async function liveAt(
      index: number,
      clicks: number[],
      auto: number[],
      hidden: number[] = []
    ): Promise<void> {
      mgr.dispose()
      decks = [deck('a', 'native', clicks)]
      for (const i of hidden) decks[0].slides[i].hidden = true
      setup()
      engine.setAutomatic('a', auto)
      await goLive('a')
      app.dispatch({ type: 'goto', index })
      await vi.advanceTimersByTimeAsync(5000)
      engine.calls.length = 0
      seen = []
      app.onChange(() => {
        if (seen.at(-1) !== label()) seen.push(label())
      })
    }

    it('one Back shows the previous slide fully built and stays there', async () => {
      await liveAt(2, [0, 1, 0], [2])
      await back()
      expect(label()).toBe('1:1')
      expect(seen).toEqual(['1:1'])
      expect(engine.calls.filter((c) => c.startsWith('goto:'))).toEqual([])
      await back()
      expect(label()).toBe('1:0')
      await back()
      expect(label()).toBe('0:0')
    })

    it('skips a hidden slide', async () => {
      await liveAt(2, [0, 0, 0], [2], [1])
      await back()
      expect(label()).toBe('0:0')
      expect(seen).toEqual(['0:0'])
    })

    it('a slide with clicks as well goes back one click, then leaves', async () => {
      await liveAt(1, [0, 1], [1])
      app.dispatch({ type: 'next' })
      await vi.advanceTimersByTimeAsync(5000)
      await back()
      expect(label()).toBe('1:0')
      expect(prevs()).toBe(1)
      await back()
      expect(label()).toBe('0:0')
    })

    it('a slide without one takes a single prev', async () => {
      await liveAt(2, [0, 0, 0], [])
      await back()
      expect(label()).toBe('1:0')
      expect(prevs()).toBe(1)
    })

    it('Back on the first slide does not touch the show', async () => {
      await liveAt(0, [0, 0], [0])
      await back()
      expect(label()).toBe('0:0')
      expect(engine.calls).toEqual([])
    })

    it('quick Backs move once each and the label never goes forward', async () => {
      await liveAt(3, [0, 0, 0, 0], [0, 1, 2, 3])
      for (let i = 0; i < 3; i++) {
        app.dispatch({ type: 'prev' })
        await flush()
      }
      await vi.advanceTimersByTimeAsync(5000)
      expect(label()).toBe('0:0')
      expect(seen).toEqual(['2:0', '1:0', '0:0'])
    })

    it('a rewound step -1 does not restart the slide on the next state change', async () => {
      await liveAt(1, [0, 0], [1])
      engine.report('a', 1, -1)
      mgr.sync()
      await vi.advanceTimersByTimeAsync(5000)
      expect(engine.calls).toEqual([])
      expect(label()).toBe('1:0')
    })

    it('goes back to the slide the show stayed on when Back cannot leave it', async () => {
      await liveAt(1, [0, 0], [])
      engine.setAutomatic('a', [1], true)
      await back()
      expect(label()).toBe('1:0')
      expect(prevs()).toBe(2)
    })

    it('still follows a slide change the show makes by itself', async () => {
      await liveAt(1, [0, 0, 0], [1])
      engine.report('a', 2, 0)
      expect(label()).toBe('2:0')
    })
  })

  describe('edit and suspend', () => {
    it('edit opens the working copy through the engine', async () => {
      await mgr.edit('/lib/edit.pptx')
      expect(engine.edits).toEqual(['/lib/edit.pptx'])
    })

    it('suspend closes an off-air session and keeps it closed until resume', async () => {
      app.dispatch({ type: 'selectDeck', deckId: 'a' })
      await flush()
      expect(mgr.ready('b')).toBe(true)
      await mgr.suspend('b')
      expect(mgr.ready('b')).toBe(false)
      expect(engine.calls).toContain('close:b')
      mgr.sync()
      await flush()
      expect(mgr.ready('b')).toBe(false)
      const opens = engine.opens.length
      mgr.resume('b')
      await flush()
      expect(engine.opens.length).toBe(opens + 1)
      expect(mgr.ready('b')).toBe(true)
    })

    it('suspend of the deck on air falls back to images and resume brings native back', async () => {
      await goLive('a')
      await mgr.suspend('a')
      expect(app.state.shown?.playback).toBe('images')
      expect(mgr.ready('a')).toBe(false)
      mgr.resume('a')
      await flush()
      await flush()
      expect(mgr.ready('a')).toBe(true)
      expect(app.state.shown?.playback).toBe('native')
    })

    it('suspend of a deck without a session returns at once', async () => {
      await mgr.suspend('c')
      mgr.resume('c')
    })
  })

  it('opens nothing and is never ready when the window cannot be captured (Wayland)', async () => {
    mgr.dispose()
    mgr = new SlideShowManager(
      engine,
      app,
      () => decks,
      () => canvas,
      (id) => `${id}.pptx`,
      undefined,
      false
    )
    app.dispatch({ type: 'selectDeck', deckId: 'a' })
    await flush()
    app.dispatch({ type: 'goto', index: 0 })
    await flush()
    expect(engine.opens).toEqual([])
    expect(mgr.ready('a')).toBe(false)
    expect(mgr.sessionOpen('a')).toBe(false)
    // The take stays on images (the engine gate refuses a native take).
    expect(app.state.shown?.playback).toBe('images')
  })

  describe('captureWindowId', () => {
    it('returns captureId when session.captureId is a string', async () => {
      const origOpen = engine.open.bind(engine)
      vi.spyOn(engine, 'open').mockImplementation(async (id, file, c) => {
        const s = await origOpen(id, file, c)
        return { ...s, captureId: '9999' }
      })
      await goLive('a')
      expect(mgr.windowId('a')).not.toBeNull()
      expect(mgr.captureWindowId('a')).toBe('9999')
    })

    it('returns null when session.captureId is null (never falls back to windowId)', async () => {
      const origOpen = engine.open.bind(engine)
      vi.spyOn(engine, 'open').mockImplementation(async (id, file, c) => {
        const s = await origOpen(id, file, c)
        return { ...s, captureId: null }
      })
      await goLive('a')
      expect(mgr.windowId('a')).not.toBeNull()
      expect(mgr.captureWindowId('a')).toBeNull()
      await expect(slideshowSourceId(mgr.captureWindowId('a'), async () => [])).rejects.toThrow(
        SOURCE_NOT_FOUND
      )
    })

    it('returns windowId when session.captureId is undefined (FakeEngine / non-Windows)', async () => {
      await goLive('a')
      expect(mgr.captureWindowId('a')).toBe(mgr.windowId('a'))
    })

    it('reports mirrorWarning when mirrorFailed fires and clears when deck closes', async () => {
      await goLive('a')
      expect(mgr.mirrorWarning()).toBeNull()
      engine.emitMirrorFailed('a')
      expect(mgr.mirrorWarning()).toBe(MIRROR_CAPTURE_FAILED)
      await mgr.suspend('a')
      expect(mgr.mirrorWarning()).toBeNull()
    })

    it('ignores mirrorFailed for a closed or unknown deck', async () => {
      await goLive('a')
      await mgr.suspend('a')
      engine.emitMirrorFailed('a')
      engine.emitMirrorFailed('unknown')
      expect(mgr.mirrorWarning()).toBeNull()
    })
  })
})
