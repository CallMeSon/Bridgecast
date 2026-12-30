// The only shapes the console's dock may take (owner's rules, 2026-12-11). The Program in the
// centre, a side column on its left and/or right with one or two cells each, and one bottom row at
// most, under the Program or full width. A side or bottom row without panels is removed and the
// Program takes its room. Pop-out windows are not part of the shape. No DOM.
import type { SerializedDockview } from 'dockview-react'

export interface Group {
  id: string
  views: string[]
  activeView?: string
  // true: no tabs on it, drops beside it still reach the veto.
  locked?: boolean | 'no-drop-target'
  // Program's group has no tab header (ruling R6): the monitor gets the 32 px back.
  hideHeader?: boolean
  tabGroups?: unknown
}

export type Node =
  | { type: 'leaf'; data: Group; size: number; visible?: boolean }
  | { type: 'branch'; data: Node[]; size: number; visible?: boolean }

export type Orientation = SerializedDockview['grid']['orientation']

export type Timeline = 'under' | 'full'

export type Slot =
  | 'left'
  | 'left-top'
  | 'left-bottom'
  | 'center'
  | 'strip'
  | 'bottom'
  | 'right'
  | 'right-top'
  | 'right-bottom'

export type TemplateId = 'T1' | 'T2' | 'T3' | 'T4'

/**
 * The owner's four templates. Each also comes with one side only (Program + left, Program +
 * right), and a side may hold one cell where the other holds two.
 */
export const TEMPLATES: Record<TemplateId, { slots: readonly Slot[] }> = {
  T1: { slots: ['left', 'center', 'right', 'bottom'] },
  T2: { slots: ['left', 'center', 'strip', 'right'] },
  T3: { slots: ['left-top', 'left-bottom', 'center', 'strip', 'right-top', 'right-bottom'] },
  T4: { slots: ['left', 'center', 'right'] }
}

/** Smallest sizes in px that keep each dock's content readable; resizing stops there. */
/** `strip`: tab bar, one thumbnail wide enough for its number and chip, and the scrollbar. */
/** `programHeight`: the Program's header, status line and whole transport row stay on screen. */
export const MIN = {
  side: 240,
  program: 480,
  programHeight: 230,
  bottom: 120,
  strip: 140
} as const

/** A cell that holds the Slide strip keeps the strip's minimum, whichever tab is on top. */
export const minHeightOf = (ids: readonly string[]): number =>
  ids.includes('program') ? MIN.programHeight : ids.includes('strip') ? MIN.strip : MIN.bottom

/** T4's side widths as a share of the dock (a stored three-equal-columns layout comes back so). */
const T4_SIDE = 0.2

export type Side = 'left' | 'right'
export type Zone = Side | 'stage' | 'timeline'

/** One visible cell as fractions of the dock. */
export interface SlotRect {
  groupId: string
  views: string[]
  x: number
  y: number
  w: number
  h: number
}

const EPS = 0.005

const gridOf = (layout: SerializedDockview): { root: Node; orientation: string } =>
  layout.grid as unknown as { root: Node; orientation: string }

export function slotRects(layout: SerializedDockview): SlotRect[] {
  const out: SlotRect[] = []
  const walk = (node: Node, across: boolean, x: number, y: number, w: number, h: number): void => {
    if (node.type === 'leaf') {
      out.push({ groupId: node.data.id, views: node.data.views, x, y, w, h })
      return
    }
    const shown = node.data.filter((n) => n.visible !== false)
    const total = shown.reduce((sum, n) => sum + n.size, 0)
    let at = 0
    for (const child of shown) {
      const part = total ? child.size / total : 1 / shown.length
      if (across) walk(child, !across, x + at * w, y, part * w, h)
      else walk(child, !across, x, y + at * h, w, part * h)
      at += part
    }
  }
  const { root, orientation } = gridOf(layout)
  walk(root, orientation === 'HORIZONTAL', 0, 0, 1, 1)
  return out
}

export function zoneOf(r: SlotRect, stage: SlotRect): Zone {
  if (r === stage) return 'stage'
  if (r.x < stage.x + stage.w - EPS && r.x + r.w > stage.x + EPS) return 'timeline'
  return r.x + r.w / 2 < stage.x + stage.w / 2 ? 'left' : 'right'
}

export const stageOf = (rects: SlotRect[]): SlotRect | undefined =>
  rects.find((r) => r.views.includes('program'))

const isFull = (r: SlotRect, stage: SlotRect): boolean =>
  r.x < stage.x - EPS || r.x + r.w > stage.x + stage.w + EPS

export function timelineOf(layout: SerializedDockview): Timeline | null {
  const rects = slotRects(layout)
  const stage = stageOf(rects)
  const found = stage && rects.find((r) => zoneOf(r, stage) === 'timeline')
  return found ? (isFull(found, stage) ? 'full' : 'under') : null
}

// The tree without what is hidden; a branch with one child is that child.
function visible(node: Node): Node | null {
  if (node.visible === false) return null
  if (node.type === 'leaf') return node
  const data = node.data.map(visible).filter((n) => n !== null)
  if (data.length === 0) return null
  return data.length === 1 ? data[0] : { ...node, data }
}

const isProgram = (n: Node): boolean => n.type === 'leaf' && n.data.views.includes('program')

const isCell = (n: Node): boolean => n.type === 'leaf' && !isProgram(n) && n.data.views.length > 0

// An empty side cell is no cell: its side or row goes.
const isSide = (n: Node): boolean =>
  n.type === 'leaf' ? isCell(n) : n.data.length === 2 && n.data.every(isCell)

const shownChildren = (n: Node): Node[] =>
  n.type === 'branch' ? n.data.map(visible).filter((c) => c !== null) : [n]

const isStage = (c: Node): boolean =>
  isProgram(c) ||
  (c.type === 'branch' && c.data.length === 2 && isProgram(c.data[0]) && isCell(c.data[1]))

// The Program, with at most one side column on each of its sides.
function isRow(list: Node[], center: (n: Node) => boolean): boolean {
  const at = list.findIndex(center)
  return at >= 0 && at <= 1 && list.length - at <= 2 && list.every((n, i) => i === at || isSide(n))
}

export function fitsTemplate(layout: SerializedDockview): boolean {
  const { root, orientation } = gridOf(layout)
  if (root.type !== 'branch') return false
  const shown = shownChildren(root)
  if (orientation === 'VERTICAL') {
    const [row, bottom, ...rest] = shown
    if (!row || rest.length > 0) return false
    // A bottom row and a cell under the Program would be two timelines.
    return bottom
      ? isCell(bottom) && isRow(shownChildren(row), isProgram)
      : isRow(shownChildren(row), isStage)
  }
  return isRow(shown, isStage)
}

/** A stored layout with three equal columns (the old T5): the Program is no wider than a side. */
function isEqualColumns(layout: SerializedDockview): boolean {
  const rects = slotRects(layout)
  const stage = stageOf(rects)
  if (!stage || timelineOf(layout)) return false
  const sides = rects.filter((r) => r !== stage)
  return (
    sides.some((r) => zoneOf(r, stage) === 'left') &&
    sides.some((r) => zoneOf(r, stage) === 'right') &&
    sides.every((r) => r.w >= stage.w - EPS)
  )
}

interface Cell {
  group: Group
  rect: SlotRect
}

function leaves(node: Node): { group: Group; hidden: boolean }[] {
  const walk = (n: Node, hidden: boolean): { group: Group; hidden: boolean }[] => {
    const off = hidden || n.visible === false
    return n.type === 'leaf'
      ? [{ group: n.data, hidden: off }]
      : n.data.flatMap((c) => walk(c, off))
  }
  return walk(node, false)
}

const leaf = (data: Group, size: number): Node => ({ type: 'leaf', data, size })
const branch = (data: Node[], size: number): Node => ({ type: 'branch', data, size })

// Tabs of `more` join `into`; the first group keeps its id and active tab.
function merge(into: Cell, more: Cell): Cell {
  const views = [...into.group.views, ...more.group.views]
  const activeView = into.group.activeView ?? more.group.activeView
  return {
    group: { ...into.group, views, ...(activeView && { activeView }) },
    rect: into.rect
  }
}

/** The closest template to a layout: each cell goes by where it sits next to the Program. */
function build(layout: SerializedDockview, to?: Timeline, t4 = false): SerializedDockview {
  const rects = slotRects(layout)
  const stage = stageOf(rects)
  if (!stage) return layout
  const { width: W, height: H } = layout.grid
  const all = leaves(gridOf(layout).root)
  const groups = new Map(all.map((l) => [l.group.id, l.group]))
  const cells: Record<Side | 'timeline', Cell[]> = { left: [], right: [], timeline: [] }
  for (const rect of rects) {
    const zone = zoneOf(rect, stage)
    const group = groups.get(rect.groupId)!
    if (zone !== 'stage' && group.views.length) cells[zone].push({ group, rect })
  }
  const order = (a: Cell, b: Cell): number => a.rect.y - b.rect.y || a.rect.x - b.rect.x
  for (const list of Object.values(cells)) list.sort(order)

  // The empty homes of pop-out windows: kept on their side of the Program, hidden.
  const at = all.findIndex((l) => l.group.id === stage.groupId)
  const homes = (side: Side): Node[] =>
    all
      .filter((l, i) => l.hidden && (side === 'left' ? i < at : i > at))
      .map((l) => ({ ...(leaf(l.group, 0) as Node & { type: 'leaf' }), visible: false }))

  const timeline = cells.timeline.length ? cells.timeline.reduce(merge) : null
  const position = to ?? (cells.timeline.some((c) => isFull(c.rect, stage)) ? 'full' : 'under')

  const widthOf = (side: Side): number =>
    cells[side].length ? Math.round(Math.max(...cells[side].map((c) => c.rect.w)) * W) : 0
  let left = widthOf('left')
  let right = widthOf('right')
  if (t4) {
    left = left && Math.round(W * T4_SIDE)
    right = right && Math.round(W * T4_SIDE)
  }
  // The Program keeps its room.
  const room = Math.max(0, W - MIN.program)
  if (left + right > room && room > 0) {
    const scale = room / (left + right)
    left = Math.round(left * scale)
    right = Math.round(right * scale)
  }

  const bottom = timeline
    ? Math.max(
        minHeightOf(timeline.group.views),
        Math.min(Math.round(timeline.rect.h * H), Math.round(H / 2))
      )
    : 0
  const columnHeight = position === 'full' ? H - bottom : H

  // null: the side has no column (its pop-out homes stay, hidden).
  const column = (side: Side, size: number): Node | null => {
    let list = cells[side]
    if (list.length > 2) list = [list[0], list.slice(1).reduce(merge)]
    const hidden = homes(side)
    if (!list.length) {
      if (!hidden.length) return null
      return hidden.length === 1
        ? { ...hidden[0], size }
        : { ...branch(hidden, size), visible: false }
    }
    if (list.length < 2 && !hidden.length) return leaf(list[0].group, size)
    const total = list.reduce((sum, c) => sum + c.rect.h, 0)
    const shown = list.map((c) => leaf(c.group, Math.round((c.rect.h / total) * columnHeight)))
    return branch([...shown, ...hidden], size)
  }

  const program = groups.get(stage.groupId)!
  const center = W - left - right
  const under = timeline && position === 'under'
  const row = [
    column('left', left),
    under
      ? branch([leaf(program, H - bottom), leaf(timeline.group, bottom)], center)
      : leaf(program, center),
    column('right', right)
  ].filter((n) => n !== null)
  const full = timeline && position === 'full'
  const root = full
    ? branch([branch(row, H - bottom), leaf(timeline.group, bottom)], W)
    : branch(row, H)
  return {
    ...layout,
    grid: {
      ...layout.grid,
      root: root as unknown as SerializedDockview['grid']['root'],
      orientation: (full ? 'VERTICAL' : 'HORIZONTAL') as Orientation
    }
  }
}

/** The same object when the layout already is a template; three equal columns come back as T4. */
export function fitTemplate(layout: SerializedDockview): SerializedDockview {
  const t4 = isEqualColumns(layout)
  return fitsTemplate(layout) && !t4 ? layout : build(layout, undefined, t4)
}

/** Moves the timeline under the Program or to the bottom row; nothing without a timeline. */
export function setTimeline(layout: SerializedDockview, to: Timeline): SerializedDockview {
  const now = timelineOf(layout)
  return now === null || now === to ? layout : build(layout, to)
}

export interface Drop {
  sourceGroupId: string
  /** null: the whole group is dragged. */
  panelId: string | null
  kind: 'tab' | 'header_space' | 'content' | 'edge'
  position: 'top' | 'bottom' | 'left' | 'right' | 'center'
  targetGroupId?: string
}

/**
 * What a drop does. null: refused, no drop target. 'native': dockview's own drop already gives a
 * template. Otherwise the dropped panels join the bottom row `join` as tabs (none: it is the bottom
 * row itself) and the bottom row moves to `timeline`.
 */
export type DropPlan = null | 'native' | { join?: string; timeline: Timeline }

export function dropPlan(layout: SerializedDockview, drop: Drop): DropPlan {
  const rects = slotRects(layout)
  const stage = stageOf(rects)
  if (!stage) return null
  const source = rects.find((r) => r.groupId === drop.sourceGroupId)
  if (source === stage) return null
  const vanishes = !!source && (drop.panelId === null || source.views.length === 1)
  const stays = rects.filter((r) => !(vanishes && r === source))
  const count = (zone: Zone): number => stays.filter((r) => zoneOf(r, stage) === zone).length
  const timeline = stays.find((r) => zoneOf(r, stage) === 'timeline')
  // Where the bottom row sits now, the dragged one included.
  const now = timelineOf(layout)
  // No other bottom row: dockview's drop makes it (or moves the dragged one) as it should.
  const toBottom = (to: Timeline): DropPlan =>
    timeline ? { join: timeline.groupId, timeline: to } : 'native'
  // A narrow dock takes no right column beside a left one: its panels would join the left at once.
  const merges = (side: Side): boolean =>
    side === 'right' && layout.grid.width < NARROW_WIDTH && count('left') > 0
  const newSide = (side: Side, edge: boolean): DropPlan =>
    // A window edge spans a full-width bottom row, a Program edge splits the Program's column.
    count(side) === 0 && !merges(side) && now !== (edge ? 'full' : 'under') ? 'native' : null

  if (drop.kind === 'edge') {
    if (drop.position === 'bottom') return toBottom('full')
    if (drop.position === 'left' || drop.position === 'right') return newSide(drop.position, true)
    return null
  }
  const target = rects.find((r) => r.groupId === drop.targetGroupId)
  if (!target) return null
  const onTab = drop.kind !== 'content' || drop.position === 'center'
  const zone = zoneOf(target, stage)
  if (zone === 'stage') {
    if (onTab || drop.position === 'top') return null
    if (drop.position === 'bottom') return toBottom('under')
    return newSide(drop.position as Side, false)
  }
  if (onTab) return 'native'
  if (zone === 'timeline' || drop.position === 'left' || drop.position === 'right') return null
  // Splitting the group that is leaving would put the panel nowhere new.
  if (vanishes && target === source) return null
  return count(zone) < 2 ? 'native' : null
}

/** The first cell of each side column, with the column's width in px. */
export function sideColumns(
  layout: SerializedDockview
): Partial<Record<Side, { group: string; width: number }>> {
  const rects = slotRects(layout)
  const stage = stageOf(rects)
  const out: Partial<Record<Side, { group: string; width: number }>> = {}
  if (!stage) return out
  for (const side of ['left', 'right'] as const) {
    const column = rects.filter((r) => zoneOf(r, stage) === side && r.views.length)
    if (!column.length) continue
    const width = Math.round(Math.max(...column.map((r) => r.w)) * layout.grid.width)
    out[side] = { group: column[0].groupId, width }
  }
  return out
}

/**
 * A second bottom row, or a row above the Program, which only a returning pop-out can make (its
 * hidden home is no row while it is out): its panels, and the cell they join as tabs, the bottom
 * row or else a side cell. No `into`: there is neither, and they go under the Program.
 */
export function timelineStrays(layout: SerializedDockview): { panel: string; into?: string }[] {
  const rects = slotRects(layout)
  const stage = stageOf(rects)
  if (!stage) return []
  const rows = rects.filter((r) => zoneOf(r, stage) === 'timeline' && r.views.length)
  const under = rows.filter((r) => r.y > stage.y)
  const keep = under.find((r) => isFull(r, stage)) ?? under[0]
  const into = keep ?? rects.find((r) => r !== stage && !rows.includes(r) && r.views.length)
  return rows
    .filter((r) => r !== keep)
    .flatMap((r) => r.views.map((panel) => ({ panel, into: into?.groupId })))
}

/**
 * A second column on one side, which only a returning pop-out can make: its panels, and the cell of
 * the column next to the Program that they join as tabs.
 */
export function columnStrays(layout: SerializedDockview): { panel: string; into: string }[] {
  const rects = slotRects(layout)
  const stage = stageOf(rects)
  if (!stage) return []
  return (['left', 'right'] as const).flatMap((side) => {
    const cells = rects.filter((r) => zoneOf(r, stage) === side && r.views.length)
    const inner = (r: SlotRect): number => (side === 'left' ? -(r.x + r.w) : r.x)
    const nearest = Math.min(...cells.map(inner))
    const next = cells.find((r) => inner(r) - nearest < EPS)
    return cells
      .filter((r) => inner(r) - nearest >= EPS)
      .flatMap((r) => r.views.map((panel) => ({ panel, into: next!.groupId })))
  })
}

/**
 * The Program's own column keeps a hidden cell (the home of a popped-out bottom row): a split
 * beside the Program would land inside that column, so a new side column comes from the window edge.
 */
export function homeUnderProgram(layout: SerializedDockview): boolean {
  const walk = (node: Node, across: boolean): boolean =>
    node.type === 'branch' &&
    ((!across && node.data.some(isProgram) && node.data.some((c) => c.visible === false)) ||
      node.data.some((c) => walk(c, !across)))
  const { root, orientation } = gridOf(layout)
  return walk(root, orientation === 'HORIZONTAL')
}

/** Where a panel sat: its side and row, or the bottom row, with its size in px. */
export type Place =
  | { zone: Side; row: number; rows: number; width: number; height: number }
  | { zone: 'timeline'; timeline: Timeline; height: number }

export function placesOf(layout: SerializedDockview): Record<string, Place> {
  const rects = slotRects(layout)
  const stage = stageOf(rects)
  const out: Record<string, Place> = {}
  if (!stage) return out
  const { width: W, height: H } = layout.grid
  const timeline = timelineOf(layout)
  for (const side of ['left', 'right'] as const) {
    const column = rects
      .filter((r) => zoneOf(r, stage) === side && r.views.length)
      .sort((a, b) => a.y - b.y)
    column.forEach((r, row) => {
      const place: Place = {
        zone: side,
        row,
        rows: column.length,
        width: Math.round(r.w * W),
        height: Math.round(r.h * H)
      }
      r.views.forEach((v) => (out[v] = place))
    })
  }
  for (const r of rects) {
    if (timeline && zoneOf(r, stage) === 'timeline') {
      r.views.forEach((v) => (out[v] = { zone: 'timeline', timeline, height: Math.round(r.h * H) }))
    }
  }
  return out
}

export const SIDE_WIDTH = 288

/** Default places: Decks on the left, the Slide strip under the Program, the rest on the right. */
export function defaultPlace(id: string): Place {
  if (id === 'strip') return { zone: 'timeline', timeline: 'under', height: 200 }
  return { zone: id === 'decks' ? 'left' : 'right', row: 0, rows: 1, width: SIDE_WIDTH, height: 0 }
}

/**
 * Where a closed panel reopens: its own cell when it is still there, else a new cell or column on
 * the same side. No `group`: at the window's edge. null when there is no Program.
 */
export function reopenAt(
  layout: SerializedDockview,
  place: Place
): {
  group?: string
  direction: 'within' | 'above' | 'below' | Side
  width?: number
  height?: number
} | null {
  const rects = slotRects(layout)
  const stage = stageOf(rects)
  if (!stage) return null
  const now = timelineOf(layout)
  if (place.zone === 'timeline') {
    const timeline = rects.find((r) => zoneOf(r, stage) === 'timeline')
    if (timeline) return { group: timeline.groupId, direction: 'within' }
    return place.timeline === 'full'
      ? { direction: 'below', height: place.height }
      : { group: stage.groupId, direction: 'below', height: place.height }
  }
  const column = rects
    .filter((r) => zoneOf(r, stage) === place.zone && r.views.length)
    .sort((a, b) => a.y - b.y)
  if (!column.length) {
    // A Program edge would split the Program's column; a window edge would span a full bottom row.
    return now === 'under' || (now === null && homeUnderProgram(layout))
      ? { direction: place.zone, width: place.width }
      : { group: stage.groupId, direction: place.zone, width: place.width }
  }
  if (place.rows === 2 && column.length === 1) {
    return {
      group: column[0].groupId,
      direction: place.row === 0 ? 'above' : 'below',
      height: place.height
    }
  }
  return { group: column[Math.min(place.row, column.length - 1)].groupId, direction: 'within' }
}

/** Below this dock width three columns no longer fit at their minimums. */
export const NARROW_WIDTH = MIN.side * 2 + MIN.program
// The right column comes back a little wider than it left, so a window at the edge does not flap.
const RESTORE_MARGIN = 40

/** The right column's panels, row by row, while they sit as tabs in the left column. */
export interface Merged {
  width: number
  rows: string[][]
}

const columnOf = (rects: SlotRect[], stage: SlotRect, side: Side): SlotRect[] =>
  rects.filter((r) => zoneOf(r, stage) === side && r.views.length).sort((a, b) => a.y - b.y)

/**
 * In a narrow dock the right column's panels join the left column as tabs, row by row (right-top
 * into left-top, right-bottom into left-bottom). null: nothing to merge.
 */
export function narrowMerge(
  layout: SerializedDockview
): { moves: { panel: string; into: string }[]; merged: Merged } | null {
  const W = layout.grid.width
  const rects = slotRects(layout)
  const stage = stageOf(rects)
  if (!stage || W >= NARROW_WIDTH) return null
  const left = columnOf(rects, stage, 'left')
  const right = columnOf(rects, stage, 'right')
  if (!left.length || !right.length) return null
  const moves = right.flatMap((r, i) =>
    r.views.map((panel) => ({ panel, into: left[Math.min(i, left.length - 1)].groupId }))
  )
  const width = Math.round(Math.max(...right.map((r) => r.w)) * W)
  return { moves, merged: { width, rows: right.map((r) => [...r.views]) } }
}

/** A merge on top of an earlier one: the newly merged panels move to their new row. */
export function joinMerged(was: Merged, more: Merged): Merged {
  const added = new Set(more.rows.flat())
  const rows = Array.from({ length: Math.max(was.rows.length, more.rows.length) }, (_, i) => [
    ...(was.rows[i] ?? []).filter((v) => !added.has(v)),
    ...(more.rows[i] ?? [])
  ])
  return { width: was.width, rows: rows.filter((r) => r.length) }
}

/**
 * Once the dock is wide again, the merged panels still in the left column go back to a right
 * column, row by row, at its old width. null: still narrow, keep the record. No rows: there is
 * nothing to put back (a right column came back another way, or the panels moved on).
 */
export function narrowRestore(layout: SerializedDockview, merged: Merged): Merged | null {
  const rects = slotRects(layout)
  const stage = stageOf(rects)
  if (!stage) return { width: merged.width, rows: [] }
  if (layout.grid.width < NARROW_WIDTH + RESTORE_MARGIN) return null
  if (columnOf(rects, stage, 'right').length) return { width: merged.width, rows: [] }
  const onLeft = new Set(columnOf(rects, stage, 'left').flatMap((r) => r.views))
  const rows = merged.rows.map((row) => row.filter((v) => onLeft.has(v))).filter((r) => r.length)
  return { width: merged.width, rows }
}
