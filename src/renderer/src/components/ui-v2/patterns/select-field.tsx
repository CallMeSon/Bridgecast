import type { ReactElement } from 'react'
import { Select } from '../base/select/select'

export interface SelectFieldOption {
  value: string
  label: string
  /** Shown but not choosable (a saved device that is not connected). */
  disabled?: boolean
}

export interface SelectFieldProps {
  id?: string
  value: string
  options: readonly SelectFieldOption[]
  onValueChange(value: string): void
  disabled?: boolean
  'aria-labelledby'?: string
  'aria-label'?: string
  'data-testid'?: string
}

/**
 * The free Untitled Select over a plain value/options list. The `data-slot` hooks are what
 * HeaderOutput's key guard and the e2e select helpers read. Keys in its open list never reach
 * the slides (`keyToAction` treats a listbox as typing).
 */
export function SelectField({
  value,
  options,
  onValueChange,
  disabled,
  ...rest
}: SelectFieldProps): ReactElement {
  return (
    <Select
      {...rest}
      {...{ 'data-slot': 'select-trigger', 'data-value': value }}
      size="sm"
      selectedKey={value}
      isDisabled={disabled}
      disabledKeys={options.filter((o) => o.disabled).map((o) => o.value)}
      onSelectionChange={(key) => {
        if (key !== null && String(key) !== value) onValueChange(String(key))
      }}
    >
      {options.map((o) => (
        <Select.Item
          key={o.value}
          id={o.value}
          label={o.label}
          {...{ 'data-slot': 'select-item', 'data-value': o.value }}
        />
      ))}
    </Select>
  )
}
