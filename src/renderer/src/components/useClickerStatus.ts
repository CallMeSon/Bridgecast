import { useEffect, useState } from 'react'
import type { ClickerKeyId, ClickerStatus } from '../../../shared/clicker'
import { errorMessage } from '../model'

/** The clicker status main broadcasts, with the two changes the operator can make. */
export function useClickerStatus(): {
  status: ClickerStatus | null
  error: string | null
  /** Resolves true when the change went through. */
  setOn(on: boolean): Promise<boolean>
  setKeys(keys: ClickerKeyId[]): void
} {
  const [status, setStatus] = useState<ClickerStatus | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    window.api
      .clickerStatus()
      // The first read is older than any event that came while it was on its way.
      .then((s) => live && setStatus((cur) => cur ?? s))
      .catch((e: unknown) => live && setError(errorMessage(e)))
    const off = window.api.onClickerStatus((s) => setStatus(s))
    return () => {
      live = false
      off()
    }
  }, [])

  // The answer is not shown: main also sends every change as an event, and the Tauri app does not
  // order the two, so a late answer would put an older status back.
  const save = (change: Promise<ClickerStatus>): Promise<boolean> => {
    setError(null)
    return change.then(
      () => true,
      (e: unknown) => {
        setError(errorMessage(e))
        return false
      }
    )
  }

  return {
    status,
    error,
    setOn: (on) => save(window.api.setClicker(on)),
    setKeys: (keys) => save(window.api.setClickerKeys(keys))
  }
}
