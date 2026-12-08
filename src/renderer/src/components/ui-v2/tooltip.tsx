import type { ReactElement, ReactNode } from 'react'
import type {
  ButtonProps as AriaButtonProps,
  TooltipProps as AriaTooltipProps,
  TooltipTriggerComponentProps as AriaTooltipTriggerComponentProps
} from 'react-aria-components'
import {
  Button as AriaButton,
  OverlayArrow as AriaOverlayArrow,
  Tooltip as AriaTooltip,
  TooltipTrigger as AriaTooltipTrigger
} from 'react-aria-components'
import { cx } from './cx'

export type TooltipArrowPlacement = 'top' | 'bottom' | 'left' | 'right'

export interface TooltipSurfaceProps {
  /** Primary tooltip label. */
  title: ReactNode
  /** Optional supporting description rendered below the title. */
  description?: ReactNode
  /** Show a static directional arrow (used for inline gallery previews). */
  arrowPlacement?: TooltipArrowPlacement
  /** Optional additional class names. */
  className?: string
}

const STATIC_ARROW_POSITIONS: Record<TooltipArrowPlacement, string> = {
  top: 'left-1/2 -bottom-1 -translate-x-1/2 rotate-45 rounded-br-[2px]',
  bottom: 'left-1/2 -top-1 -translate-x-1/2 rotate-45 rounded-tl-[2px]',
  left: 'top-1/2 -right-1 -translate-y-1/2 rotate-45 rounded-tr-[2px]',
  right: 'top-1/2 -left-1 -translate-y-1/2 rotate-45 rounded-bl-[2px]'
}

/**
 * Visual tooltip surface. Used internally by `Tooltip` and exported for static forced-open previews.
 */
export function TooltipSurface({
  title,
  description,
  arrowPlacement,
  className
}: TooltipSurfaceProps): ReactElement {
  return (
    <div
      role="tooltip"
      className={cx(
        'relative inline-flex max-w-xs flex-col items-start gap-1 rounded-[8px] bg-primary-solid px-3 font-body shadow-lg',
        description ? 'py-3' : 'py-2',
        className
      )}
    >
      <span className="text-xs font-semibold text-white">{title}</span>
      {description && (
        <span className="text-xs font-medium text-tooltip-supporting-text">{description}</span>
      )}
      {arrowPlacement && (
        <span
          aria-hidden="true"
          className={cx(
            'pointer-events-none absolute size-2.5 bg-primary-solid',
            STATIC_ARROW_POSITIONS[arrowPlacement]
          )}
        />
      )}
    </div>
  )
}

export interface TooltipProps
  extends AriaTooltipTriggerComponentProps, Omit<AriaTooltipProps, 'children'> {
  /** Primary tooltip label. */
  title: ReactNode
  /** Optional supporting text shown below the title. */
  description?: ReactNode
  /** Whether to show the directional arrow. Defaults to true. */
  arrow?: boolean
  /** Delay in milliseconds before the tooltip opens. Defaults to 300. */
  delay?: number
}

export function Tooltip({
  title,
  description,
  children,
  arrow = true,
  delay = 300,
  closeDelay = 0,
  trigger,
  isDisabled,
  isOpen,
  defaultOpen,
  offset = 6,
  crossOffset,
  placement = 'top',
  onOpenChange,
  className,
  ...tooltipProps
}: TooltipProps): ReactElement {
  const isTopOrBottomLeft = ['top left', 'top end', 'bottom left', 'bottom end'].includes(placement)
  const isTopOrBottomRight = ['top right', 'top start', 'bottom right', 'bottom start'].includes(
    placement
  )
  const calculatedCrossOffset = isTopOrBottomLeft ? -12 : isTopOrBottomRight ? 12 : 0

  return (
    <AriaTooltipTrigger
      trigger={trigger}
      delay={delay}
      closeDelay={closeDelay}
      isDisabled={isDisabled}
      isOpen={isOpen}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
    >
      {children}

      <AriaTooltip
        {...tooltipProps}
        offset={offset}
        placement={placement}
        crossOffset={crossOffset ?? calculatedCrossOffset}
        className={(state) =>
          cx('z-50 outline-none', typeof className === 'function' ? className(state) : className)
        }
      >
        {({ placement: resolvedPlacement }) => (
          <div
            className={cx(
              'flex max-w-xs flex-col items-start gap-1 rounded-[8px] bg-primary-solid px-3 font-body shadow-lg',
              description ? 'py-3' : 'py-2'
            )}
          >
            <span className="text-xs font-semibold text-white">{title}</span>
            {description && (
              <span className="text-xs font-medium text-tooltip-supporting-text">
                {description}
              </span>
            )}
            {arrow && (
              <AriaOverlayArrow>
                <svg
                  width={10}
                  height={10}
                  viewBox="0 0 100 100"
                  aria-hidden="true"
                  className={cx(
                    'block size-2.5 fill-bg-primary-solid',
                    resolvedPlacement === 'bottom' && 'rotate-180',
                    resolvedPlacement === 'left' && '-rotate-90',
                    resolvedPlacement === 'right' && 'rotate-90'
                  )}
                >
                  <path d="M0,0 L35.858,35.858 Q50,50 64.142,35.858 L100,0 Z" />
                </svg>
              </AriaOverlayArrow>
            )}
          </div>
        )}
      </AriaTooltip>
    </AriaTooltipTrigger>
  )
}

export type TooltipTriggerProps = AriaButtonProps

export function TooltipTrigger({
  children,
  className,
  ...buttonProps
}: TooltipTriggerProps): ReactElement {
  return (
    <AriaButton
      {...buttonProps}
      className={(values) =>
        cx(
          'h-max w-max outline-none',
          typeof className === 'function' ? className(values) : className
        )
      }
    >
      {children}
    </AriaButton>
  )
}
