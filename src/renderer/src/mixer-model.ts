import {
  DECK_VOLUME_MAX,
  boostBlocked as routeBlocksBoost,
  sanitizeDeckAudio,
  type AudioRouteMode
} from '../../shared/audio-levels'
import type { DeckMeta } from '../../shared/types'

export interface StripModel {
  deckId: string
  name: string
  volume: number
  muted: boolean
  /** The deck on the output right now; at most one strip. */
  onAir: boolean
  /** The deck can make sound: PowerPoint, a web page, a media deck or a video slide. */
  hasSound: boolean
  /**
   * Boost above 100% does not apply to this deck now: a native deck whose sound bypasses Web
   * Audio, or a web page that plays itself with no copy to carry the boost.
   */
  boostBlocked: boolean
}

export function deckHasSound(d: DeckMeta): boolean {
  return (
    d.playback === 'native' ||
    d.source === 'web' ||
    d.source === 'media' ||
    d.slides.some((s) => s.video)
  )
}

export function buildStrips(
  decks: DeckMeta[],
  shownDeckId: string | null,
  audioRoute: AudioRouteMode,
  webBoostBlocked = false
): StripModel[] {
  return decks.map((d) => {
    const a = sanitizeDeckAudio(d.audio)
    return {
      deckId: d.id,
      name: d.name,
      volume: a.volume,
      muted: a.muted,
      onAir: shownDeckId !== null && d.id === shownDeckId,
      hasSound: deckHasSound(d),
      boostBlocked:
        (d.playback === 'native' && routeBlocksBoost(audioRoute)) ||
        (d.source === 'web' && webBoostBlocked)
    }
  })
}

/** Keyboard step of a fader: arrows 1, PageUp/PageDown 10 (a native range pages by a tenth of 400). */
export function faderStep(
  value: number,
  key: 'ArrowUp' | 'ArrowDown' | 'PageUp' | 'PageDown',
  max: number = DECK_VOLUME_MAX
): number {
  const d = key === 'ArrowUp' ? 1 : key === 'ArrowDown' ? -1 : key === 'PageUp' ? 10 : -10
  return Math.min(max, Math.max(0, value + d))
}

export function resetVolume(): 100 {
  return 100
}
