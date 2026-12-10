import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initialState, type ProgramState } from '../../shared/program'
import { nativeSource, raisedDeck, RAISE_DELAY_MS, ShowStage, type UnderOutput } from './placement'

const live: ProgramState = {
  ...initialState,
  shown: { deckId: 'a', index: 0, file: '001.png', playback: 'native' }
}
const hd = { width: 1920, height: 1080 }

describe('raisedDeck', () => {
  const ask = (s: ProgramState, o: Partial<Parameters<typeof raisedDeck>[1]> = {}): string | null =>
    raisedDeck(s, { display: hd, ready: () => true, settled: 'a', showSize: () => hd, ...o })

  it('is the native deck that is live and complete on the output', () => {
    expect(ask(live)).toBe('a')
  })
  it.each<[string, Partial<ProgramState>]>([
    ['Black', { black: true }],
    ['KV', { kv: true, kvUrl: 'kv://x' }],
    ['Freeze', { frozen: true }],
    ['Zoom', { zoom: { scale: 2, cx: 0.5, cy: 0.5 } }],
    ['Off air', { shown: null }],
    ['fallback images', { shown: { ...live.shown!, playback: 'images' } }],
    ['a vector deck', { shown: { ...live.shown!, playback: 'vector' } }],
    ['a web deck', { shown: { deckId: 'a', index: 0, file: '001.png', web: { deckId: 'a' } } }],
    ['another Canvas size', { canvas: { width: 1280, height: 720, origin: 'default' } }]
  ])('is nothing with %s', (_n, change) => {
    expect(ask({ ...live, ...change })).toBeNull()
  })
  it('is nothing without an output display, engine, or finished transition', () => {
    expect(ask(live, { display: null })).toBeNull()
    expect(ask(live, { ready: () => false })).toBeNull()
    expect(ask(live, { settled: null })).toBeNull()
    expect(ask(live, { settled: 'b' })).toBeNull()
  })
  it('is nothing when the show window is not the Canvas size (a 4:3 deck): the fit is drawn here', () => {
    expect(ask(live, { showSize: () => ({ width: 1440, height: 1080 }) })).toBeNull()
    expect(ask(live, { showSize: () => null })).toBeNull()
  })
  it('keeps the source while frozen or zoomed, not under Black', () => {
    expect(nativeSource({ ...live, frozen: true })).toBe('a')
    expect(nativeSource({ ...live, black: true })).toBeNull()
  })
})

describe('ShowStage', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  function setup(): {
    log: string[]
    stage: ShowStage
    set: (s: Partial<ProgramState>) => void
    up: () => Promise<void>
    ready: Set<string>
    fail: { on: boolean }
  } {
    const log: string[] = []
    let state = live
    const ready = new Set(['a', 'b'])
    const fail = { on: false }
    const stage = new ShowStage({
      state: () => state,
      manager: {
        ready: (id) => ready.has(id),
        windowId: (id) => `w-${id}`,
        showSize: () => hd,
        setPlacement: async (x: number, y: number, l: UnderOutput | null) => {
          log.push(`place ${x},${y} ${l ? `${l.windowId} under ${l.under}` : '-'}`)
          return !fail.on
        }
      },
      output: {
        handle: () => 'out',
        toTop: () => void log.push('output on top'),
        below: (w) => {
          log.push(`output below ${w}`)
          return true
        }
      }
    })
    return {
      log,
      stage,
      ready,
      fail,
      set: (s) => {
        state = { ...state, ...s }
        stage.update()
      },
      up: () => vi.advanceTimersByTimeAsync(RAISE_DELAY_MS).then(() => undefined)
    }
  }
  const screen2 = { x: 1920, y: 0, ...hd }

  it('places the live show under the output, then swaps once the picture is settled', async () => {
    const t = setup()
    await t.stage.setDisplay(screen2)
    await t.up()
    expect(t.log).toEqual(['output on top', 'place 1920,0 w-a under out'])
    t.stage.setSettled('a')
    expect(t.log).toHaveLength(2)
    await t.up()
    expect(t.log.at(-1)).toBe('output below w-a')
  })

  it('puts the output on top at once for Black, and waits for a new settled report after it', async () => {
    const t = setup()
    await t.stage.setDisplay(screen2)
    t.stage.setSettled('a')
    await t.up()
    t.set({ black: true })
    expect(t.log.slice(-4)).toEqual([
      'output below w-a',
      'output on top',
      'output on top',
      'place 1920,0 w-a under out'
    ])
    const n = t.log.length
    t.set({ black: false })
    await t.up()
    expect(t.log).toHaveLength(n)
    t.stage.setSettled('a')
    await t.up()
    expect(t.log.at(-1)).toBe('output below w-a')
  })

  it('comes back after Freeze by itself (the output keeps its layer)', async () => {
    const t = setup()
    await t.stage.setDisplay(screen2)
    t.stage.setSettled('a')
    await t.up()
    t.set({ frozen: true })
    expect(t.log.slice(-2)).toEqual(['output on top', 'place 1920,0 w-a under out'])
    t.set({ frozen: false })
    await t.up()
    expect(t.log.at(-1)).toBe('output below w-a')
  })

  it('goes down first on a take of another native deck, then raises that one', async () => {
    const t = setup()
    await t.stage.setDisplay(screen2)
    t.stage.setSettled('a')
    await t.up()
    t.set({ shown: { ...live.shown!, deckId: 'b' } })
    expect(t.log.slice(-2)).toEqual(['output on top', 'place 1920,0 w-b under out'])
    t.stage.setSettled('b')
    await t.up()
    expect(t.log.at(-1)).toBe('output below w-b')
  })

  it('goes down when the engine stops, and before the display is left', async () => {
    const t = setup()
    await t.stage.setDisplay(screen2)
    t.stage.setSettled('a')
    await t.up()
    t.ready.delete('a')
    t.stage.update()
    expect(t.log.slice(-2)).toEqual(['output on top', 'place 1920,0 -'])
    t.ready.add('a')
    t.stage.update()
    await t.up()
    await t.stage.setDisplay(null)
    expect(t.log.slice(-3)).toEqual(['output below w-a', 'output on top', 'place 0,0 -'])
  })

  it('never swaps a raise that was cancelled in time or a show that could not be placed', async () => {
    const t = setup()
    await t.stage.setDisplay(screen2)
    t.stage.setSettled('a')
    t.set({ black: true })
    await t.up()
    expect(t.log).toEqual(['output on top', 'place 1920,0 w-a under out'])
    const u = setup()
    u.fail.on = true
    await u.stage.setDisplay(screen2)
    u.stage.setSettled('a')
    await u.up()
    expect(u.log.some((l) => l.startsWith('output below'))).toBe(false)
  })
})
