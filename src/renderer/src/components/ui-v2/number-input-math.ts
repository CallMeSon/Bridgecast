/**
 * Pure numeric clamp and step helpers for NumberInput and Slider/Fader controls.
 */

export function clampNumber(value: number, min?: number, max?: number): number {
  if (Number.isNaN(value)) return min ?? 0
  let out = value
  if (min !== undefined && out < min) out = min
  if (max !== undefined && out > max) out = max
  return out
}

export function stepNumber(
  current: number,
  delta: number,
  step = 1,
  min?: number,
  max?: number
): number {
  const safeStep = step > 0 ? step : 1
  const precision = getDecimalPlaces(safeStep)
  const next = current + delta * safeStep
  const rounded = Number(next.toFixed(precision))
  return clampNumber(rounded, min, max)
}

export function getDecimalPlaces(step: number): number {
  if (!Number.isFinite(step) || Math.floor(step) === step) return 0
  const text = step.toString()
  const dot = text.indexOf('.')
  return dot === -1 ? 0 : text.length - dot - 1
}

export function normalizePercent(value: number, min: number, max: number): number {
  if (max <= min) return 0
  return clampNumber((value - min) / (max - min), 0, 1)
}
