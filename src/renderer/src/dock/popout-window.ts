// Pop-out windows: what a pop-out copies from the main window, and where a panel goes back to.
import type { DockviewApi, IDockviewPanel } from 'dockview-react'
import { legacySizes, placementFor, TAB_BAR, type PanelId } from './panels'

const ATTRS = [
  'data-theme',
  'data-accent',
  'data-reduce-motion',
  'data-panel-style',
  'data-density'
] as const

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

export const isGrid = (api: DockviewApi, panelId: string): boolean =>
  api.getPanel(panelId)?.group.api.location.type === 'grid'

/**
 * Runs a change that adds or removes a group (close, reopen, dock back). dockview shares the
 * freed or needed space out equally between the siblings: the groups beside Program (or, in its
 * column, above and below it) get their size back and Program takes the rest.
 */
export function keepSizes<T>(api: DockviewApi, fn: () => T): T {
  const program = api.getPanel('program')?.group
  const p = program?.element.getBoundingClientRect()
  const kept = api.groups
    .filter((g) => g !== program && g.api.location.type === 'grid' && g.api.isVisible)
    .map((g) => {
      // In Program's column (it overlaps Program horizontally) only the height can be kept;
      // beside it only the width.
      const r = g.element.getBoundingClientRect()
      const inColumn = !!p && r.left < p.right - 1 && r.right > p.left + 1
      return { g, ...(inColumn ? { height: g.api.height } : { width: g.api.width }) }
    })
  const result = fn()
  for (const { g, ...size } of kept) if (api.groups.includes(g)) g.api.setSize(size)
  return result
}

/** Where a reopened Decks or Slide strip starts: the default layout's size. */
export function startSize(api: DockviewApi, id: PanelId): { width?: number; height?: number } {
  const { left, strip } = legacySizes(null, api.width, api.height)
  return id === 'decks' ? { width: left } : id === 'strip' ? { height: strip + TAB_BAR } : {}
}

// Panels whose window is still opening: a second click would open a blank window.
const opening = new Set<string>()

export const isOpening = (): boolean => opening.size > 0

/** Moves a panel into its own window and remembers where it came from. */
export async function popOut(api: DockviewApi, panel: IDockviewPanel): Promise<boolean> {
  if (opening.has(panel.id)) return false
  opening.add(panel.id)
  origins.set(panel.id, { groupId: panel.group.id, index: panel.group.panels.indexOf(panel) })
  try {
    return await api.addPopoutGroup(panel, { popoutUrl: '/popout.html' })
  } finally {
    opening.delete(panel.id)
  }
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
  keepSizes(api, () => {
    if (origin && home && home.api.location.type === 'grid') {
      // A panel that left its group empty: the group is hidden until its window closes, and dockview
      // returns the panel to it itself.
      if (!home.api.isVisible) panel.api.getWindow().close()
      else panel.api.moveTo({ group: home, index: origin.index })
      return
    }
    const open = new Set(
      api.panels.filter((p) => p.id !== panel.id && isGrid(api, p.id)).map((p) => p.id as PanelId)
    )
    const { referencePanel, direction } = placementFor(panel.id as PanelId, open)
    const target = api.getPanel(referencePanel)?.group
    if (!target) {
      // Nothing to anchor to (Program is always there, so this is unexpected): dockview's own return.
      panel.api.getWindow().close()
      return
    }
    // Decks gets a column of its own, at the left edge (moveTo has no root-edge form).
    if (panel.id === 'decks') panel.api.moveTo({ group: api.addGroup({ direction: 'left' }) })
    else panel.api.moveTo({ group: target, position: POSITION[direction] })
    const size = startSize(api, panel.id as PanelId)
    if (size.width !== undefined || size.height !== undefined) panel.group.api.setSize(size)
  })
  origins.delete(panel.id)
}
