import * as React from 'react'
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip'
import { cn } from '../../lib/cn'
import { usePortalContainer } from './portal'

/** Shared hover delay: after the first tooltip the next ones open at once. */
function TooltipProvider(props: TooltipPrimitive.Provider.Props): React.JSX.Element {
  return <TooltipPrimitive.Provider delay={500} closeDelay={0} {...props} />
}

interface TipProps {
  /** Short name or key hint of an icon button. Never the only place of a status or a reason. */
  content: React.ReactNode
  side?: 'top' | 'bottom' | 'left' | 'right'
  /** The one button (or chip) the tip belongs to; it keeps its own `aria-label`. */
  children: React.ReactElement
}

/**
 * A tooltip for an icon button, in the window of that button: a pop-out has its own body, so the
 * portal goes where the trigger is (the panel's container is the fallback). It never takes
 * focus or keys; Escape closes it and does nothing else.
 */
function Tip({ content, side = 'top', children }: TipProps): React.JSX.Element {
  const fallback = usePortalContainer()
  const [body, setBody] = React.useState<HTMLElement | null>(null)
  const track = React.useCallback((el: HTMLElement | null) => {
    if (el) setBody(el.ownerDocument.body)
  }, [])
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger render={children} ref={track} />
      <TooltipPrimitive.Portal container={body ?? fallback}>
        <TooltipPrimitive.Positioner
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className="z-[200] outline-none"
        >
          <TooltipPrimitive.Popup
            data-slot="tooltip-content"
            className={cn(
              'pointer-events-none max-w-72 rounded-[var(--r-sm)] bg-foreground px-2 py-1 text-xs leading-snug font-medium text-background shadow-[var(--pop-shadow)]',
              'flex items-center gap-1.5 data-[starting-style]:opacity-0 transition-opacity duration-100 motion-reduce:transition-none [:root[data-reduce-motion]_&]:transition-none'
            )}
          >
            {content}
          </TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
}

export { Tip, TooltipProvider }
