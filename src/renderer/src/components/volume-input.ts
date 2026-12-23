/** Pure logic of the volume controls: the typed percentage and the mouse wheel. */

/**
 * The level a typed text means: whole percent, clamped to 0..max. A trailing % and spaces are
 * fine; empty or anything else gives `fallback` (the old value).
 */
export function parseVolume(text: string, max: number, fallback: number): number {
  const t = text.trim().replace(/%$/, '').trim()
  if (!/^\d+(\.\d+)?$/.test(t)) return fallback
  return Math.min(max, Math.max(0, Math.round(Number(t))))
}

/** Wheel state: the part of a notch not yet used, so a touchpad's small deltas add up. */
export interface WheelAcc {
  /** In wheel-delta units, under one notch either way. */
  rest: number
}

interface WheelLike {
  wheelDeltaX: number
  wheelDeltaY: number
  shiftKey: boolean
}

/**
 * One mouse notch in `wheelDelta` units. Chromium counts them from the wheel's own ticks, so
 * unlike `deltaY` they do not grow with the Windows "lines per scroll" setting.
 */
const NOTCH = 120

/**
 * The level change of a wheel event, in whole points: 1 per notch, up is louder (Chromium sends
 * a Shift+wheel on the X axis). Smaller deltas wait in `acc` until they make a notch; a turn the
 * other way drops them.
 */
export function wheelDelta(acc: WheelAcc, e: WheelLike): number {
  const raw = e.shiftKey && e.wheelDeltaX !== 0 ? e.wheelDeltaX : e.wheelDeltaY
  if (Math.sign(raw) !== Math.sign(acc.rest)) acc.rest = 0
  const total = acc.rest + raw
  const whole = Math.trunc(total / NOTCH)
  acc.rest = total - whole * NOTCH
  return whole || 0
}
