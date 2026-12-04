/** Places where the keys belong to the control, so a slider keeps its focus there. */
const KEEPS_FOCUS = 'dialog, [role=dialog], [role=alertdialog], .modal-scrim, [data-no-shortcuts]'

/** True when a mouse click on `host` should hand the keyboard back to the console. */
export function releasesFocus(host: { closest(selector: string): unknown }): boolean {
  return host.closest(KEEPS_FOCUS) === null
}

/**
 * After a mouse drag or click on a slider, drop its focus so the arrows change slides again
 * (a focused range would swallow them). A dialog or a `[data-no-shortcuts]` panel keeps it.
 * Keyboard and touch focus are left alone.
 */
export function blurOnMouseUp(e: React.PointerEvent<HTMLElement>): void {
  if (e.pointerType !== 'mouse') return
  const host = e.currentTarget
  if (!releasesFocus(host)) return
  const doc = host.ownerDocument
  doc.defaultView?.requestAnimationFrame(() => {
    const active = doc.activeElement as HTMLElement | null
    if (active && host.contains(active)) active.blur()
  })
}
