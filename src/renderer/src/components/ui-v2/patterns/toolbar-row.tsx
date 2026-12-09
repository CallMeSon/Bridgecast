import type { ReactElement, ReactNode } from 'react'
import type { IconComponent } from '../../icons'
import { ButtonWithTooltip, type ButtonWithTooltipProps } from '../button-with-tooltip'
import { cx } from '../cx'

export interface ToolbarRowProps {
  /** The groups, dividers and small controls of the row. */
  children: ReactNode
  /** Accessible name for the toolbar. */
  label?: string
  /** Additional classes on the row. */
  className?: string
}

/**
 * Row of small controls for the top of a panel: buttons and segmented
 * controls split into left/right groups with a hairline divider, matching the
 * Decks toolbar on the console board. 32 px tall with the 16 px panel inset.
 */
export function ToolbarRow({ children, label, className }: ToolbarRowProps): ReactElement {
  return (
    <div
      role="toolbar"
      aria-label={label}
      className={cx('flex min-h-8 flex-none items-center gap-1 py-1 pl-4 pr-3', className)}
    >
      {children}
    </div>
  )
}

export interface ToolbarRowGroupProps {
  /** Group content. */
  children: ReactNode
  /** `end` pushes the group to the right edge of the row. */
  align?: 'start' | 'end'
  /** Additional classes on the group. */
  className?: string
}

function ToolbarRowGroup({
  children,
  align = 'start',
  className
}: ToolbarRowGroupProps): ReactElement {
  return (
    <div className={cx('flex min-w-0 items-center gap-1', align === 'end' && 'ml-auto', className)}>
      {children}
    </div>
  )
}

function ToolbarRowDivider(): ReactElement {
  return <span aria-hidden="true" className="mx-1 h-4 w-px flex-none bg-border-secondary" />
}

export interface ToolbarRowIconButtonProps extends Omit<
  ButtonWithTooltipProps,
  'children' | 'tooltip' | 'iconLeading' | 'size' | 'color'
> {
  /** Accessible name, also used as the tooltip title. */
  label: string
  /** Icon from `components/icons`. */
  icon: IconComponent
  /** Optional supporting description inside the tooltip. */
  tooltipDescription?: ReactNode
}

function ToolbarRowIconButton({
  label,
  icon,
  tooltipDescription,
  ...buttonProps
}: ToolbarRowIconButtonProps): ReactElement {
  return (
    <ButtonWithTooltip
      size="xs"
      color="tertiary"
      iconLeading={icon}
      aria-label={label}
      tooltip={label}
      tooltipDescription={tooltipDescription}
      tooltipPlacement="bottom"
      {...buttonProps}
    />
  )
}

ToolbarRow.Group = ToolbarRowGroup
ToolbarRow.Divider = ToolbarRowDivider
ToolbarRow.IconButton = ToolbarRowIconButton
