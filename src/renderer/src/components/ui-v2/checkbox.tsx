import type { ReactElement, ReactNode, Ref } from 'react'
import {
  Checkbox as AriaCheckbox,
  type CheckboxProps as AriaCheckboxProps
} from 'react-aria-components'
import { cx, sortCx } from './cx'

export type CheckboxSize = 'sm' | 'md'

export interface CheckboxBaseProps {
  /** Box size (`sm` 16 px or `md` 20 px). */
  size?: CheckboxSize
  /** Additional classes merged onto the box element. */
  className?: string
  /** Draws the keyboard focus ring around the box. */
  isFocusVisible?: boolean
  /** Draws the hover background when unchecked. */
  isHovered?: boolean
  /** Checked state. */
  isSelected?: boolean
  /** Disabled state. */
  isDisabled?: boolean
  /** Indeterminate (mixed) state. */
  isIndeterminate?: boolean
}

export function CheckboxBase({
  className,
  isSelected,
  isDisabled,
  isIndeterminate,
  isHovered = false,
  size = 'sm',
  isFocusVisible = false
}: CheckboxBaseProps): ReactElement {
  const checked = Boolean(isSelected || isIndeterminate)

  const bgClass = checked
    ? 'bg-brand-solid ring-brand-solid'
    : isDisabled
      ? 'bg-tertiary ring-control'
      : isHovered
        ? 'bg-primary_hover ring-control'
        : 'bg-bg-primary ring-control'

  return (
    <div
      className={cx(
        'relative flex shrink-0 appearance-none items-center justify-center ring-1 ring-inset transition duration-100 ease-linear',
        size === 'md' ? 'size-5 rounded-[6px]' : 'size-4 rounded-[4px]',
        bgClass,
        isDisabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        isFocusVisible && 'outline-2 outline-offset-2 outline-focus-ring',
        className
      )}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 14 14"
        fill="none"
        className={cx(
          'pointer-events-none absolute text-fg-white transition-inherit-all',
          size === 'md' ? 'size-3.5' : 'size-3',
          isIndeterminate ? 'opacity-100' : 'opacity-0'
        )}
      >
        <path
          d="M2.91675 7H11.0834"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>

      <svg
        aria-hidden="true"
        viewBox="0 0 14 14"
        fill="none"
        className={cx(
          'pointer-events-none absolute text-fg-white transition-inherit-all',
          size === 'md' ? 'size-3.5' : 'size-3',
          isSelected && !isIndeterminate ? 'opacity-100' : 'opacity-0'
        )}
      >
        <path
          d="M11.6666 3.5L5.24992 9.91667L2.33325 7"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  )
}

CheckboxBase.displayName = 'CheckboxBase'

const checkboxSizes = sortCx({
  sm: {
    root: 'gap-2',
    textWrapper: '',
    label: 'text-sm font-medium',
    hint: 'text-sm'
  },
  md: {
    root: 'gap-3',
    textWrapper: 'gap-0.5',
    label: 'text-md font-medium',
    hint: 'text-md'
  }
})

export interface CheckboxProps extends AriaCheckboxProps {
  /** Ref to the underlying label element. */
  ref?: Ref<HTMLLabelElement>
  /** Controls box size and typography. */
  size?: CheckboxSize
  /** Primary label rendered beside the box. */
  label?: ReactNode
  /** Supporting description rendered under the label. */
  hint?: ReactNode
  /** Forced gallery states (not overwritten by RAC). */
  'data-force-hover'?: boolean | ''
  'data-force-focus'?: boolean | ''
}

export function Checkbox({
  label,
  hint,
  size = 'sm',
  className,
  'data-force-hover': forceHover,
  'data-force-focus': forceFocus,
  ...ariaCheckboxProps
}: CheckboxProps): ReactElement {
  const sz = checkboxSizes[size]
  const forcedHover = forceHover !== undefined && forceHover !== false
  const forcedFocus = forceFocus !== undefined && forceFocus !== false

  return (
    <AriaCheckbox
      {...ariaCheckboxProps}
      className={(state) =>
        cx(
          'relative flex w-max max-w-full items-start',
          state.isDisabled ? 'cursor-not-allowed' : 'cursor-pointer',
          sz.root,
          typeof className === 'function' ? className(state) : className
        )
      }
    >
      {({ isSelected, isIndeterminate, isDisabled, isFocusVisible, isHovered }) => (
        <>
          <CheckboxBase
            size={size}
            isSelected={isSelected}
            isIndeterminate={isIndeterminate}
            isDisabled={isDisabled}
            isHovered={isHovered || forcedHover}
            isFocusVisible={isFocusVisible || forcedFocus}
            className={label || hint ? 'mt-0.5' : ''}
          />
          {(label || hint) && (
            <div className={cx('inline-flex flex-col', sz.textWrapper)}>
              {label && <p className={cx('m-0 text-secondary select-none', sz.label)}>{label}</p>}
              {hint && (
                <span
                  className={cx('text-tertiary', sz.hint)}
                  onClick={(event) => event.stopPropagation()}
                >
                  {hint}
                </span>
              )}
            </div>
          )}
        </>
      )}
    </AriaCheckbox>
  )
}

Checkbox.displayName = 'Checkbox'
