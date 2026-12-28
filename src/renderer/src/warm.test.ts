import { describe, expect, it, vi } from 'vitest'
import type { DeckMeta } from '../../shared/types'
import { decodeWithin, picturesKept, quickWait, slideChanged, warmList } from './warm'

vi.mock('../../shared/ipc', async (ipc) => ({
  ...(await ipc<typeof import('../../shared/ipc')>()),
  QUICK_SLIDES: true
}))

const deck = (id: string, n: number): DeckMeta =>
  ({ id, slides: Array.from({ length: n }, (_, i) => ({ file: `${i}.png` })) }) as DeckMeta
const decks = [deck('a', 2), deck('b', 20), deck('c', 3)]
const names = (l: { deckId: string; file: string }[]): string[] =>
  l.map((s) => s.deckId + parseInt(s.file))

describe('warmList', () => {
  it('current, three ahead, one behind, then the neighbour decks', () =>
    expect(names(warmList(decks, 'b', 5, 1))).toEqual(['b5', 'b6', 'b7', 'b8', 'b4', 'c0', 'a0']))
  it('going back looks further back; the ends of a deck add nothing', () =>
    expect(names(warmList(decks, 'b', 1, -1))).toEqual(['b1', 'b0', 'b2', 'c0', 'a0']))
  it('a deck that is gone warms nothing', () => expect(warmList(decks, 'x', 0, 1)).toEqual([]))
})

describe('quickWait', () => {
  it('one Next reads at once; quick ones wait until they stop', () => {
    vi.useFakeTimers()
    slideChanged()
    expect(quickWait()).toBe(0)
    vi.advanceTimersByTime(120)
    slideChanged()
    expect(quickWait()).toBe(250)
    vi.advanceTimersByTime(120)
    slideChanged()
    expect(quickWait()).toBe(250)
    vi.advanceTimersByTime(1000)
    expect(quickWait()).toBe(0)
    slideChanged()
    expect(quickWait()).toBe(0)
    vi.useRealTimers()
  })
})

describe('decodeWithin', () => {
  const picture = (w: number, h: number) => () => ({
    naturalWidth: w,
    naturalHeight: h,
    decode: () => Promise.resolve()
  })
  const urls = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  // Console, HDMI and network output each hold their own: 4 windows stay within 512 MB.
  it('a window holds at most 128 MB of decoded pictures, the most urgent first', async () => {
    const held = await decodeWithin(urls, picture(3840, 2160), () => true)
    expect([...held!.keys()]).toEqual(['a', 'b', 'c'])
  })
  it('tells a browser that drops decoded pictures from one that is only busy', async () => {
    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
    const pictures = new Map(
      urls.map((u) => [u, { naturalWidth: 1, naturalHeight: 1, decode: () => wait(0) }])
    )
    const round = (): Promise<unknown> =>
      decodeWithin(
        urls,
        (u) => pictures.get(u)!,
        () => true
      )
    await round()
    await round()
    expect(picturesKept()).toBe(true)
    pictures.get('a')!.decode = () => wait(60)
    await round()
    expect(picturesKept()).toBe(true)
    pictures.forEach((p) => (p.decode = () => wait(60)))
    await round()
    expect(picturesKept()).toBe(false)
    pictures.forEach((p) => (p.decode = () => wait(0)))
    await round()
    expect(picturesKept()).toBe(true)
  })
  it('a normal deck fits whole', async () =>
    expect((await decodeWithin(urls, picture(1920, 1080), () => true))!.size).toBe(7))
  it('a superseded round keeps nothing', async () =>
    expect(await decodeWithin(urls, picture(1, 1), () => false)).toBeNull())
})
