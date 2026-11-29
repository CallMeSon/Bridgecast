import { useEffect } from 'react'

/**
 * e2e hook (soak.mjs): counts committed renders of `name` once a test has set
 * `window.__pptRenders = {}`; does nothing otherwise.
 */
export function useRenderCount(name: string): void {
  useEffect(() => {
    const counts = (window as { __pptRenders?: Record<string, number> }).__pptRenders
    if (counts) counts[name] = (counts[name] ?? 0) + 1
  })
}
