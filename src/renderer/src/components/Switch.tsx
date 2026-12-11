import { Toggle } from './ui-v2/base/toggle/toggle'

interface Props {
  id: string
  /** Id of the element that names the switch (a visible label or title). */
  labelledBy: string
  checked: boolean
  onChange(next: boolean): void
  /** Looks and reads as disabled but stays focusable (aria-disabled), so its reason can be read. */
  disabled?: boolean
  describedBy?: string
  testId?: string
}

/**
 * The one on/off switch: the track with its knob plus the state spelled out, so the
 * state never rests on position or color alone.
 */
export function Switch({
  id,
  labelledBy,
  checked,
  onChange,
  disabled,
  describedBy,
  testId
}: Props): React.JSX.Element {
  return (
    <span className="switch-ctl">
      <Toggle
        id={id}
        isSelected={checked}
        // Disabled stays focusable, so its reason can be read: read-only, dimmed.
        isReadOnly={disabled}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        data-testid={testId}
        className={disabled ? 'opacity-50' : undefined}
        onChange={onChange}
      />
      <span className="switch-label" aria-hidden="true">
        {checked ? 'On' : 'Off'}
      </span>
    </span>
  )
}
