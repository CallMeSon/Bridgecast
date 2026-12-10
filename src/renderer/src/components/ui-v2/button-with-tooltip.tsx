import type { ReactElement, ReactNode, Ref } from 'react'
import { usePortalContainer } from '../ui/portal'
import { Tip } from '../ui/tooltip'
import { Button, type ButtonProps } from './base/buttons/button'
import { Tooltip, type TooltipProps } from './base/tooltip/tooltip'

export interface ButtonWithTooltipProps extends ButtonProps {
  ref?: Ref<HTMLButtonElement>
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
  const container = usePortalContainer()
  const button = <Button {...buttonProps} />
  if (!tooltip) return button

  // React Aria places an overlay with the main window's size, so in a pop-out its tooltip lands off
  // screen. The house tooltip works in any window.
  if (container && container !== document.body) {
    const side = tooltipPlacement.split(' ')[0]
    return (
      <Tip content={tooltip} side={side as 'top' | 'bottom' | 'left' | 'right'}>
        <span className="inline-flex">{button}</span>
      </Tip>
    )
  }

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
