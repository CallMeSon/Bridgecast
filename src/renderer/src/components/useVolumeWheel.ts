import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { wheelDelta, type WheelAcc } from './volume-input'

/**
 * The mouse wheel over `host` sets the level: up is louder, 1 per notch. A native
 * non-passive listener, so the panel behind does not scroll. Ctrl+wheel (Program zoom) and a
 * disabled control are left alone. `onChange` gets the new level (it may be called often).
 */
export function useVolumeWheel(
  host: RefObject<HTMLElement | null>,
  {
    value,
    max,
    disabled,
    onChange
  }: {
    value: number
    max: number
    disabled?: boolean
    onChange(next: number): void
  }
): void {
  const latest = useRef({ value, max, disabled, onChange })
  useLayoutEffect(() => {
    latest.current = { value, max, disabled, onChange }
  })
  useEffect(() => {
    const el = host.current
    if (!el) return
    const acc: WheelAcc = { rest: 0 }
    const onWheel = (e: WheelEvent): void => {
      const s = latest.current
      if (e.ctrlKey || s.disabled) return
      e.preventDefault()
      // Chromium's `wheelDelta*`, missing from the DOM types.
      const turn = wheelDelta(acc, e as WheelEvent & { wheelDeltaX: number; wheelDeltaY: number })
      const next = Math.min(s.max, Math.max(0, s.value + turn))
      if (next === s.value) return
      // Events can arrive faster than renders: the next one starts from this level.
      s.value = next
      s.onChange(next)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [host])
}
