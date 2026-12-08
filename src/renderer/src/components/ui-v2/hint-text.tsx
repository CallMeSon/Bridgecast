import type { ReactElement, ReactNode, Ref } from 'react'
import { Text as AriaText, type TextProps as AriaTextProps } from 'react-aria-components'
import { cx } from './cx'

export interface HintTextProps extends AriaTextProps {
  /** Marks the hint text as an error message. */
  isInvalid?: boolean
  /** Ref to the underlying text element. */
  ref?: Ref<HTMLElement>
  /** Controls the hint text size; `sm` renders at text-xs. */
  size?: 'sm' | 'md'
  /** Helper text or error message. */
  children: ReactNode
}

export function HintText({
  isInvalid,
  className,
  size = 'md',
  children,
  ...props
}: HintTextProps): ReactElement {
  return (
    <AriaText
      {...props}
      slot={isInvalid ? 'errorMessage' : 'description'}
      className={cx(
        size === 'sm' ? 'text-xs' : 'text-sm',
        'in-data-[input-size=sm]:text-xs',
        isInvalid ? 'text-error-primary' : 'text-tertiary group-invalid:text-error-primary',
        className
      )}
    >
      {children}
    </AriaText>
  )
}

HintText.displayName = 'HintText'
