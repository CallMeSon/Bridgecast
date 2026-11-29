/** Quietest level the meter shows (dBFS); below it the bar rests empty. */
export const METER_FLOOR_DB = -60

/** Root-mean-square of a block of samples (0 for an empty block). */
export function rms(samples: ArrayLike<number>): number {
  let sum = 0
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
  return samples.length ? Math.sqrt(sum / samples.length) : 0
}

/** Linear level (0–1) → bar fill (0–1) on a dB scale from METER_FLOOR_DB to 0. */
export function meterFill(level: number): number {
  if (!(level > 0)) return 0
  const db = 20 * Math.log10(level)
  return Math.min(1, Math.max(0, 1 - db / METER_FLOOR_DB))
}

export const ZONE_CLIP_DB = 0
export const ZONE_SAFETY_DB = -12
export const ZONE_TARGET_DB = -28
export const ZONE_LOW_DB = METER_FLOOR_DB
/** Marked line inside the target zone. */
export const TARGET_LINE_DB = -20
export const PEAK_HOLD_MS = 1500

export type Zone = 'clip' | 'safety' | 'target' | 'low' | 'noise'

/** Linear level → dBFS; -Infinity for 0, negative or non-finite input. */
export function toDb(linear: number): number {
  return linear > 0 && Number.isFinite(linear) ? 20 * Math.log10(linear) : -Infinity
}

export function fromDb(db: number): number {
  return Math.pow(10, db / 20)
}

/** Zone of a dBFS level. A level exactly on a lower edge belongs to the zone below it; 0 is safety. */
export function zoneOf(db: number): Zone {
  if (db > ZONE_CLIP_DB) return 'clip'
  if (db > ZONE_SAFETY_DB) return 'safety'
  if (db > ZONE_TARGET_DB) return 'target'
  if (db > ZONE_LOW_DB) return 'low'
  return 'noise'
}

/** dBFS → bar position (0–1) on the -60..0 scale; same mapping as meterFill. */
export function dbFill(db: number): number {
  return Math.min(1, Math.max(0, 1 - db / METER_FLOOR_DB))
}

/** Peak marker: a level at or above it renews the hold; after PEAK_HOLD_MS it falls `fall` per call. */
export function peakHoldStep(
  state: { value: number; heldAt: number },
  level: number,
  now: number,
  fall = 0.02
): { value: number; heldAt: number } {
  if (level >= state.value) return { value: level, heldAt: now }
  if (now - state.heldAt < PEAK_HOLD_MS) return state
  return { value: Math.max(level, state.value - fall), heldAt: state.heldAt }
}

/** CLIP stays on once the pre-limiter peak reaches 0 dBFS. */
export function clipLatchStep(latched: boolean, prePeakLinear: number): boolean {
  return latched || toDb(prePeakLinear) >= 0
}

export function formatDb(db: number): string {
  return db < METER_FLOOR_DB ? '-∞' : db.toFixed(1)
}

export const gainToDb = toDb

/** Deck volume (0–400 %) as dB of gain: '+8 dB', '0 dB', '-∞ dB'. */
export function formatDeckDb(volumePercent: number): string {
  const db = gainToDb(volumePercent / 100)
  if (db === -Infinity) return '-∞ dB'
  const r = Math.round(db)
  return `${r > 0 ? '+' : ''}${r} dB`
}

/** The bar jumps up at once and falls back at `fall` per call, so a short sound stays visible. */
export function meterStep(prev: number, next: number, fall = 0.06): number {
  return next >= prev ? next : Math.max(next, prev - fall)
}
