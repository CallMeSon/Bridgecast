/** "03 / 12": both numbers padded to at least two digits. */
export function positionParts(index: number, total: number): [string, string] {
  const w = Math.max(2, String(total).length)
  return [String(index + 1).padStart(w, '0'), String(total).padStart(w, '0')]
}

/**
 * Does a sound group of `group` px fit on the transport row beside the `controls` group?
 * True while the bar is not measured yet. Bar padding plus gap: 38 px, 20 px when tight.
 */
export function soundFits(bar: number, controls: number, group: number, tight: boolean): boolean {
  return bar === 0 || controls + group + (tight ? 20 : 38) <= bar
}
