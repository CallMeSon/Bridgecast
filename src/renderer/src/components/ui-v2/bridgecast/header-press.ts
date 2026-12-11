import type { PressEvent } from 'react-aria-components'

/**
 * Space is the Program's Next key in the operator console, never a header control's
 * activation: RAC buttons take Space for themselves (stopPropagation), so a header control
 * lets it through on press start and ignores the press it would fire on release. Enter and
 * pointer clicks still press the control.
 */
export function headerPressStart(e: PressEvent): void {
  if (e.pointerType === 'keyboard' && e.key === ' ') e.continuePropagation()
}

/** Wraps a header control's onPress: a Space press is the Program's, not the control's. */
export function headerPress(handler?: (e: PressEvent) => void) {
  return (e: PressEvent): void => {
    if (e.pointerType === 'keyboard' && e.key === ' ') return
    handler?.(e)
  }
}

/** Header icons follow the button's text colour (like the status chips), not Untitled's lighter tertiary icon grey. */
export const HEADER_ICON = '*:data-icon:text-current hover:*:data-icon:text-current'
