export const BOOST_HINT = 'Above 100% boosts the sound and can distort loud parts.'

/** True above unity gain: the sound is amplified and may distort. */
export function boosted(volume: number): boolean {
  return volume > 100
}
