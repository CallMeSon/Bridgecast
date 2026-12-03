import { useEffect, useLayoutEffect, type KeyboardEvent, type RefObject } from 'react'
import { menuFocusTarget } from '../model'

/** Enabled items of a menu (plain, radio and checkbox items, also inside groups), in DOM order. */
export function menuItems(menu: HTMLElement): HTMLElement[] {
  return [
    ...menu.querySelectorAll<HTMLElement>(
      '[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)'
    )
  ]
}

/** Top for a menu `height` tall opened at `top`: shifted up to stay 8 px inside the viewport. */
export function fitMenuTop(top: number, height: number, viewport: number): number {
  const margin = 8
  return Math.max(margin, Math.min(top, viewport - margin - height))
}

/**
 * Roving focus for a `role="menu"`: ArrowUp/ArrowDown/Home/End move between its
 * enabled items. Attach as `onKeyDown` on the menu element.
 */
export function onMenuKeyDown(e: KeyboardEvent<HTMLElement>): void {
  const items = menuItems(e.currentTarget)
  const to = menuFocusTarget(
    e.key,
    items.indexOf(e.currentTarget.ownerDocument.activeElement as HTMLElement),
    items.length
  )
  if (to === null) return
  e.preventDefault()
  items[to].focus()
}

/**
 * Right-click menu lifecycle: focuses the first item, and closes on Escape, outside
 * click, blur or resize. Escape first hands focus back to the row matching `rowSelector`.
 */
export function useContextMenu(
  ref: RefObject<HTMLElement | null>,
  rowSelector: string,
  onClose: () => void
): void {
  // Before paint: a menu opened near the right edge of a narrow window (a pop-out) moves in.
  useLayoutEffect(() => {
    const menu = ref.current!
    const left = parseFloat(menu.style.left)
    if (!Number.isNaN(left))
      menu.style.left = `${fitMenuTop(left, menu.offsetWidth, menu.ownerDocument.defaultView!.innerWidth)}px`
  }, [ref])
  useEffect(() => {
    const menu = ref.current!
    // The window the menu is in (a pop-out has its own).
    const win = menu.ownerDocument.defaultView!
    menuItems(menu)[0]?.focus()
    const close = (e: Event): void => {
      if (e.type === 'keydown') {
        if ((e as globalThis.KeyboardEvent).key !== 'Escape') return
        menu.ownerDocument.querySelector<HTMLElement>(rowSelector)?.focus()
      }
      if (e.type === 'pointerdown' && ref.current?.contains(e.target as Node)) return
      onClose()
    }
    win.addEventListener('pointerdown', close, true)
    win.addEventListener('keydown', close, true)
    win.addEventListener('blur', close)
    win.addEventListener('resize', close)
    return () => {
      win.removeEventListener('pointerdown', close, true)
      win.removeEventListener('keydown', close, true)
      win.removeEventListener('blur', close)
      win.removeEventListener('resize', close)
    }
  }, [ref, rowSelector, onClose])
}
