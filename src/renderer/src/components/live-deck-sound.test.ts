import { describe, expect, it } from 'vitest'
import { initialState, type ProgramState } from '../../../shared/program'
import { liveDeckTarget } from './live-deck-sound'

const audio = { volume: 140, muted: false }
const withShown: ProgramState = {
  ...initialState,
  deckId: 'B',
  airEvent: 'E1',
  shown: { deckId: 'A', index: 0, file: '001.png', audio }
}

describe('liveDeckTarget', () => {
  it('targets the shown deck and the air event, not the selected deck', () => {
    expect(liveDeckTarget(withShown)).toEqual({ eventId: 'E1', deckId: 'A', audio })
  })

  it('is null with nothing on air or no air event', () => {
    expect(liveDeckTarget(initialState)).toBeNull()
    expect(liveDeckTarget({ ...withShown, airEvent: null })).toBeNull()
  })

  it('reads a shown slide without sound fields as full volume', () => {
    const s = { ...withShown, shown: { deckId: 'A', index: 0, file: '001.png' } }
    expect(liveDeckTarget(s)?.audio).toEqual({ volume: 100, muted: false })
  })
})
