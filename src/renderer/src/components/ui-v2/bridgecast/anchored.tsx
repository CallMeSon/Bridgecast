import { useLayoutEffect, useRef, type ReactElement, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Popover as AriaPopover } from 'react-aria-components'
import { usePortalContainer } from '../../ui/portal'
import { cx } from '../cx'

export interface AnchoredPopoverProps {
  /** A point (viewport pixels of the window it is in) to open at. */
  at?: { x: number; y: number }
  /** Or the element to open under. */
  anchorRef?: RefObject<Element | null>
  placement?: 'bottom start' | 'bottom end'
  className?: string
  /** Escape and a press outside ask to close. Off when the owner handles both itself. */
  dismiss?: boolean
  onClose?(): void
  children: ReactNode
}

/**
 * A popover that is not modal, anchored at a point or at an element, in the window of the panel
 * that renders it (a pop-out has its own). It never moves focus; the owner decides that.
 */
export function AnchoredPopover({
  at,
  anchorRef,
  placement = 'bottom start',
  className,
  dismiss = false,
  onClose,
  children
}: AnchoredPopoverProps): ReactElement | null {
  const container = usePortalContainer()
  const point = useRef<HTMLSpanElement>(null)
  // The point can move while open (a second right-click): the popover must measure it again.
  const key = at ? `${at.x},${at.y}` : 'ref'
  const close = useRef(onClose)
  useLayoutEffect(() => {
    close.current = onClose
  })
  if (!container) return null
  return (
    <>
      {at &&
        createPortal(
          <span
            ref={point}
            aria-hidden="true"
            style={{ position: 'fixed', left: at.x, top: at.y, width: 0, height: 0 }}
          />,
          container
        )}
      <AriaPopover
        key={key}
        triggerRef={at ? point : anchorRef!}
        isOpen
        isNonModal
        placement={placement}
        offset={at ? 0 : 4}
        containerPadding={8}
        isKeyboardDismissDisabled={!dismiss}
        shouldCloseOnInteractOutside={(el) => dismiss && !anchorRef?.current?.contains(el)}
        onOpenChange={(o) => {
          if (!o) close.current?.()
        }}
        UNSTABLE_portalContainer={container}
        // Above dockview's sash; the select lists (also 200) are portalled later, so above this.
        style={{ zIndex: 200 }}
        className={cx('overflow-x-hidden overflow-y-auto bg-primary_alt text-primary shadow-lg ring-1 ring-secondary_alt outline-hidden', className)}
      >
        {children}
      </AriaPopover>
    </>
  )
}
