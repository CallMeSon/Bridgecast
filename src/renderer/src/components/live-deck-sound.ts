import { sanitizeDeckAudio, type DeckAudio } from '../../../shared/audio-levels'
import type { ProgramState } from '../../../shared/program'

export interface LiveDeckTarget {
  eventId: string
  deckId: string
  audio: DeckAudio
}

/** The deck the transport's sound control changes: the one on air, never the selected one. */
export function liveDeckTarget(s: ProgramState): LiveDeckTarget | null {
  if (!s.shown || !s.airEvent) return null
  return { eventId: s.airEvent, deckId: s.shown.deckId, audio: sanitizeDeckAudio(s.shown.audio) }
}
