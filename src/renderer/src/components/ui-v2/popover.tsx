import type { ReactElement, ReactNode } from 'react'
import {
  Dialog as AriaDialog,
  DialogTrigger as AriaDialogTrigger,
  Popover as AriaPopover,
  type PopoverProps as AriaPopoverProps
} from 'react-aria-components'
import { cx } from './cx'

export interface OverlayPopoverProps {
  /** Trigger element (typically a ui-v2 Button). */
  trigger: ReactElement
  /** Accessible name for the popover dialog. */
  ariaLabel: string
  placement?: AriaPopoverProps['placement']
  isOpen?: boolean
  onOpenChange?: (open: boolean) => void
  testId?: string
  className?: string
  children: ReactNode
}

/**
 * Untitled-styled floating popover built on React Aria `DialogTrigger` + `Popover` + `Dialog`.
 * Marks its dialog `data-no-shortcuts` so keyboard use inside never triggers Program shortcuts.
 */
export function OverlayPopover({
  trigger,
  ariaLabel,
  placement = 'top end',
  isOpen,
  onOpenChange,
  testId,
  className,
  children
}: OverlayPopoverProps): ReactElement {
  return (
    <AriaDialogTrigger isOpen={isOpen} onOpenChange={onOpenChange}>
      {trigger}
      <AriaPopover
        placement={placement}
        offset={8}
        containerPadding={8}
        shouldFlip
        className={(state) =>
          cx(
            'z-50 rounded-xl bg-primary_alt p-3 shadow-lg ring-1 ring-secondary_alt outline-hidden will-change-transform',
            state.isEntering && 'duration-150 ease-out animate-in fade-in',
            state.isExiting && 'duration-100 ease-in animate-out fade-out',
            className
          )
        }
      >
        <AriaDialog
          aria-label={ariaLabel}
          data-no-shortcuts
          data-testid={testId}
          className="outline-hidden"
        >
          {children}
        </AriaDialog>
      </AriaPopover>
    </AriaDialogTrigger>
  )
}
