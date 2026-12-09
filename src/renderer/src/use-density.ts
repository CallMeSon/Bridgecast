import { useSyncExternalStore } from 'react'
import type { Density } from './appearance'
import { getDensity, subscribeDensity } from './theme'

/** Live console density (`standard` at window width >= 1280 px, `compact` below). */
export function useDensity(): Density {
  return useSyncExternalStore(subscribeDensity, getDensity, () => 'standard')
}
