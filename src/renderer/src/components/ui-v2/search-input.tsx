import type { ReactElement, ReactNode } from 'react'
import { SearchLg } from '../icons'
import { Input } from './base/input/input'

export interface SearchInputProps {
  /** Label text displayed above the search field. */
  label?: string
  /** Helper text displayed below the search field. */
  hint?: ReactNode
  /** Placeholder text. */
  placeholder?: string
  /** Optional shortcut chip (e.g. "⌘/") rendered on the right. */
  shortcut?: string | boolean
  /** Input size. */
  size?: 'sm' | 'md' | 'lg'
  /** Initial value. */
  defaultValue?: string
  /** Whether the field is disabled. */
  isDisabled?: boolean
  /** Accessible name when no visible label is rendered. */
  'aria-label'?: string
}

/**
 * Search field composed from the Untitled `Input`: leading search icon and an
 * optional shortcut chip. The Untitled free set has no dedicated search field.
 */
export function SearchInput({
  label,
  hint,
  placeholder = 'Search',
  shortcut,
  size = 'md',
  defaultValue,
  isDisabled,
  'aria-label': ariaLabel
}: SearchInputProps): ReactElement {
  return (
    <Input
      aria-label={ariaLabel ?? (label ? undefined : placeholder)}
      type="search"
      label={label}
      hint={hint}
      placeholder={placeholder}
      shortcut={shortcut}
      size={size}
      defaultValue={defaultValue}
      isDisabled={isDisabled}
      icon={SearchLg}
    />
  )
}

SearchInput.displayName = 'SearchInput'
