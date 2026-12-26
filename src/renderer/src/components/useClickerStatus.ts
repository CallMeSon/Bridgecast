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
      .then((s) => live && setStatus(s))
      .catch((e: unknown) => live && setError(errorMessage(e)))
    const off = window.api.onClickerStatus((s) => setStatus(s))
    return () => {
      live = false
      off()
    }
  }, [])

  const save = (change: Promise<ClickerStatus>): Promise<boolean> => {
    setError(null)
    return change.then(
      (s) => {
        setStatus(s)
        return true
      },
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
