import { faderStep } from '../mixer-model'
import { Slider } from './ui/slider'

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
 * level never rests on the thumb position alone. Arrow keys step by 1, PageUp/PageDown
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
      <label id={`${id}-label`} className={compact ? 'visually-hidden' : undefined}>
        {label}
      </label>
      <div className="level">
        <Slider
          className="level-range"
          max={max}
          mark={max > 100 ? 100 : undefined}
          disabled={disabled}
          value={value}
          testId={testId}
          onValueChange={onChange}
          thumb={{
            ...(ariaLabel ? { 'aria-label': ariaLabel } : { 'aria-labelledby': `${id}-label` }),
            'aria-valuetext': `${value}%`,
            onKeyDown: (e) => {
              // Base UI pages by its own step; the volume pages by 10 through `faderStep`.
              if (e.key !== 'PageUp' && e.key !== 'PageDown') return
              e.preventDefault()
              onChange(faderStep(value, e.key, max))
            }
          }}
        />
        {/* aria-live off: the range itself announces its value; the number is for the eye. */}
        <output className="level-num" aria-live="off">
          {value}
        </output>
      </div>
    </div>
  )
}
