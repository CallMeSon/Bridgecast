import type { ReactElement, ReactNode, Ref } from 'react'
import { InputBase, TextField } from '../base/input/input'
import { Label } from '../base/input/label'

export interface FieldInputProps {
  /** Visible label. Without it, give `ariaLabel`. */
  label?: ReactNode
  ariaLabel?: string
  value: string
  onChange(v: string): void
  /** Lands on the `<input>` itself (the TextField wrapper takes none). */
  testId?: string
  inputRef?: Ref<HTMLInputElement>
  isInvalid?: boolean
  isDisabled?: boolean
  isRequired?: boolean
  /** Id of the element that describes the field (an error line). */
  describedBy?: string
  size?: 'sm' | 'md'
  placeholder?: string
  type?: 'text' | 'number'
  inputMode?: 'numeric' | 'url' | 'text'
  maxLength?: number
  autoComplete?: string
  spellCheck?: boolean
  onBlur?(): void
}

/**
 * Text field of the dialogs: the Untitled input in a React Aria text field, with the test id on the
 * input so a fill or a focus check reaches the element that types.
 */
export function FieldInput({
  label,
  ariaLabel,
  value,
  onChange,
  testId,
  inputRef,
  isInvalid,
  isDisabled,
  isRequired,
  describedBy,
  size = 'md',
  placeholder,
  type = 'text',
  inputMode,
  maxLength,
  autoComplete,
  spellCheck,
  onBlur
}: FieldInputProps): ReactElement {
  return (
    <TextField
      value={value}
      onChange={onChange}
      isInvalid={isInvalid}
      isDisabled={isDisabled}
      size={size}
      aria-label={label ? undefined : ariaLabel}
      aria-describedby={describedBy}
    >
      {label && <Label isRequired={false}>{label}</Label>}
      <InputBase
        ref={inputRef}
        size={size}
        placeholder={placeholder}
        type={type}
        inputMode={inputMode}
        maxLength={maxLength}
        autoComplete={autoComplete}
        spellCheck={spellCheck}
        isRequired={isRequired}
        onBlur={onBlur}
        data-testid={testId}
      />
    </TextField>
  )
}
