import { useSyncExternalStore } from 'react'

/** 120 to 200 ms, ease-out, no spring: the only curve the three moving things use. */
export const MOTION_MS = 0.15
export const EASE = [0.16, 1, 0.3, 1] as const

const QUERY = '(prefers-reduced-motion: reduce)'
const root = (): HTMLElement | null =>
  typeof document === 'undefined' ? null : document.documentElement

function subscribe(notify: () => void): () => void {
  const mq = window.matchMedia(QUERY)
  mq.addEventListener('change', notify)
  // The app's own Reduce motion is `data-reduce-motion` on <html> (theme.ts).
  const mo = new MutationObserver(notify)
  const el = root()
  if (el) mo.observe(el, { attributes: true, attributeFilter: ['data-reduce-motion'] })
  return () => {
    mq.removeEventListener('change', notify)
    mo.disconnect()
  }
}

export const motionReduced = (): boolean =>
  window.matchMedia(QUERY).matches || root()?.hasAttribute('data-reduce-motion') === true

/** True when the system or the app asks for reduced motion. */
export const useReducedMotion = (): boolean => useSyncExternalStore(subscribe, motionReduced)

/** Toast: rises 4 px, leaves faster than it came and takes no press while leaving. */
export const TOAST = {
  initial: { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, pointerEvents: 'none', transition: { duration: 0.12 } }
} as const

/** Banner enter and leave: opacity and a 4 px slide, never a height (the Program monitor must not resize). */
export const BANNER = {
  initial: { opacity: 0, y: -4 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -4 }
} as const
