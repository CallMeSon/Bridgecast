import type { ProgramState } from '../../../shared/program'
import type { DeckMeta } from '../../../shared/types'
import type { OutputMedia, tally } from '../model'

/** The card on the monitor while nothing is on air: what is missing, or what Next does. */
export function standbyCard(
  deck: DeckMeta | null,
  index: number,
  emptyHint: string
): { title: string; sub?: string } {
  if (!deck || (deck.source !== 'web' && deck.slides.length === 0)) {
    return { title: 'No slides yet', sub: emptyHint }
  }
  if (deck.source === 'web') {
    return { title: 'Standby', sub: 'Press Space to put this page on air.' }
  }
  return { title: 'Standby', sub: `Press Space to put slide ${index + 1} on air.` }
}

/**
 * The URLs that count as the taken still picture on screen (none for a stream or black). A video
 * already played comes back as its poster.
 */
export function takenPictures(media: OutputMedia | null): string[] {
  if (!media || media.kind === 'stream') return []
  if (media.kind === 'pdf') return [media.poster]
  return media.kind === 'video' ? [media.url, media.poster] : [media.url]
}

/** A picture still not on screen after this long is said to be loading. */
export const PICTURE_LATE_MS = 500

/** One sentence: what the audience sees right now. */
export function audienceNote(
  state: ProgramState,
  t: ReturnType<typeof tally>,
  isWeb: boolean,
  /** The taken slide is not on screen yet: the one that still is (null = none), and if it is late. */
  pending?: { index: number | null; late: boolean }
): string {
  const n = (state.shown?.index ?? 0) + 1
  if (pending && t === 'live' && !isWeb) {
    const loading = `slide ${n} is loading`
    if (pending.index === null) return `S${loading.slice(1)}`
    return `Audience sees slide ${pending.index + 1}` + (pending.late ? `; ${loading}` : '')
  }
  switch (t) {
    case 'live':
      return isWeb ? 'Audience sees the web page' : `Audience sees slide ${n}`
    case 'frozen':
      return isWeb ? 'Audience sees the web page, held' : `Audience sees slide ${n}, held`
    case 'black':
      return 'Audience sees black'
    case 'kv':
      return 'Audience sees the key visual'
    default:
      return 'Audience sees the standby card'
  }
}
