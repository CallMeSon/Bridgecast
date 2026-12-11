/** Sound level of one deck: integer volume 0–400 and a mute flag. */
export interface DeckAudio {
  volume: number
  muted: boolean
}

/** How a native deck's sound reaches the outputs (`pipe`/`monitor` go through Web Audio). */
export type AudioRouteMode = 'pipe' | 'fallback' | 'device' | 'monitor' | 'none'

/** True when boost above 100% cannot apply because the sound bypasses Web Audio. */
export function boostBlocked(mode: AudioRouteMode): boolean {
  return mode === 'fallback' || mode === 'device'
}

export const DECK_VOLUME_MAX = 400
export const MASTER_VOLUME_MAX = 100

export const DEFAULT_DECK_AUDIO: Readonly<DeckAudio> = Object.freeze({ volume: 100, muted: false })

/**
 * Any value → an integer 0–`max`. Numbers are rounded and clamped; anything
 * else (missing field in an older file, garbage) gives `fallback`.
 */
export function sanitizeVolume(raw: unknown, fallback = 100, max = 100): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback
  return Math.min(max, Math.max(0, Math.round(raw)))
}

/** Any parsed JSON → valid DeckAudio; a deck saved before levels existed gets the defaults. */
export function sanitizeDeckAudio(raw: unknown): DeckAudio {
  const a =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {}
  return {
    volume: sanitizeVolume(a.volume, DEFAULT_DECK_AUDIO.volume, DECK_VOLUME_MAX),
    muted: typeof a.muted === 'boolean' ? a.muted : DEFAULT_DECK_AUDIO.muted
  }
}

/**
 * Gain (0–4) to apply to a deck's sound: 0 when the deck or the master is
 * muted, else deck volume times master volume.
 */
export function effectiveGain(
  deck: DeckAudio,
  master: { masterVolume: number; muted: boolean }
): number {
  if (deck.muted || master.muted) return 0
  return (deck.volume / 100) * (master.masterVolume / 100)
}

/**
 * Off for now (#62, #83): PowerPoint plays a deck's video sound itself, on this PC's default
 * device, so a copy from Bridgecast on the same device doubles it. true brings the copy back.
 */
const PPT_LOCAL_COPY: boolean = false

/** Shown in place of the sound controls of a PowerPoint deck. */
export function pptSoundNote(platform: string): string {
  const os = platform.startsWith('Mac') ? 'macOS' : 'Windows'
  return `PowerPoint plays its own sound. Change its volume in ${os}.`
}

/** The Monitor button's explanation while a PowerPoint deck keeps it off. */
export const PPT_MONITOR_OFF =
  "Monitor is off for PowerPoint decks for now. Volume, Mute, Black and KV cannot silence PowerPoint's own playback on this PC."

/**
 * PowerPoint itself is audible for this deck, so Bridgecast adds no copy where it would double:
 * the operator window never, an output window when its device is the default one. Linux plays
 * native decks with LibreOffice into a private sink, so the copy there is the only sound.
 */
export function pptOwnsSound(playback: string | undefined, platform: string): boolean {
  return !PPT_LOCAL_COPY && playback === 'native' && !/^linux/i.test(platform)
}
