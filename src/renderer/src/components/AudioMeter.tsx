import { useEffect, useRef } from 'react'
import { meterFill, meterStep } from '../../../shared/audio-meter'
import type { MonitorSound } from '../use-monitor-sound'

/** Meter refresh: about 25 Hz, enough to look live without costing a render per frame. */
const TICK_MS = 40
/** Fill above this counts as sound flowing. */
const ACTIVE = 0.02

/**
 * The Program sound level: a thin bar that moves with the real signal after the deck, master and
 * mute gain, rests empty when silent and shows "Muted" (not colour alone) while the output is
 * muted. It writes to the DOM directly, so the app does not render 25 times a second.
 */
export function AudioMeter({
  sound,
  muted
}: {
  sound: MonitorSound
  muted: boolean
}): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const fillEl = useRef<HTMLSpanElement>(null)
  const { out } = sound
  useEffect(() => {
    let fill = 0
    // Written only when they change: a silent meter touches no style or attribute.
    let scale = ''
    let now = ''
    let t: ReturnType<typeof setInterval> | null = null
    const stop = (): void => {
      if (t) clearInterval(t)
      t = null
    }
    const tick = (): void => {
      fill = meterStep(fill, muted ? 0 : meterFill(out.signal()))
      const s = `scaleX(${fill.toFixed(3)})`
      if (fillEl.current && s !== scale) {
        fillEl.current.style.transform = s
        scale = s
      }
      const el = root.current
      if (!el) return
      const state = muted ? 'muted' : fill > ACTIVE ? 'live' : 'silent'
      if (el.dataset.state !== state) {
        el.dataset.state = state
        el.setAttribute('aria-valuetext', STATE_TEXT[state])
      }
      const v = String(Math.round(fill * 100))
      if (v !== now) {
        el.setAttribute('aria-valuenow', v)
        now = v
      }
      // Nothing can make a sound and the bar has fallen to rest: no ticking until it wakes.
      if (out.idle && fill === 0) stop()
    }
    const start = (): void => {
      t ??= setInterval(tick, TICK_MS)
    }
    start()
    const off = out.onIdle((idle) => {
      if (!idle) start()
    })
    return () => {
      stop()
      off()
    }
  }, [out, muted])
  return (
    <div
      ref={root}
      className="ameter inline-grid h-3 w-12 flex-none place-items-center"
      role="meter"
      aria-label="Program sound level"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={0}
      aria-valuetext={STATE_TEXT[muted ? 'muted' : 'silent']}
      data-state={muted ? 'muted' : 'silent'}
      data-sound={sound.auto ? 'auto' : sound.local ? 'monitor' : 'off'}
      data-local={String(sound.local)}
      data-testid="audio-meter"
      title={
        sound.auto
          ? 'No output window plays the sound, so this window does.'
          : sound.local
            ? 'Monitor is on: this window plays the sound too.'
            : 'Level of the Program sound.'
      }
    >
      <span className="ameter-track col-start-1 row-start-1 block h-1.5 w-10 overflow-hidden rounded-full bg-quaternary">
        <span
          ref={fillEl}
          className="ameter-fill block h-full w-full origin-left bg-utility-green-500"
          style={{ transform: 'scaleX(0)' }}
        />
      </span>
      {muted && (
        <span className="ameter-note col-start-1 row-start-1 rounded-xs bg-primary_alt px-1 text-xs leading-none font-semibold text-tertiary">
          Muted
        </span>
      )}
    </div>
  )
}

const STATE_TEXT = { muted: 'Muted', silent: 'No sound', live: 'Sound playing' } as const
