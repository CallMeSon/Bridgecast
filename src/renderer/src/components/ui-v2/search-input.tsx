import { MagnifyingGlass, X } from '@phosphor-icons/react'
import type { ReactElement, ReactNode, Ref } from 'react'
import {
  Button as AriaButton,
  Group as AriaGroup,
  Input as AriaInput,
  SearchField as AriaSearchField,
  type SearchFieldProps as AriaSearchFieldProps
} from 'react-aria-components'
import { ICON_SIZE } from '../icons'
import { cx, sortCx } from './cx'
import { HintText } from './hint-text'
import { Label } from './label'

export type SearchInputSize = 'sm' | 'md'

const searchSizes = sortCx({
  sm: {
    input: 'py-2 pl-9 pr-8 text-sm',
    leadPos: 'left-3',
    leadSize: ICON_SIZE.dense,
    clearPos: 'right-2',
    shortcutPos: 'right-2'
  },
  md: {
    input: 'py-2.5 pl-10.5 pr-9 text-md',
    leadPos: 'left-3.5',
    leadSize: ICON_SIZE.button,
    clearPos: 'right-2.5',
    shortcutPos: 'right-2'
  }
})

export interface SearchInputProps extends AriaSearchFieldProps {
  /** Input size (`sm` 36 px or `md` 44 px). */
  size?: SearchInputSize
  /** Label text displayed above the search field. */
  label?: string
  /** Helper text displayed below the search field. */
  hint?: ReactNode
  /** Placeholder text. */
  placeholder?: string
  /** Optional shortcut chip (e.g. "⌘/"). Shown when the field is empty, or always if `showClearButton` is false. */
  shortcut?: string | boolean
  /** Whether to show the clear (X) button when the field has text. Default: true. */
  showClearButton?: boolean
  /** Class name for the inner input element. */
  inputClassName?: string
  /** Class name for the outer group wrapper. */
  wrapperClassName?: string
  /** Ref for the underlying input element. */
  ref?: Ref<HTMLInputElement>
  /** Forced gallery states (not overwritten by RAC). */
  'data-force-hover'?: boolean | ''
  'data-force-focus'?: boolean | ''
}

export function SearchInput({
  size = 'md',
  label,
  hint,
  placeholder = 'Search',
  shortcut,
  showClearButton = true,
  className,
  inputClassName,
  wrapperClassName,
  ref,
  'data-force-hover': forceHover,
  'data-force-focus': forceFocus,
  ...props
}: SearchInputProps): ReactElement {
  const sz = searchSizes[size]

  return (
    <AriaSearchField
      aria-label={!label ? placeholder : undefined}
      {...props}
      data-input-wrapper=""
      data-input-size={size}
      className={(state) =>
        cx(
          'group flex h-max w-full flex-col items-start justify-start gap-1.5',
          typeof className === 'function' ? className(state) : className
        )
      }
    >
      {({ isEmpty, isDisabled, isInvalid }) => {
        const showClear = showClearButton && !isEmpty && !isDisabled
        const showShortcut = Boolean(shortcut) && (!showClear || !showClearButton)

        return (
          <>
            {label && <Label isInvalid={isInvalid}>{label}</Label>}

            <AriaGroup
              isDisabled={isDisabled}
              isInvalid={isInvalid}
              data-force-hover={forceHover !== undefined && forceHover !== false ? '' : undefined}
              data-force-focus={forceFocus !== undefined && forceFocus !== false ? '' : undefined}
              className={({ isFocusWithin, isDisabled: grpDisabled, isInvalid: grpInvalid }) => {
                const focused =
                  (isFocusWithin || Boolean(forceFocus !== undefined && forceFocus !== false)) &&
                  !grpDisabled
                const ringClass = grpInvalid
                  ? focused
                    ? 'ring-2 ring-error'
                    : 'ring-1 ring-error_subtle'
                  : focused
                    ? 'ring-2 ring-brand'
                    : 'ring-1 ring-primary'

                return cx(
                  'relative flex w-full flex-row items-center rounded-[8px] bg-bg-primary shadow-xs ring-inset transition-shadow duration-100 ease-linear',
                  ringClass,
                  grpDisabled && 'cursor-not-allowed opacity-50',
                  wrapperClassName
                )
              }}
            >
              <MagnifyingGlass
                aria-hidden="true"
                size={sz.leadSize}
                className={cx(
                  'pointer-events-none absolute shrink-0 text-fg-quaternary',
                  sz.leadPos
                )}
              />

              <AriaInput
                ref={ref}
                placeholder={placeholder}
                className={cx(
                  'm-0 min-w-0 flex-1 border-0 bg-transparent font-body text-primary ring-0 outline-hidden placeholder:text-placeholder disabled:cursor-not-allowed [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden',
                  sz.input,
                  inputClassName
                )}
              />

              {showClear && (
                <AriaButton
                  aria-label="Clear search"
                  className={cx(
                    'absolute flex size-6 cursor-pointer items-center justify-center rounded-[4px] border-0 bg-transparent text-fg-quaternary outline-brand transition duration-100 ease-linear hover:bg-primary_hover hover:text-fg-quaternary_hover focus-visible:outline-2 focus-visible:outline-offset-1',
                    sz.clearPos
                  )}
                >
                  <X size={ICON_SIZE.dense} />
                </AriaButton>
              )}

              {showShortcut && (
                <span
                  aria-hidden="true"
                  className={cx(
                    'pointer-events-none absolute rounded-[4px] px-1 text-xs font-medium text-quaternary ring-1 ring-secondary ring-inset select-none',
                    sz.shortcutPos
                  )}
                >
                  {typeof shortcut === 'string' ? shortcut : '⌘/'}
                </span>
              )}
            </AriaGroup>

            {hint && (
              <HintText isInvalid={isInvalid} size={size === 'sm' ? 'sm' : 'md'}>
                {hint}
              </HintText>
            )}
          </>
        )
      }}
    </AriaSearchField>
  )
}

SearchInput.displayName = 'SearchInput'
