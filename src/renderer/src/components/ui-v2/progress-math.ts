/**
 * Pure math helpers for ProgressBar (tested in Node without jsdom).
 */

export function clampProgressPercent(value: number, min = 0, max = 100): number {
  if (!Number.isFinite(value) || !Number.isFinite(min) || !Number.isFinite(max)) return 0
  if (max <= min) return value >= max ? 100 : 0
  const raw = ((value - min) * 100) / (max - min)
  if (raw <= 0) return 0
  if (raw >= 100) return 100
  return raw
}

export function formatProgressPercent(value: number, min = 0, max = 100): string {
  return `${Math.round(clampProgressPercent(value, min, max))}%`
}
