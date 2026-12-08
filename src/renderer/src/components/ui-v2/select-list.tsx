import type { ReactElement } from 'react'
import { ListBox as AriaListBox, type ListBoxProps } from 'react-aria-components'
import { cx } from './cx'

export interface SelectListProps<T extends object> extends Omit<ListBoxProps<T>, 'className'> {
  /** Additional classes merged onto the list surface. */
  className?: string
}

/**
 * Static list surface for showing `Select.Item` states in the gallery: the Untitled
 * `Select` renders its list box inside a popover, which a section screenshot cannot
 * capture. Built from the same React Aria `ListBox` the CLI select uses.
 */
export function SelectList<T extends object>({
  className,
  ...props
}: SelectListProps<T>): ReactElement {
  return (
    <AriaListBox
      {...props}
      className={cx(
        'w-64 rounded-lg bg-bg-primary py-1 shadow-lg ring-1 ring-secondary_alt outline-hidden',
        className
      )}
    />
  )
}
