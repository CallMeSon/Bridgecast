import type { FC, ReactElement, ReactNode } from 'react'
import {
  MenuItem as AriaMenuItem,
  type MenuItemProps as AriaMenuItemProps
} from 'react-aria-components'
import { cx } from './cx'

export interface DropdownDestructiveItemProps extends Omit<
  AriaMenuItemProps,
  'children' | 'className'
> {
  /** Visible action label. */
  label: string
  /** Optional leading icon from `components/icons`. */
  icon?: FC<{ className?: string }>
  /** Optional trailing shortcut or hint. */
  addon?: string
  /** Optional additional classes on the menu item wrapper. */
  className?: string
  /** Optional custom content instead of `label`. */
  children?: ReactNode
}

/**
 * Destructive menu item composed on `AriaMenuItem` because the free Untitled UI
 * dropdown item has no destructive variant. Uses `text-error-primary` on both
 * icon and label with the same spacing, hover, and focus ring tokens.
 */
export function DropdownDestructiveItem({
  label,
  icon: Icon,
  addon,
  className,
  children,
  ...props
}: DropdownDestructiveItemProps): ReactElement {
  return (
    <AriaMenuItem
      id={label}
      textValue={label}
      {...props}
      className={(state) =>
        cx(
          'group block cursor-pointer px-1.5 py-px outline-hidden',
          state.isDisabled && 'cursor-not-allowed opacity-50',
          className
        )
      }
    >
      {({ isDisabled, isFocused, isFocusVisible }) => (
        <div
          className={cx(
            'relative flex items-center rounded-md px-2.5 py-2 outline-focus-ring transition duration-100 ease-linear',
            !isDisabled && 'group-hover:bg-primary_hover',
            isFocused && 'bg-primary_hover',
            isFocusVisible && 'outline-2 -outline-offset-2'
          )}
        >
          {Icon && (
            <Icon aria-hidden="true" className="mr-2 size-4 shrink-0 text-error-primary" />
          )}
          <span className="grow truncate text-sm font-semibold text-error-primary">
            {children ?? label}
          </span>
          {addon && (
            <span className="ml-1 shrink-0 pr-1 text-xs font-medium text-quaternary">{addon}</span>
          )}
        </div>
      )}
    </AriaMenuItem>
  )
}
