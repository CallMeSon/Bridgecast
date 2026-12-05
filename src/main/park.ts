/**
 * Computes an off-screen parking spot (left of all displays with a 200 px gap)
 * so parked capture windows never intersect any display or receive the OS pointer.
 */
export function parkAt(
  displays: readonly { x: number; y: number }[],
  width: number
): { x: number; y: number } {
  if (displays.length === 0) return { x: -width - 200, y: 0 }
  const left = Math.min(...displays.map((d) => d.x))
  const top = Math.min(...displays.map((d) => d.y))
  return { x: left - width - 200, y: top }
}
