import { useCallback, useEffect, useRef, useState } from 'react'
import { operatorWindows } from '../operator-windows'

/**
 * Where a dialog or popover portals to: the body of the window the anchor element is in, so
 * a dialog opened from a pop-out opens in the pop-out. Put `ref` on a hidden element next to the
 * portal; `body` is null for the first commit.
 */
export function useAnchorBody(): [ref: (el: HTMLElement | null) => void, body: HTMLElement | null] {
  const [body, setBody] = useState<HTMLElement | null>(null)
  const ref = useCallback((el: HTMLElement | null) => {
    if (el) setBody(el.ownerDocument.body)
  }, [])
  return [ref, body]
}

/**
 * While a dialog is open, the rest of its window is inert (no Tab, no virtual cursor into it) and
 * the dialog goes away with its window. `body` is the dialog's window body; `box` is inside the
 * dialog's portal. A pop-out keeps its content beside an empty `#root`, so every other child of
 * the body is made inert, not only `#root`. The window leaves `operatorWindows` when dockview
 * lets go of it (the window's own `pagehide` does not reach us in time).
 */
export function useDialogWindow(
  body: HTMLElement | null,
  box: React.RefObject<HTMLElement | null>,
  onClose: () => void
): void {
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })
  useEffect(() => {
    if (!body) return
    const mine = box.current?.closest('body > *')
    const done: HTMLElement[] = []
    for (const el of Array.from(body.children) as HTMLElement[]) {
      if (el === mine || el.inert || /^(SCRIPT|STYLE|LINK)$/.test(el.tagName)) continue
      el.inert = true
      done.push(el)
    }
    const win = body.ownerDocument.defaultView
    let unmounting = false
    const stop = operatorWindows.each((w) =>
      w === win
        ? () => {
            if (!unmounting) closeRef.current()
          }
        : undefined
    )
    return () => {
      unmounting = true
      stop()
      done.forEach((el) => (el.inert = false))
    }
  }, [body, box])
}

const FOCUSABLE = 'input, select, button:not(:disabled), [href], [tabindex]:not([tabindex="-1"])'

/**
 * Focus trap of a dialog, on its keydown: Tab and Shift+Tab wrap inside `box`; from the dialog
 * itself (a click on its text) they enter at the matching end.
 */
export function trapTab(e: React.KeyboardEvent, box: React.RefObject<HTMLElement | null>): void {
  if (e.key !== 'Tab' || !box.current) return
  const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
  if (items.length === 0) return
  const first = items[0]
  const last = items[items.length - 1]
  const at = box.current.ownerDocument.activeElement
  if (!box.current.contains(at) || at === box.current) {
    e.preventDefault()
    ;(e.shiftKey ? last : first).focus()
  } else if (e.shiftKey && at === first) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && at === last) {
    e.preventDefault()
    first.focus()
  }
}
