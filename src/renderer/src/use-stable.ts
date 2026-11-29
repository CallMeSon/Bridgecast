import { useMemo } from 'react'

/**
 * `value` with the identity of the last equal value. Program state arrives over IPC as a new
 * object every time, so memoised children need this to see that nothing they use changed.
 * Plain data only (it goes through JSON).
 */
export function useStable<T>(value: T): T {
  const json = JSON.stringify(value)
  return useMemo(() => JSON.parse(json) as T, [json])
}
