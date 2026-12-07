// Pure WCAG 2.1 contrast and colour utilities. No DOM, no storage.

export const TEXT_CONTRAST_MIN = 4.5
export const UI_CONTRAST_MIN = 3

function channel(n: number): number {
  const c = n / 255
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

/** Relative WCAG 2.1 luminance of a `#rrggbb` colour in [0, 1]. */
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  )
}

/** WCAG 2.1 contrast ratio of two `#rrggbb` colours. */
export function contrast(fg: string, bg: string): number {
  const a = luminance(fg)
  const b = luminance(bg)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/** Accepts `#rgb` or `#rrggbb`; returns lower-case `#rrggbb` or null. */
export function parseHex(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v.trim())
  if (!m) return null
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
  return '#' + h.toLowerCase()
}

/** Linearly mixes two `#rrggbb` colours by `t` in [0, 1]. */
export function mixHex(a: string, b: string, t: number): string {
  const x = parseInt(a.slice(1), 16)
  const y = parseInt(b.slice(1), 16)
  const ch = (s: number): number => Math.round(((x >> s) & 255) * (1 - t) + ((y >> s) & 255) * t)
  return '#' + ((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1)
}

/** Moves `hex` toward `toward` in small steps until it reaches `min` contrast on `bg`. */
export function reachContrast(hex: string, toward: string, bg: string, min: number): string {
  let out = hex
  for (let t = 0; t <= 1.0001 && contrast(out, bg) < min; t += 0.05) out = mixHex(hex, toward, t)
  return out
}

export function meetsTextContrast(fg: string, bg: string): boolean {
  return contrast(fg, bg) >= TEXT_CONTRAST_MIN
}

export function meetsUiContrast(fg: string, bg: string): boolean {
  return contrast(fg, bg) >= UI_CONTRAST_MIN
}
