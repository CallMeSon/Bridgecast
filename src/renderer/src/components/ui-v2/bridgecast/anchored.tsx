import { useLayoutEffect, useRef, type ReactElement, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { usePortalContainer } from '../../ui/portal'
import { cx } from '../cx'

// Space kept to the edge of the window.
const EDGE = 8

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
 * Positioned here, not by react-aria: it measures the main window even for a node in a pop-out.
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
  const box = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useLayoutEffect(() => {
    close.current = onClose
  })
  const x = at?.x
  const y = at?.y
  useLayoutEffect(() => {
    const el = box.current
    const win = el?.ownerDocument.defaultView
    if (!el || !win) return
    const place = (): void => {
      const a =
        x !== undefined && y !== undefined
          ? { left: x, right: x, top: y, bottom: y }
          : anchorRef?.current?.getBoundingClientRect()
      if (!a) return
      const gap = x === undefined ? 4 : 0
      el.style.maxHeight = ''
      const height = el.offsetHeight
      const below = win.innerHeight - a.bottom - gap - EDGE
      const above = a.top - gap - EDGE
      const up = height > below && above > below
      const max = Math.max(0, up ? above : below)
      const left = placement === 'bottom end' ? a.right - el.offsetWidth : a.left
      el.style.maxHeight = `${max}px`
      el.style.top = `${up ? a.top - gap - Math.min(height, max) : a.bottom + gap}px`
      el.style.left = `${Math.max(EDGE, Math.min(left, win.innerWidth - EDGE - el.offsetWidth))}px`
    }
    place()
    const resized = new win.ResizeObserver(place)
    resized.observe(el)
    win.addEventListener('resize', place)
    return () => {
      resized.disconnect()
      win.removeEventListener('resize', place)
    }
  }, [x, y, anchorRef, placement, container])
  useLayoutEffect(() => {
    const doc = container?.ownerDocument
    if (!dismiss || !doc) return
    const press = (e: Event): void => {
      const on = e.target as Node
      if (!box.current?.contains(on) && !anchorRef?.current?.contains(on)) close.current?.()
    }
    doc.addEventListener('pointerdown', press, true)
    return () => doc.removeEventListener('pointerdown', press, true)
  }, [dismiss, container, anchorRef])
  if (!container) return null
  return createPortal(
    <div
      ref={box}
      onKeyDownCapture={(e) => {
        if (!dismiss || e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        close.current?.()
      }}
      // Above dockview's sash; the select lists (also 200) are portalled later, so above this.
      style={{ position: 'fixed', zIndex: 200 }}
      className={cx(
        'flex flex-col overflow-x-hidden overflow-y-auto bg-primary_alt text-primary shadow-lg ring-1 ring-secondary_alt outline-hidden',
        // Enter only: Escape and a press outside close at once.
        // No `duration-*`: it would also transition the position and size. The default is 150 ms.
        'animate-in fade-in-0 zoom-in-95 ease-out',
        className
      )}
    >
      {children}
    </div>,
    container
  )
}
