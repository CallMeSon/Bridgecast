interface Props {
  id: string
  label: string
  /** Integer 0–`max`. */
  value: number
  onChange(next: number): void
  testId?: string
  /** Above 100 the track carries a mark at 100%. */
  max?: number
  /** Narrow, with the label visually hidden. */
  compact?: boolean
  ariaLabel?: string
  disabled?: boolean
  /** Dims the level: it is set but not heard. The slider stays usable. */
  muted?: boolean
}

/**
 * The one volume control: a labelled range from 0 with the number beside it, so the
 * level never rests on the thumb position alone. Arrow keys step by 1, PageUp/PageDown
 * by a tenth of the range (native behaviour); the panel that hosts it is `data-no-shortcuts`.
 */
export function VolumeSlider({
  id,
  label,
  value,
  onChange,
  testId,
  max = 100,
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
        />
        {/* aria-live off: the range itself announces its value; the number is for the eye. */}
        <output className="level-num" htmlFor={id} aria-live="off">
          {value}
        </output>
      </div>
    </div>
  )
}
