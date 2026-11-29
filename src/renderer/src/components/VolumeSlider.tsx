import { faderStep } from '../mixer-model'

interface Props {
  id: string
  label: string
  /** Integer 0–`max`. */
  value: number
  onChange(next: number): void
  testId?: string
  /** Top of the range, 100 unless boost is allowed; above 100 the track marks 100%. */
  max?: number
  /** Narrow, with the label visually hidden. */
  compact?: boolean
  ariaLabel?: string
  disabled?: boolean
  /** Dims the level: it is set but not heard. The slider stays usable. */
  muted?: boolean
}

/**
/**
 * The one volume control: a labelled range from 0 with the number beside it, so the
 * level never rests on the thumb position alone. Arrow keys step by 1 (native), PageUp/PageDown
 * by 10 through `faderStep`; the panel that hosts it is `data-no-shortcuts`.
 */
export function VolumeSlider({
  id,
  label,
  value,
  max = 100,
  onChange,
  testId,
  compact = false,
  ariaLabel,
  disabled,
  muted = false
}: Props): React.JSX.Element {
  return (
    <div
      className={['field vol', compact && 'compact', muted && 'muted'].filter(Boolean).join(' ')}
    >
      <label htmlFor={id} className={compact ? 'visually-hidden' : undefined}>
        {label}
      </label>
      <div className="level">
        <input
          id={id}
          className={max > 100 ? 'level-range marked' : 'level-range'}
          type="range"
          min={0}
          max={max}
          step={1}
          disabled={disabled}
          value={value}
          aria-label={ariaLabel}
          aria-valuetext={`${value}%`}
          data-testid={testId}
          style={{ '--p': `${(value / max) * 100}%`, '--mark': 100 / max } as React.CSSProperties}
          onChange={(e) => onChange(Number(e.target.value))}
          onKeyDown={(e) => {
            // A native range pages by 10% of its max (40 at 400); the mixer fader pages by 10.
            if (e.key !== 'PageUp' && e.key !== 'PageDown') return
            e.preventDefault()
            onChange(faderStep(value, e.key, max))
          }}
        />
        {/* aria-live off: the range itself announces its value; the number is for the eye. */}
        <output className="level-num" htmlFor={id} aria-live="off">
          {value}
        </output>
      </div>
    </div>
  )
}
