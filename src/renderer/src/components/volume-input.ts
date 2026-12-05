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

/** Wheel state: the part of a step not yet used, so a touchpad's small deltas add up. */
export interface WheelAcc {
  /** In volume points, between -1 and 1. */
  rest: number
}

interface WheelLike {
  deltaX: number
  deltaY: number
  deltaMode: number
  shiftKey: boolean
}

/** One mouse notch in pixels (Chromium reports 100 per notch). */
const NOTCH = 100

/**
 * The level change of a wheel event, in whole points: 5 per notch, 1 with Shift (Chromium sends
 * a Shift+wheel as deltaX), up is louder. A line counts 40 px and a page 800 px. Smaller
 * deltas wait in `acc` until they make a whole point; a turn the other way drops them.
 */
export function wheelDelta(acc: WheelAcc, e: WheelLike): number {
  const raw = e.shiftKey && e.deltaX !== 0 ? e.deltaX : e.deltaY
  const px = raw * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1)
  // Up (a negative delta) is louder.
  const points = (-px / NOTCH) * (e.shiftKey ? 1 : 5)
  if (Math.sign(points) !== Math.sign(acc.rest)) acc.rest = 0
  const total = acc.rest + points
  const whole = Math.trunc(total)
  acc.rest = total - whole
  return whole || 0
}
