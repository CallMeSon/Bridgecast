import { useEffect, useRef } from 'react'
import {
  TARGET_LINE_DB,
  ZONE_SAFETY_DB,
  ZONE_TARGET_DB,
  clipLatchStep,
  dbFill,
  formatDb,
  peakHoldStep,
  toDb,
  zoneOf
} from '../../../shared/audio-meter'
import type { OutputAudio } from '../output-audio'

/** Meter refresh: about 25 Hz, no React render per tick. */
const TICK_MS = 40
/**
 * Peak-hold fall per tick, in bar fill (0-1). `peakHoldStep` falls per call, so this is tied to
 * TICK_MS: 0.02 every 40 ms is about 0.5 bar/s, roughly 30 dB/s on the -60..0 scale.
 */
const PEAK_FALL = 0.02
const RESET_QUIET_MS = 500
const CLIP_TIP = 'Sound too loud: the limiter is holding it. Lower this deck.'
const SCALE = [0, ZONE_SAFETY_DB, TARGET_LINE_DB, ZONE_TARGET_DB, -60]

/**
 * The Program meter on a dBFS scale: the bar is the RMS level coloured by zone, a thin line holds
 * the peak, the number states it. CLIP (large meter only) latches when the pre-limiter peak
 * reaches 0 dBFS and clears on click or when `resetKey` (the on-air deck) changes. The large
 * meter consumes the pre-limiter peak; the small one peeks so it never steals it. Writes go
 * straight to the DOM, so nothing renders 25 times a second.
 */
export function ZoneMeter({
  out,
  muted,
  active,
  resetKey,
  size,
  orient = 'h'
}: {
  out: OutputAudio
  muted: boolean
  active: boolean
  resetKey: string | null
  size: 'large' | 'small'
  /** 'v': upright beside a fader (fill grows from the bottom); 'h': a bar (default). */
  orient?: 'h' | 'v'
}): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const fillEl = useRef<HTMLSpanElement>(null)
  const peakEl = useRef<HTMLSpanElement>(null)
  const numEl = useRef<HTMLSpanElement>(null)
  const noteEl = useRef<HTMLSpanElement>(null)
  const clipEl = useRef<HTMLButtonElement>(null)
  const clip = useRef(false)
  // After a deck change the old deck's last loud samples must not light CLIP again.
  const quietUntil = useRef(0)
  const large = size === 'large'
  const vert = orient === 'v'

  const showClip = (): void => {
    const lit = String(clip.current)
    if (root.current) root.current.dataset.clip = lit
    if (clipEl.current) {
      clipEl.current.dataset.lit = lit
      clipEl.current.setAttribute('aria-pressed', lit)
    }
  }

  useEffect(() => {
    clip.current = false
    quietUntil.current = performance.now() + RESET_QUIET_MS
    showClip()
  }, [resetKey])

  useEffect(() => {
    const el = root.current
    if (!active) {
      if (fillEl.current) fillEl.current.style.transform = vert ? 'scaleY(0)' : 'scaleX(0)'
      if (peakEl.current) peakEl.current.style.opacity = '0'
      if (el) {
        el.dataset.zone = 'noise'
        el.dataset.peakDb = '-Infinity'
        el.setAttribute('aria-valuetext', muted ? 'Muted' : 'No sound')
      }
      if (numEl.current) numEl.current.textContent = formatDb(-Infinity)
      if (noteEl.current) noteEl.current.textContent = muted ? 'Muted' : 'No sound'
      return
    }
    // The first read after the tab shows again holds everything piled up while hidden: drop it.
    out.levels(!large)
    let peak = { value: 0, heldAt: 0 }
    let t: ReturnType<typeof setInterval> | null = null
    const stop = (): void => {
      if (t) clearInterval(t)
      t = null
    }
    const tick = (): void => {
      const now = performance.now()
      const lv = out.levels(!large)
      const rmsDb = muted ? -Infinity : toDb(lv.rms)
      const peakDb = muted ? -Infinity : toDb(lv.peak)
      peak = peakHoldStep(peak, dbFill(peakDb), now, PEAK_FALL)
      if (
        large &&
        !muted &&
        now >= quietUntil.current &&
        clipLatchStep(clip.current, lv.prePeak) &&
        !clip.current
      ) {
        clip.current = true
        showClip()
      }
      const zone = zoneOf(rmsDb)
      const heldDb = peak.value > 0 ? (peak.value - 1) * 60 : -Infinity
      if (fillEl.current)
        fillEl.current.style.transform = `${vert ? 'scaleY' : 'scaleX'}(${dbFill(rmsDb).toFixed(3)})`
      if (peakEl.current) {
        peakEl.current.style[vert ? 'bottom' : 'left'] = `${(peak.value * 100).toFixed(1)}%`
        peakEl.current.style.opacity = peak.value > 0 ? '1' : '0'
      }
      if (numEl.current) numEl.current.textContent = formatDb(heldDb)
      if (noteEl.current)
        noteEl.current.textContent = muted ? 'Muted' : zone === 'noise' ? 'No sound' : ''
      // Nothing can make a sound and the held peak has fallen: no ticking until it wakes.
      if (out.idle && peak.value === 0) stop()
      if (!el) return
      el.dataset.zone = zone
      el.dataset.peakDb = String(heldDb)
      const shown = Math.round(Math.max(-60, rmsDb))
      el.setAttribute('aria-valuenow', String(shown))
      const text = muted ? 'Muted' : zone === 'noise' ? 'No sound' : `${shown} dBFS`
      if (el.getAttribute('aria-valuetext') !== text) el.setAttribute('aria-valuetext', text)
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
  }, [out, muted, active, large, vert])

  return (
    <div
      ref={root}
      className="zmeter"
      data-size={size}
      data-orient={orient}
      data-zone="noise"
      data-clip="false"
      data-muted={String(muted)}
      data-testid="zone-meter"
      role="meter"
      aria-label="Program sound level"
      aria-valuemin={-60}
      aria-valuemax={0}
      aria-valuenow={-60}
      aria-valuetext={muted ? 'Muted' : 'No sound'}
    >
      <div className="zmeter-main">
        <span className="zmeter-bar">
          <span ref={fillEl} className="zmeter-fill" />
          <span
            className="zmeter-target"
            style={{ [vert ? 'bottom' : 'left']: `${dbFill(TARGET_LINE_DB) * 100}%` }}
          />
          <span ref={peakEl} className="zmeter-peak" style={{ opacity: 0 }} />
        </span>
        <span ref={numEl} className="zmeter-num">
          -∞
        </span>
        <span className="zmeter-unit">dBFS</span>
        <span ref={noteEl} className="zmeter-note">
          {muted ? 'Muted' : 'No sound'}
        </span>
        {large && (
          <button
            ref={clipEl}
            type="button"
            className="zmeter-clip"
            data-testid="mixer-clip"
            data-lit="false"
            aria-pressed="false"
            title={CLIP_TIP}
            onClick={() => {
              clip.current = false
              showClip()
            }}
          >
            CLIP
          </button>
        )}
      </div>
      <div className="zmeter-scale" aria-hidden="true">
        {SCALE.filter((db) => large || db !== -60).map((db) => (
          <span
            key={db}
            data-end={db === 0 ? 'hi' : db === -60 ? 'lo' : undefined}
            data-target={db === TARGET_LINE_DB ? 'true' : undefined}
            style={{ [vert ? 'bottom' : 'left']: `${dbFill(db) * 100}%` }}
          >
            {db}
          </span>
        ))}
      </div>
    </div>
  )
}
