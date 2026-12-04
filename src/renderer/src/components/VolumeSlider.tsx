import { useRef, useState } from 'react'
import { faderStep } from '../mixer-model'
import { Slider } from './ui/slider'
import { parseVolume } from './volume-input'
import { useVolumeWheel } from './useVolumeWheel'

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
  // The typed text while the field is being edited, else null (the field shows the level).
  const [text, setText] = useState<string | null>(null)
  const editing = useRef(false)
  useVolumeWheel(row, {
    value,
    max,
    disabled,
    onChange: (next) => {
      editing.current = false
      setText(null)
      onChange(next)
    }
  })
  const finish = (apply: boolean, typed: string): void => {
    if (!editing.current) return
    editing.current = false
    setText(null)
    if (apply) {
      const next = parseVolume(typed, max, value)
      if (next !== value) onChange(next)
    }
  }
  return (
    <div
      className={['field vol', compact && 'compact', muted && 'muted'].filter(Boolean).join(' ')}
    >
      <label id={`${id}-label`} className={compact ? 'visually-hidden' : undefined}>
        {label}
      </label>
      <div className="level" ref={row}>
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
        <span className="level-num">
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            aria-label={`${ariaLabel ?? label} (percent)`}
            disabled={disabled}
            value={text ?? String(value)}
            data-testid={testId ? `${testId}-num` : undefined}
            onFocus={(e) => {
              editing.current = true
              const el = e.currentTarget
              el.select()
              // A mouse click places the caret after focus; select again once it has.
              el.ownerDocument.defaultView?.requestAnimationFrame(() => el.select())
            }}
            onChange={(e) => setText(e.target.value)}
            onBlur={(e) => finish(true, e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== 'Escape') return
              e.preventDefault()
              // The field keeps Enter and Escape; the group around it must not see them.
              e.stopPropagation()
              finish(e.key === 'Enter', e.currentTarget.value)
              e.currentTarget.blur()
            }}
          />
          <span aria-hidden="true">%</span>
        </span>
      </div>
    </div>
  )
}
