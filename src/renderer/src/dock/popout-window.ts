// Pop-out windows: what a pop-out copies from the main window, and where a panel goes back to.
import type { DockviewApi, IDockviewPanel } from 'dockview-react'
import { placementFor, type PanelId } from './panels'

const ATTRS = ['data-theme', 'data-accent', 'data-reduce-motion'] as const

/**
 * Copies the root state that the styles depend on (theme, accent, reduced motion, and the inline
 * custom properties of a custom accent) into the pop-out document, then follows every change.
 * Returns the stop function.
 */
export function mirrorRootState(from: Document, to: Document): () => void {
  const a = from.documentElement
  const b = to.documentElement
  const copy = (): void => {
    for (const name of ATTRS) {
      const v = a.getAttribute(name)
      if (v === null) b.removeAttribute(name)
      else b.setAttribute(name, v)
    }
    // Only custom properties are written inline on the root (see applyAppearance).
    b.style.cssText = a.style.cssText
  }
  copy()
  const observer = new MutationObserver(copy)
  observer.observe(a, { attributes: true, attributeFilter: [...ATTRS, 'style'] })
  return () => observer.disconnect()
}

interface Origin {
  groupId: string
  index: number
}
// Where each popped-out panel came from. Not saved: after a restart the default place is used.
const origins = new Map<string, Origin>()

/** Forget where panels came from (their window closed, or the layout was replaced). */
export function forgetOrigins(panelIds?: Iterable<string>): void {
  if (!panelIds) origins.clear()
  else for (const id of panelIds) origins.delete(id)
}

const isGrid = (api: DockviewApi, panelId: string): boolean =>
  api.getPanel(panelId)?.group.api.location.type === 'grid'

/** Moves a panel into its own window and remembers where it came from. */
export function popOut(api: DockviewApi, panel: IDockviewPanel): Promise<boolean> {
  origins.set(panel.id, { groupId: panel.group.id, index: panel.group.panels.indexOf(panel) })
  return api.addPopoutGroup(panel, { popoutUrl: '/popout.html' })
}

const POSITION = {
  left: 'left',
  right: 'right',
  above: 'top',
  below: 'bottom',
  within: 'center'
} as const

/**
 * Puts a popped-out panel back: into its origin group (same tab position) while that group still
 * exists, else at the place the default layout gives it. A panel alone in its window closes the
 * window, which dockview then empties on its own.
 */
export function dockBack(api: DockviewApi, panel: IDockviewPanel): void {
  const origin = origins.get(panel.id)
  const home = origin && api.groups.find((g) => g.id === origin.groupId)
  if (origin && home && home.api.location.type === 'grid') {
    // A panel that left its group empty: the group is hidden until its window closes, and dockview
    // returns the panel to it itself.
    if (!home.api.isVisible) panel.api.getWindow().close()
    else panel.api.moveTo({ group: home, index: origin.index })
  } else {
    const open = new Set(
      api.panels.filter((p) => p.id !== panel.id && isGrid(api, p.id)).map((p) => p.id as PanelId)
    )
    const { referencePanel, direction } = placementFor(panel.id as PanelId, open)
    const target = api.getPanel(referencePanel)?.group
    if (target) {
      panel.api.moveTo({ group: target, position: POSITION[direction] })
    } else {
      // Nothing to anchor to (Program is always there, so this is unexpected): dockview's own return.
      panel.api.getWindow().close()
    }
  }
  origins.delete(panel.id)
}
