import type { ReactElement, ReactNode, Ref } from 'react'
import { Label as AriaLabel, type LabelProps as AriaLabelProps } from 'react-aria-components'
import { cx } from './cx'

export interface LabelProps extends AriaLabelProps {
  /** Label text rendered before the optional required asterisk. */
  children: ReactNode
  /** Tints the required asterisk with the error colour. Follows surrounding field state when omitted. */
  isInvalid?: boolean
  /** Shows the required asterisk. Follows surrounding field state when omitted. */
  isRequired?: boolean
  /** Ref to the underlying label element. */
  ref?: Ref<HTMLLabelElement>
}

export function Label({
  isInvalid,
  isRequired,
  className,
  children,
  ...props
}: LabelProps): ReactElement {
  return (
    <AriaLabel
      data-label="true"
      {...props}
      className={cx(
        'flex cursor-default items-center gap-0.5 text-sm font-medium text-secondary',
        className
      )}
    >
      {children}
      <span
        aria-hidden="true"
        className={cx(
          'hidden text-brand-tertiary',
          isRequired && 'block',
          typeof isRequired === 'undefined' && 'group-required:block',
          isInvalid && 'text-error-primary',
          typeof isInvalid === 'undefined' && 'group-invalid:text-error-primary'
        )}
      >
        *
      </span>
    </AriaLabel>
  )
}

Label.displayName = 'Label'
