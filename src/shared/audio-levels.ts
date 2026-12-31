import type { EngineKind } from './playback'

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
 * The gain of a copy whose sound already carries the level up to 100% (a web page that plays by
 * itself): only the boost above it is added.
 */
export function boostOnly(gain: number): number {
  return gain === 0 ? 0 : Math.max(1, gain)
}

/**
 * Off (#62, #83): PowerPoint plays a deck's video sound itself, on this PC's default device, so a
 * copy from Bridgecast on the same device doubles it. true brings the copy back.
 */
const PPT_LOCAL_COPY: boolean = false

/** Shown in place of the sound controls of a PowerPoint deck where they are off (macOS). */
export function pptSoundNote(platform: string): string {
  const os = platform.startsWith('Mac') ? 'macOS' : 'Windows'
  return `PowerPoint plays its own sound. Change its volume in ${os}.`
}

/** The Monitor button's explanation while a PowerPoint deck keeps it off. */
export const PPT_MONITOR_OFF =
  'Monitor is off for PowerPoint decks: PowerPoint plays its own sound on this PC.'

/** Beside the level of a PowerPoint deck on Windows. */
export const PPT_LEVEL_HINT = "Also sets PowerPoint's volume in Windows."

/**
 * Windows: Bridgecast sets PowerPoint's own audio session level and mute. The process loopback
 * capture is taken after them, so the PC, HDMI, OMT and NDI always hear the same level.
 */
export function pptLevelControl(platform: string): boolean {
  return /^win/i.test(platform)
}

/** PowerPoint plays this deck and Bridgecast cannot set its level (macOS): its controls are off. */
export function pptSoundLocked(playback: string | undefined, platform: string): boolean {
  return pptOwnsSound(playback, platform) && !pptLevelControl(platform)
}

/** Highest level offered for a deck: 100 when PowerPoint plays it (its session volume tops at 100%). */
export function deckVolumeMax(playback: string | undefined, platform: string): number {
  return pptOwnsSound(playback, platform) ? 100 : DECK_VOLUME_MAX
}

/** PowerPoint's audio session while one of its decks is on air (Windows). */
export interface PptSessionSound {
  /** 0..1: deck level times master level, never above 100%. */
  volume: number
  muted: boolean
}

/**
 * Session level and mute of PowerPoint: deck times master capped at 1; muted when the deck or the
 * master is muted, or Black or the KV covers the slide. The level is kept while muted.
 */
export function pptSessionSound(
  deck: DeckAudio,
  master: { masterVolume: number; muted: boolean },
  covered: boolean
): PptSessionSound {
  return {
    volume: Math.min(1, Math.max(0, (deck.volume / 100) * (master.masterVolume / 100))),
    muted: covered || deck.muted || master.muted
  }
}

/**
 * PowerPoint itself is audible for this deck, so Bridgecast adds no copy where it would double:
 * the operator window never, an output window when its device is the default one. Linux plays
 * native decks with LibreOffice into a private sink, so the copy there is the only sound.
 */
export function pptOwnsSound(playback: string | undefined, platform: string): boolean {
  return !PPT_LOCAL_COPY && playback === 'native' && !/^linux/i.test(platform)
}

/**
 * PowerPoint sounds on this PC's default device by itself, so Monitor stays off and no copy is
 * added there. The Bridgecast player (`engine` 'player') does not: Bridgecast plays its sound.
 * The level stays the player's own, so `pptOwnsSound` still decides that.
 */
export function pptSoundsItself(
  playback: string | undefined,
  platform: string,
  engine: EngineKind
): boolean {
  return engine !== 'player' && pptOwnsSound(playback, platform)
}
