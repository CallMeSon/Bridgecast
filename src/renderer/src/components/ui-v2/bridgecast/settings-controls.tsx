import type { ReactElement } from 'react'
import { Tab, TabList, Tabs } from '../application/tabs/tabs'
import { Toggle } from '../base/toggle/toggle'
import { cx } from '../cx'

export interface ChoiceProps<T extends string | number> {
  /** Accessible name of the group. */
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  /** A disabled group keeps its choice and ignores presses. */
  disabled?: boolean
  testId?: string
  onChange(v: T): void
  className?: string
}

/**
 * The Settings choice control of the canvas: the bordered tab strip ("button-border" tabs). One tab
 * stop, arrows move and choose, never empty.
 */
export function Choice<T extends string | number>({
  label,
  value,
  options,
  disabled,
  testId,
  onChange,
  className
}: ChoiceProps<T>): ReactElement {
  return (
    <Tabs
      selectedKey={String(value)}
      isDisabled={disabled}
      onSelectionChange={(k) => {
        const o = options.find((x) => String(x.value) === String(k))
        if (o) onChange(o.value)
      }}
      className={className}
    >
      <TabList type="button-border" size="sm" aria-label={label} data-testid={testId}>
        {options.map((o) => (
          <Tab key={String(o.value)} id={String(o.value)} className="flex-1 justify-center">
            {o.label}
          </Tab>
        ))}
      </TabList>
    </Tabs>
  )
}

export interface SwitchProps {
  /** Id of the element that names the switch. */
  labelledBy: string
  checked: boolean
  onChange(next: boolean): void
  disabled?: boolean
  describedBy?: string
  testId?: string
  className?: string
}

/** The one on/off switch of the dialogs: the Untitled toggle on a React Aria switch. */
export function SwitchControl({
  labelledBy,
  checked,
  onChange,
  disabled,
  describedBy,
  testId,
  className
}: SwitchProps): ReactElement {
  return (
    <Toggle
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      isSelected={checked}
      isDisabled={disabled}
      onChange={onChange}
      data-testid={testId}
      className={cx(className)}
    />
  )
}
