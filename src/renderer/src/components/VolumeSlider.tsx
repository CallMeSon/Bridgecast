import { useRef } from 'react'
import { faderStep } from '../mixer-model'
import { CompactSlider } from './ui-v2/compact-slider'
import { useVolumeWheel } from './useVolumeWheel'
import { VolumeNumber } from './VolumeNumber'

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
 * by 10 through `faderStep`; the wheel over the row sets the level (5 per notch, 1 with Shift).
 * The number is a field: type a percentage, Enter or leaving applies it, Escape restores. Both
 * go through `onChange`, like the slider. The panel that hosts it is `data-no-shortcuts`.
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
  const row = useRef<HTMLDivElement>(null)
  useVolumeWheel(row, { value, max, disabled, onChange })
  return (
    <div
      className={['field vol', compact && 'compact', muted && 'muted'].filter(Boolean).join(' ')}
    >
      <label id={`${id}-label`} className={compact ? 'visually-hidden' : undefined}>
        {label}
      </label>
      <div className="level" ref={row}>
        <div
          className="level-range flex-1"
          // Capture: the volume pages by 10 through `faderStep`, not by the slider's own page.
          onKeyDownCapture={(e) => {
            if (disabled || (e.key !== 'PageUp' && e.key !== 'PageDown')) return
            e.preventDefault()
            e.stopPropagation()
            onChange(faderStep(value, e.key, max))
          }}
        >
          <CompactSlider
            maxValue={max}
            mark={max > 100 ? 100 : undefined}
            isDisabled={disabled}
            muted={muted}
            value={value}
            inputTestId={testId}
            onChange={onChange}
            ariaLabel={ariaLabel ?? label}
            ariaValueText={`${value}%`}
            blurOnPointerUp
          />
        </div>
        <VolumeNumber
          value={value}
          max={max}
          resetKey={id}
          disabled={disabled}
          ariaLabel={`${ariaLabel ?? label} (percent)`}
          testId={testId}
          onChange={onChange}
        />
      </div>
    </div>
  )
}
