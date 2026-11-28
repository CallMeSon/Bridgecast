import { faderStep } from '../mixer-model'

interface Props {
  id: string
  label: string
  /** Integer 0 to `max`. */
  value: number
  /** Top of the range; 100 unless the caller allows boost (deck volume goes to 400). */
  max?: number
  onChange(next: number): void
  testId?: string
}

/**
 * The one volume control: a labelled range 0 to `max` with the number beside it, so the
 * level never rests on the thumb position alone. Arrow keys step by 1 (native), PageUp/PageDown
 * by 10 through `faderStep` (a native range would page by 10% of the max); the panel that hosts it is `data-no-shortcuts`.
 */
export function VolumeSlider({
  id,
  label,
  value,
  max = 100,
  onChange,
  testId
}: Props): React.JSX.Element {
  return (
    <div className="field vol">
      <label htmlFor={id}>{label}</label>
      <div className="level">
        <input
          id={id}
          className="level-range"
          type="range"
          min={0}
          max={max}
          step={1}
          value={value}
          aria-valuetext={`${value}%`}
          data-testid={testId}
          style={{ '--p': `${(value / max) * 100}%` } as React.CSSProperties}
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
