import * as React from 'react'
import { Popover as PopoverPrimitive } from '@base-ui/react/popover'
import { cn } from '../../lib/cn'
import { useCloseOnWindowLeave, usePortalContainer } from './portal'

/** Why a popover asks to close: `window` is its window going away (pop-out closed or docked back). */
export type PopoverCloseReason = 'escape' | 'outside' | 'focus' | 'window' | 'other'

function reasonOf(r: string): PopoverCloseReason {
  if (r === 'escape-key') return 'escape'
  if (r === 'outside-press') return 'outside'
  if (r === 'focus-out') return 'focus'
  return 'other'
}

interface PopoverProps {
  open: boolean
  /** The owner keeps the state, one popover at a time. */
  onOpenChange(open: boolean, reason: PopoverCloseReason): void
  children: React.ReactNode
}

/**
 * A popover that is not modal: nothing else is locked, the console behind it keeps working.
 * Closes when its window goes away (W-B4).
 */
function Popover({ open, onOpenChange, children }: PopoverProps): React.JSX.Element {
  useCloseOnWindowLeave(() => onOpenChange(false, 'window'))
  return (
    <PopoverPrimitive.Root
      open={open}
      onOpenChange={(o, d) => onOpenChange(o, reasonOf(d.reason))}
      modal={false}
    >
      {children}
    </PopoverPrimitive.Root>
  )
}

function PopoverTrigger(props: PopoverPrimitive.Trigger.Props): React.JSX.Element {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

const SIZES = {
  /** The five header chips: 372 wide, the sections inside carry their own padding. */
  output: 'w-[372px] p-0',
  /** Deck sound: a small form. */
  form: 'flex w-[340px] flex-col gap-3 p-4',
  /** A question with two buttons (Off air). */
  confirm:
    'flex w-[280px] flex-col gap-2 p-3 [&_p]:m-0 [&_p]:text-sm [&_p]:leading-[1.3] [&_p]:font-medium [&_.actions]:flex [&_.actions]:justify-end [&_.actions]:gap-2'
} as const

interface PopoverContentProps extends PopoverPrimitive.Popup.Props {
  size?: keyof typeof SIZES
  /** A point (viewport pixels of the window it is in) instead of the trigger. */
  at?: { x: number; y: number }
  side?: 'bottom' | 'top' | 'left' | 'right'
  align?: 'start' | 'center' | 'end'
}

/**
 * The box, in the window of its trigger (portal container), above the dock's sash (z 200), a
 * keyboard owner (`data-no-shortcuts`), and never taller or wider than the window: it scrolls.
 * Focus is not moved on open and not given back on close: the owner decides both.
 */
function PopoverContent({
  size = 'output',
  at,
  side = 'bottom',
  align = 'end',
  initialFocus = false,
  className,
  children,
  ...props
}: PopoverContentProps): React.JSX.Element {
  const container = usePortalContainer()
  const anchor = React.useMemo(
    () =>
      at
        ? {
            getBoundingClientRect: () =>
              DOMRect.fromRect({ x: at.x, y: at.y, width: 0, height: 0 }),
            // Collisions are measured in the window the point belongs to (a pop-out has its own).
            contextElement: container ?? undefined
          }
        : undefined,
    [at, container]
  )
  return (
    <PopoverPrimitive.Portal container={container}>
      <PopoverPrimitive.Positioner
        anchor={anchor}
        side={side}
        align={align}
        sideOffset={at ? 0 : 4}
        collisionPadding={8}
        className="z-[200] outline-none"
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          data-no-shortcuts=""
          initialFocus={initialFocus}
          finalFocus={false}
          className={cn(
            'max-h-[var(--available-height)] max-w-[var(--available-width)] overflow-x-hidden overflow-y-auto rounded-[var(--r-lg)] border border-[var(--line-hi)] bg-[var(--panel)] text-[var(--text)] shadow-[var(--pop-shadow)] outline-none',
            'animate-in fade-in-0 zoom-in-95 duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:animate-none [:root[data-reduce-motion]_&]:animate-none',
            SIZES[size],
            className
          )}
          {...props}
        >
          {children}
        </PopoverPrimitive.Popup>
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  )
}

export { Popover, PopoverTrigger, PopoverContent }
