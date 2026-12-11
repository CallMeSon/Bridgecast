import { useCallback, useReducer } from 'react'

// Outlives the notices (a dock panel can remount) and ends with the app.
const dismissed = new Set<string>()

/** Notices the operator closed in this app session, by their text or their deck. */
export function useDismissed(): [(key: string) => boolean, (...keys: string[]) => void] {
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const dismiss = useCallback((...keys: string[]) => {
    for (const k of keys) dismissed.add(k)
    redraw()
  }, [])
  return [(key) => dismissed.has(key), dismiss]
}
