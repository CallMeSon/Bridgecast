import * as React from 'react'
import { operatorWindows } from '../../operator-windows'

/**
 * The body of the window the panel is in. Overlays (select lists, later menus and dialogs)
 * portal here, so they open in a pop-out and not behind it in the main window.
 * Outside a panel (header, dialogs) it is the main window's body.
 */
export const PortalContainer = React.createContext<HTMLElement | null>(
  typeof document === 'undefined' ? null : document.body
)

export const usePortalContainer = (): HTMLElement | null => React.useContext(PortalContainer)

/** True when the panel moved from one window's body to another (pop out, dock back). */
export function leftWindow(prev: Element | null, next: Element | null): boolean {
  return prev !== null && next !== null && prev !== next
}

/**
 * Close a controlled overlay when its window goes away: the panel moved to another window,
 * or the pop-out it is in was closed (W-B4). Without it the open state outlives its window.
 */
export function useCloseOnWindowLeave(onClose: () => void): void {
  const container = usePortalContainer()
  const prev = React.useRef(container)
  const close = React.useRef(onClose)
  React.useLayoutEffect(() => {
    close.current = onClose
  })
  React.useLayoutEffect(() => {
    if (leftWindow(prev.current, container)) close.current()
    prev.current = container
  }, [container])
  React.useEffect(() => {
    const win = container?.ownerDocument.defaultView
    // main-window-only: the main window is never closed while the app runs
    if (!win || win === window) return
    return operatorWindows.each((w) => (w === win ? () => close.current() : undefined))
  }, [container])
}

/**
 * Close a menu when its window loses focus (W-B5), and optionally when it is resized (a point
 * anchor would be stale). The window is the one the menu is in, a pop-out has its own.
 */
export function useCloseOnWindowEvents(open: boolean, onClose: () => void, resize = false): void {
  const container = usePortalContainer()
  const close = React.useRef(onClose)
  React.useLayoutEffect(() => {
    close.current = onClose
  })
  React.useEffect(() => {
    const win = container?.ownerDocument.defaultView ?? window
    if (!open) return
    const off = (): void => close.current()
    win.addEventListener('blur', off)
    if (resize) win.addEventListener('resize', off)
    return () => {
      win.removeEventListener('blur', off)
      win.removeEventListener('resize', off)
    }
  }, [open, container, resize])
}
