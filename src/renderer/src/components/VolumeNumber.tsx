import { useEffect, useRef, useState } from 'react'
import { parseVolume } from './volume-input'

interface Props {
  value: number
  max: number
  /** Resets any uncommitted typed text when the target changes (e.g. another deck). */
  resetKey?: string
  disabled?: boolean
  ariaLabel: string
  testId?: string
  className?: string
  onChange(next: number): void
}

/**
 * Editable percentage field shared by `VolumeSlider` and `MixerFader`. Looks like a plain
 * readout until focused; click selects its text, Enter or blur applies (clamped to `0..max`),
 * Escape or invalid text restores, and Enter or Escape blurs back out.
 */
export function VolumeNumber({
  value,
  max,
  resetKey,
  disabled,
  ariaLabel,
  testId,
  className,
  onChange
}: Props): React.JSX.Element {
  // The typed text while the field is being edited, else null (the field shows the level).
  const [text, setText] = useState<string | null>(null)
  const [seenValue, setSeenValue] = useState(value)
  const [seenKey, setSeenKey] = useState(resetKey)
  const editing = useRef(false)

  if (seenValue !== value || seenKey !== resetKey) {
    setSeenValue(value)
    setSeenKey(resetKey)
    setText(null)
  }
  useEffect(() => {
    editing.current = false
  }, [value, resetKey])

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
    <span className={className ? `level-num ${className}` : 'level-num'}>
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        aria-label={ariaLabel}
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
        onChange={(e) => {
          editing.current = true
          setText(e.target.value)
        }}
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
  )
}
