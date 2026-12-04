import * as React from 'react'
import { DropdownMenu, DropdownMenuContent } from './dropdown-menu'
import { usePortalContainer } from './portal'

interface ContextMenuProps extends Omit<
  React.ComponentProps<typeof DropdownMenuContent>,
  'anchor'
> {
  /** The point (window coordinates): the cursor, or under a kebab button. */
  at: { x: number; y: number }
  onClose(): void
}

/**
 * A menu open at a point (W-B1): `Menu.Root modal={false}` with a virtual anchor, mounted while
 * it is open. The stock ContextMenu of Base UI locks the scroll of the main window, also when
 * it is open in a pop-out. `contextElement` keeps the collision box in the window of the
 * panel. Closes on resize as well, because the point goes stale.
 */
function ContextMenu({ at, onClose, children, ...props }: ContextMenuProps): React.JSX.Element {
  const container = usePortalContainer()
  const anchor = React.useMemo(
    () => ({
      getBoundingClientRect: () => DOMRect.fromRect({ x: at.x, y: at.y, width: 0, height: 0 }),
      contextElement: container ?? undefined
    }),
    [at.x, at.y, container]
  )
  return (
    <DropdownMenu open onOpenChange={(o) => !o && onClose()} closeOnResize>
      <DropdownMenuContent anchor={anchor} side="bottom" align="start" {...props}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export { ContextMenu }
