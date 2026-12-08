import type { ReactElement, ReactNode } from 'react'
import { Button, type ButtonProps } from './base/buttons/button'
import { Tooltip, type TooltipProps } from './base/tooltip/tooltip'

export interface ButtonWithTooltipProps extends ButtonProps {
  /** Tooltip title shown on hover/focus (required on icon-only controls per DESIGN.md). */
  tooltip?: ReactNode
  /** Optional supporting description inside the tooltip. */
  tooltipDescription?: ReactNode
  /** Tooltip placement relative to the button. */
  tooltipPlacement?: TooltipProps['placement']
  /** Whether to draw the tooltip pointer arrow. */
  tooltipArrow?: boolean
}

export function ButtonWithTooltip({
  tooltip,
  tooltipDescription,
  tooltipPlacement = 'top',
  tooltipArrow = true,
  ...buttonProps
}: ButtonWithTooltipProps): ReactElement {
  const button = <Button {...buttonProps} />
  if (!tooltip) return button

  return (
    <Tooltip
      title={tooltip}
      description={tooltipDescription}
      placement={tooltipPlacement}
      arrow={tooltipArrow}
    >
      {button}
    </Tooltip>
  )
}
