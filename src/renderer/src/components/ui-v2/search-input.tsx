import type { ReactElement, ReactNode } from 'react'
import { SearchLg } from '../icons'
import { Input } from './base/input/input'

export interface SearchInputProps {
  label?: string
  hint?: ReactNode
  placeholder?: string
  /** Optional shortcut chip (e.g. "⌘/") rendered on the right. */
  shortcut?: string | boolean
  size?: 'sm' | 'md' | 'lg'
  defaultValue?: string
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
