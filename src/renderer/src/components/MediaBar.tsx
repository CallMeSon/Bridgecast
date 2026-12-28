import { useEffect, useState } from 'react'
import type { Action } from '../../../shared/program'
import { formatTime, mediaEnded, mediaPosition, type MediaClock } from '../../../shared/media'
import {
  SEEK_IDLE,
  keySeek,
  seekDrag,
  seekRelease,
  seekSettle,
  seekShown,
  timeAtFraction,
  type SeekView
} from '../../../shared/media-seek'
import { useDensity } from '../use-density'
import { PauseCircle, Play, RefreshCcw01, Repeat01 } from './icons'
import { headerPress, headerPressStart } from './ui-v2/bridgecast/header-press'
import { ButtonWithTooltip } from './ui-v2/button-with-tooltip'
import { CompactSlider } from './ui-v2/compact-slider'
import { cx } from './ui-v2/cx'

/** Position readout refresh; the clock itself is exact, this only redraws. */
const TICK_MS = 250
/** Longest a released seek value is held while waiting for main's clock. */
const PENDING_MS = 2000

/** The media deck's player row above the transport bar: play/pause, restart, seek, loop. */
export function MediaBar({
  clock,
  onAction
}: {
  clock: MediaClock
  onAction(a: Action): void
}): React.JSX.Element {
  const compact = useDensity() === 'compact'
  const [now, setNow] = useState(() => Date.now())
  const [raw, setView] = useState<SeekView>(SEEK_IDLE)
  // The released value gives way once main's clock carries the new seek counter.
  const view = seekSettle(raw, clock.seek)
  // Time under the pointer while hovering the bar (null = not hovering), for the tooltip.
  const [hover, setHover] = useState<number | null>(null)
  const ended = mediaEnded(clock, now)
  // No ticking once the clip has ended: the readout no longer moves.
  useEffect(() => {
    if (!clock.playing || ended) return
    const t = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => window.clearInterval(t)
  }, [clock, ended])
  // Safety: a seek main never acknowledged must not pin the thumb forever.
  useEffect(() => {
    if (!view.pending) return
    const t = window.setTimeout(() => setView((v) => ({ ...v, pending: null })), PENDING_MS)
    return () => window.clearTimeout(t)
  }, [view.pending])
  const pos = seekShown(view, mediaPosition(clock, now))
  const showPause = clock.playing && !ended
  const send = (at: number): void => {
    onAction({ type: 'mediaSeek', at })
    setView(seekRelease(at, clock.seek))
  }
  const dur = Math.max(clock.duration, 0.1)
  const tipAt = view.drag ?? hover
  const tip = tipAt === null ? null : Math.min(tipAt, dur)
  const btnSize = compact ? 'xs' : 'sm'
  const playLabel = showPause ? 'Pause video' : ended ? 'Play video again' : 'Play video'

  return (
    <div
      className={cx(
        'mediabar flex flex-none items-center gap-2 border-t border-secondary bg-primary_alt whitespace-nowrap',
        compact ? 'px-3 py-2' : 'px-4 py-3'
      )}
      role="group"
      aria-label="Video player"
      data-testid="media"
    >
      <ButtonWithTooltip
        size={btnSize}
        color="secondary"
        iconLeading={showPause ? PauseCircle : Play}
        aria-label={playLabel}
        tooltip={playLabel}
        onPressStart={headerPressStart}
        onPress={headerPress(() =>
          onAction({ type: ended ? 'mediaRestart' : showPause ? 'mediaPause' : 'mediaPlay' })
        )}
      />
      <ButtonWithTooltip
        size={btnSize}
        color="tertiary"
        iconLeading={RefreshCcw01}
        aria-label="Restart video"
        tooltip="Restart video"
        onPressStart={headerPressStart}
        onPress={headerPress(() => onAction({ type: 'mediaRestart' }))}
      />
      <span
        className="flex-none text-xs font-semibold text-primary tabular-nums"
        data-testid="media-time"
      >
        {formatTime(pos)} <small className="font-normal text-tertiary">/ {formatTime(clock.duration)}</small>
      </span>
      <CompactSlider
        className="mseek min-w-0 flex-1"
        testId="media-seek"
        trackTestId="media-seek-bar"
        minValue={0}
        maxValue={dur}
        step={0.01}
        value={Math.min(pos, dur)}
        isDisabled={!(clock.duration > 0)}
        ariaLabel="Seek video"
        onChange={(v) => setView((s) => seekDrag(s, v))}
        onChangeEnd={(v) => send(v)}
        onThumbKeyDown={(e) => {
          // Arrows 1 s, PageUp/PageDown 10 s; Home/End stay with RAC.
          const to = keySeek(e.key, pos, clock.duration)
          if (to === null) return
          e.preventDefault()
          send(to)
        }}
        onTrackPointerMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect()
          if (b.width > 0) setHover(timeAtFraction((e.clientX - b.left) / b.width, clock.duration))
        }}
        onTrackPointerLeave={() => setHover(null)}
      >
        {tip !== null && (
          <span
            className="pointer-events-none absolute -top-7 -translate-x-1/2 rounded-md bg-bg-primary px-1.5 py-0.5 text-xs font-semibold text-secondary tabular-nums shadow-sm ring-1 ring-secondary_alt"
            aria-hidden="true"
            style={{ left: `${(tip / dur) * 100}%` }}
          >
            {formatTime(tip)}
          </span>
        )}
      </CompactSlider>
      <ButtonWithTooltip
        size={btnSize}
        color="tertiary"
        iconLeading={Repeat01}
        aria-label="Loop video"
        aria-pressed={clock.loop}
        tooltip={clock.loop ? 'Loop on' : 'Loop video'}
        onPressStart={headerPressStart}
        onPress={headerPress(() => onAction({ type: 'mediaLoop', on: !clock.loop }))}
        className={cx(
          // A ghost icon: pulled out so its glyph lines up with the zoom group above.
          '-mr-2.5',
          clock.loop &&
            'bg-utility-brand-50 text-utility-brand-700 hover:bg-utility-brand-100 hover:text-utility-brand-700 *:data-icon:text-utility-brand-600'
        )}
      />
    </div>
  )
}
