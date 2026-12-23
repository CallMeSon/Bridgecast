import { describe, expect, it } from 'vitest'
import type { DeckMeta } from '../../shared/types'
import { decodeWithin, warmList } from './warm'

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
  it('a normal deck fits whole', async () =>
    expect((await decodeWithin(urls, picture(1920, 1080), () => true))!.size).toBe(7))
  it('a superseded round keeps nothing', async () =>
    expect(await decodeWithin(urls, picture(1, 1), () => false)).toBeNull())
})
