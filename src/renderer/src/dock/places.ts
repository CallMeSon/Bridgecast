// While a dock is dragged: every drop dropPlan accepts, with the area the panel would take.
// The rules are dropPlan's alone; this only does the arithmetic of where things land. No DOM.
import type { SerializedDockview } from 'dockview-react'
import {
  defaultPlace,
  dropPlan,
  MIN,
  SIDE_WIDTH,
  sideColumns,
  slotRects,
  stageOf,
  timelineOf,
  zoneOf,
  type Drop,
  type SlotRect,
  type Timeline
} from './templates'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** One drop target that is allowed, and the area in px of the dock that the drop would fill. */
export interface Place extends Box {
  key: string
  drop: Drop
  /** It lies inside another place: drawn only under the pointer. */
  inside: boolean
}

export interface DragSource {
  sourceGroupId: string
  /** null: the whole group is dragged. */
  panelId: string | null
}

/** One name for a target, whichever way the pointer hit it (a tab, the header, the middle). */
export function placeKey(
  kind: Drop['kind'],
  position: Drop['position'],
  targetGroupId?: string
): string {
  if (kind === 'edge') return `edge:${position}`
  return `${targetGroupId}:${kind !== 'content' || position === 'center' ? 'center' : position}`
}

/** The height the bottom row has after a drop made or moved it: its own, else the default. */
export function newRowHeight(layout: SerializedDockview, source: DragSource): number {
  const from = slotRects(layout).find((r) => r.groupId === source.sourceGroupId)
  const stage = stageOf(slotRects(layout))
  const isRow =
    from &&
    stage &&
    (source.panelId === null || from.views.length === 1) &&
    zoneOf(from, stage) === 'timeline'
  const fallback = (defaultPlace('strip') as { height: number }).height
  return isRow ? Math.round(from.h * layout.grid.height) : fallback
}

/** The drop targets of a layout: each cell's middle and four sides, and the window's four edges. */
export function targetsOf(layout: SerializedDockview, source: DragSource): Drop[] {
  const sides = ['top', 'bottom', 'left', 'right'] as const
  return [
    ...slotRects(layout).flatMap((r) =>
      (['center', ...sides] as const).map((position) => ({
        ...source,
        kind: 'content' as const,
        position,
        targetGroupId: r.groupId
      }))
    ),
    ...sides.map((position) => ({ ...source, kind: 'edge' as const, position }))
  ]
}

/** Whether `a` covers all of `b`, give or take a pixel. */
const covers = (a: Box, b: Box): boolean =>
  a.x <= b.x + 1 && a.y <= b.y + 1 && a.x + a.w >= b.x + b.w - 1 && a.y + a.h >= b.y + b.h - 1

/** `movedWidth`: the width a side column made by this drop gets (the panel's last one). */
export function dropPlaces(
  layout: SerializedDockview,
  source: DragSource,
  movedWidth = SIDE_WIDTH
): Place[] {
  const rects = slotRects(layout)
  const stage = stageOf(rects)
  if (!stage) return []
  const { width: W, height: H } = layout.grid
  const from = rects.find((r) => r.groupId === source.sourceGroupId)
  const vanishes = !!from && (source.panelId === null || from.views.length === 1)
  const stays = (r: SlotRect): boolean => !(vanishes && r === from)

  // The dock without the dragged panel: side columns keep their width, the Program takes the rest.
  const columns = sideColumns(layout)
  const cellsIn = (zone: 'left' | 'right'): SlotRect[] =>
    rects.filter((r) => stays(r) && zoneOf(r, stage) === zone)
  const lw = cellsIn('left').length ? columns.left!.width : 0
  const rw = cellsIn('right').length ? columns.right!.width : 0
  const row = rects.find((r) => zoneOf(r, stage) === 'timeline')
  const full = timelineOf(layout) === 'full'
  const rowHeight = row ? Math.round(row.h * H) : 0
  const columnHeight = H - (row && stays(row) && full ? rowHeight : 0)
  const programHeight = columnHeight - (row && stays(row) && !full ? rowHeight : 0)

  const cell = (r: SlotRect): Box => {
    const zone = zoneOf(r, stage)
    if (zone === 'stage') return { x: lw, y: 0, w: W - lw - rw, h: programHeight }
    if (zone === 'timeline') {
      const w = full ? W : W - lw - rw
      return { x: full ? 0 : lw, y: H - rowHeight, w, h: rowHeight }
    }
    const x = zone === 'left' ? 0 : W - rw
    const w = zone === 'left' ? lw : rw
    const cells = cellsIn(zone)
    if (cells.length === 1) return { x, y: 0, w, h: columnHeight }
    // The lowest cell takes the room of a full-width bottom row that leaves.
    const lowest = cells.every((c) => c.y <= r.y)
    return { x, y: r.y * H, w, h: lowest ? columnHeight - r.y * H : r.h * H }
  }
  const column = (side: 'left' | 'right', h: number): Box => {
    const room = W - (side === 'left' ? rw : lw) - MIN.program
    const w = Math.min(columns[side]?.width ?? movedWidth, room)
    return { x: side === 'left' ? 0 : W - w, y: 0, w, h }
  }
  const bottom = (to: Timeline, height: number): Box => {
    const h = Math.min(height, columnHeight - MIN.programHeight)
    const wide = to === 'full'
    return { x: wide ? 0 : lw, y: H - h, w: wide ? W : W - lw - rw, h }
  }

  const area = (drop: Drop, join: Timeline | null): Box => {
    // A bottom row that is moved rather than made: the panel joins it where it will then be.
    if (join) return bottom(join, rowHeight)
    const { position } = drop
    if (drop.kind === 'edge') {
      return position === 'bottom'
        ? bottom('full', newRowHeight(layout, source))
        : column(position as 'left' | 'right', H)
    }
    const target = rects.find((r) => r.groupId === drop.targetGroupId)!
    // Onto its own cell nothing moves.
    if (position === 'center' && target === from) {
      return { x: from.x * W, y: from.y * H, w: from.w * W, h: from.h * H }
    }
    if (position === 'center') return cell(target)
    if (zoneOf(target, stage) === 'stage') {
      return position === 'bottom'
        ? bottom('under', newRowHeight(layout, source))
        : column(position as 'left' | 'right', programHeight)
    }
    const at = cell(target)
    // The other cell of the same column leaving: the two swap, and it keeps its height.
    if (vanishes && from && zoneOf(from, stage) === zoneOf(target, stage)) {
      const h = from.h * H
      return { ...at, y: position === 'top' ? at.y : at.y + at.h - h, h }
    }
    return { ...at, y: position === 'top' ? at.y : at.y + at.h / 2, h: at.h / 2 }
  }

  const places = targetsOf(layout, source).flatMap((drop) => {
    const plan = dropPlan(layout, drop)
    if (plan === null) return []
    const box = area(drop, plan === 'native' ? null : plan.timeline)
    return [{ key: placeKey(drop.kind, drop.position, drop.targetGroupId), drop, ...box }]
  })
  // Of two with the same box the first stays drawn.
  return places.map((p, i) => ({
    ...p,
    inside: places.some((o, j) => j !== i && covers(o, p) && (j < i || !covers(p, o)))
  }))
}
