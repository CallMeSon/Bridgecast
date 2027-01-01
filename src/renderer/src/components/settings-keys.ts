import type { Action } from '../../../shared/program'
import { keyToAction } from '../model'

/** Keys typed here are text. A switch or checkbox is an input too, and is not one of these. */
const TYPING =
  'textarea, [contenteditable]:not([contenteditable=false]), input:not([type=checkbox], [type=radio], [type=color]), [role=listbox], [data-no-shortcuts]'
/** Arrows move inside these. */
const ARROWS_OWN = '[data-settings-menu], [role=radiogroup], [role=tablist], [role=menu]'
/** Space presses these. */
const CONTROL = 'button, input, select, a[href], summary, [role=button]'
/** A closed list takes letters (type to choose) and arrows. */
const SELECT = '[data-slot=select-trigger]'
/** What is open over the page. The console's lists live in `main`, which Settings hides. */
const OPEN = '[role=dialog], [role=alertdialog], [role=menu], [role=listbox]'

/** True when a dialog, menu or list is open. */
export function overlayOpen(doc: Pick<Document, 'querySelectorAll'>): boolean {
  return [...doc.querySelectorAll(OPEN)].some((el) => !el.closest('main'))
}

/**
 * The console key that steps the show from Settings: Next, Previous and Black only, and never a
 * key the focused control uses. Page keys are used by none of them.
 */
export function settingsStep(e: KeyboardEvent): Action | null {
  const el = e.target as Element | null
  const { key, ctrlKey, altKey, metaKey, repeat, shiftKey } = e
  const action = keyToAction({ key, ctrlKey, altKey, metaKey, repeat, shiftKey, target: null })
  if (action?.type !== 'next' && action?.type !== 'prev' && action?.type !== 'toggleBlack') {
    return null
  }
  if (!el?.closest) return action
  if (el.closest(TYPING)) return null
  if (el.closest(SELECT) && !key.startsWith('Page')) return null
  if (key.startsWith('Arrow') && el.closest(ARROWS_OWN)) return null
  // The header's buttons hand Space to the Program (header-press.ts).
  if (key === ' ' && el.closest(CONTROL) && !el.closest('header')) return null
  return action
}
