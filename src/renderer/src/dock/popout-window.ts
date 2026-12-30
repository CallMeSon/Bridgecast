// Pop-out windows: what a pop-out copies from the main window, and where a panel goes back to.
import type { DockviewApi, DockviewGroupPanel, IDockviewPanel } from 'dockview-react'
import {
  defaultPlace,
  MIN,
  placesOf,
  reopenAt,
  SIDE_WIDTH,
  sideColumns,
  slotRects,
  stageOf,
  zoneOf,
  type Place
} from './templates'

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

/**
 * Notes the side columns' widths before a panel moves and returns what puts them back: dockview
 * shares the space out again between the columns. A new column takes the moved panel's last width.
 */
export function holdSides(api: DockviewApi, moved?: string | null): () => void {
  const before = sideColumns(api.toJSON())
  return () => {
    const now = sideColumns(api.toJSON())
    for (const side of ['left', 'right'] as const) {
      const column = now[side]
      if (!column) continue
      const width = before[side]?.width ?? (moved ? sideWidth(moved) : undefined) ?? SIDE_WIDTH
      groupOf(api, column.group)?.api.setSize({ width })
    }
  }
}

/**
 * Returns what gives the bottom row its height after a drop that made or moved it: dockview halves
 * the Program's room instead. A drop that only joined the row leaves it as it is.
 */
export function holdRow(api: DockviewApi, moved: string[], height: number): () => void {
  return () => {
    const rects = slotRects(api.toJSON())
    const stage = stageOf(rects)
    const row = stage && rects.find((r) => zoneOf(r, stage) === 'timeline')
    // A row of nothing but the moved panels is one the drop made or moved.
    if (row && row.views.every((id) => moved.includes(id))) {
      groupOf(api, row.groupId)?.api.setSize({ height })
    }
  }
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
    // Back where it sat before (its side, row and size), as a closed panel reopens.
    const at = returnPosition(api, panel.id)
    if (!at) {
      // Nothing to anchor to (Program is always there, so this is unexpected): dockview's own return.
      panel.api.getWindow().close()
      return
    }
    if (at.direction === 'within') {
      const home = groupOf(api, at.group!)
      if (home) panel.api.moveTo({ group: home })
      return
    }
    const group = api.addGroup(
      at.group ? { referenceGroup: at.group, direction: at.direction } : { direction: at.direction }
    )
    panel.api.moveTo({ group })
    group.api.setSize({ width: at.width, height: at.height })
  })
  origins.delete(panel.id)
}

// Where each panel last sat in the main window: a closed panel and a returning pop-out go back there.
const places = new Map<string, Place>()

/**
 * Notes where each panel sits now. Widths stay as they were while the Program is at its minimum
 * (a narrowing window squeezes the sides) or a narrow window merged the right column, whose
 * panels (`merged`) keep their whole place.
 */
export function rememberPlaces(api: DockviewApi, merged: string[] | null): void {
  const program = api.getPanel('program')?.group
  const squeezed = !!merged || (!!program && program.api.width <= MIN.program + 2)
  for (const [id, place] of Object.entries(placesOf(api.toJSON()))) {
    if (merged?.includes(id)) continue
    const was = places.get(id)
    const keep = squeezed && was && was.zone === place.zone && place.zone !== 'timeline'
    places.set(id, keep ? { ...place, width: (was as { width: number }).width } : place)
  }
}

/** Whether a panel last sat in the right column. */
export const wasOnRight = (id: string): boolean => places.get(id)?.zone === 'right'

/** The remembered width of a panel's side column. */
export function sideWidth(id: string): number | undefined {
  const place = places.get(id)
  return place && place.zone !== 'timeline' ? place.width : undefined
}

/** Where a panel goes back into the main window, from its remembered place or its default one. */
export function returnPosition(api: DockviewApi, id: string): ReturnType<typeof reopenAt> {
  return reopenAt(api.toJSON(), places.get(id) ?? defaultPlace(id))
}

/** A group of the dock by id (moveTo takes the concrete group, which getGroup does not type). */
export const groupOf = (api: DockviewApi, id: string): DockviewGroupPanel | undefined =>
  api.groups.find((g) => g.id === id)
