import { useRef } from 'react'
import { formatDeckDb } from '../../../shared/audio-meter'
import { faderStep } from '../mixer-model'
import { Fader } from './ui-v2/fader'
import { useVolumeWheel } from './useVolumeWheel'
import { VolumeNumber } from './VolumeNumber'

interface Props {
  id: string
  label: string
  /** Integer 0 to `max`. */
  value: number
  max: number
  /** Value that gets a visible mark on the rail (100 for decks). */
  detent?: number
  /** Show the gain in dB under the percentage (deck faders; the master is a plain 0-100). */
  db?: boolean
  disabled?: boolean
  /** The strip has no sound: the rail fill is gray, not brand. */
  dim?: boolean
  /** The level meter drawn beside the rail. */
  meter?: React.ReactNode
  /** Shown beside the level; it takes no room, so the strip does not move. */
  warning?: React.ReactNode
  onChange(next: number): void
  /** Double-click: back to the unity level. */
  onReset?(): void
  testId?: string
}

/**
 * A vertical fader on the ui-v2 `Fader` (a real input[type=range] inside the thumb). Arrows
 * step 1; PageUp/PageDown step 10 through `faderStep` (never a tenth of the range, 40 on 0-400);
 * the wheel over the strip sets the level (1 per notch). The level is a field
 * under the rail: click selects it, Enter or blur applies, Escape restores.
 */
export function MixerFader({
  id,
  label,
  value,
  max,
  detent,
  db = false,
  disabled,
  dim,
  meter,
  warning,
  onChange,
  onReset,
  testId
}: Props): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  useVolumeWheel(host, { value, max, disabled, onChange })
  return (
    <div
      className="mfader"
      ref={host}
      onKeyDownCapture={(e) => {
        // RAC pages by a tenth of the range; the fader pages by 10 through `faderStep`.
        if (e.key !== 'PageUp' && e.key !== 'PageDown') return
        if (
          (e.target as HTMLElement).tagName !== 'INPUT' ||
          (e.target as HTMLInputElement).type !== 'range'
        )
          return
        e.preventDefault()
        e.stopPropagation()
        onChange(faderStep(value, e.key, max))
      }}
    >
      <Fader
        aria-label={label}
        hideOutput
        minValue={0}
        maxValue={max}
        step={1}
        value={value}
        isDisabled={disabled}
        onChange={(v) => onChange(Math.round(Array.isArray(v) ? v[0] : v))}
        detent={detent}
        fillClassName={dim ? 'bg-fg-quaternary' : 'bg-brand-solid'}
        inputTestId={testId}
        inputAttrs={{ 'aria-valuetext': db ? `${value}%, ${formatDeckDb(value)}` : `${value}%` }}
        trackHeightClassName="h-(--rail-h)"
        trackProps={{
          // The e2e and the stepping rule find the pointer area by this slot name.
          'data-slot': 'slider-control',
          title: onReset ? 'Double-click to reset to 100%' : undefined,
          onDoubleClick: onReset
        }}
        beside={meter}
      />
      <span className="relative flex">
        <VolumeNumber
          value={value}
          max={max}
          resetKey={id}
          disabled={disabled}
          ariaLabel={`${label} (percent)`}
          testId={testId}
          className="mfader-num"
          onChange={onChange}
        />
        {warning}
      </span>
      {db && <span className="mfader-db">{formatDeckDb(value)}</span>}
    </div>
  )
}
