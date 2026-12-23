import { describe, expect, it } from 'vitest'
import type { DeckMeta } from '../../shared/types'
import { warmList } from './warm'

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
