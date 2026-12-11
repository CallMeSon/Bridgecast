// The only shapes the console's dock may take. Three columns: a side, the Program, a side. Each
// side has one or two cells (an empty side keeps a placeholder). One timeline at most, under the
// Program or as a full-width bottom row. Pop-out windows are not part of the shape. No DOM.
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

export type TemplateId = 'T1' | 'T2' | 'T3' | 'T4' | 'T5'

/** The owner's five templates. A side may also hold one cell where the other holds two. */
export const TEMPLATES: Record<TemplateId, { slots: readonly Slot[]; widths?: number[] }> = {
  T1: { slots: ['left', 'center', 'right', 'bottom'] },
  T2: { slots: ['left', 'center', 'strip', 'right'] },
  T3: { slots: ['left-top', 'left-bottom', 'center', 'strip', 'right-top', 'right-bottom'] },
  T4: { slots: ['left', 'center', 'right'], widths: [0.2, 0.6, 0.2] },
  T5: { slots: ['left', 'center', 'right'], widths: [1 / 3, 1 / 3, 1 / 3] }
}

type Side = 'left' | 'right'
type Zone = Side | 'stage' | 'timeline'

/** One visible cell as fractions of the dock. */
export interface SlotRect {
  groupId: string
  views: string[]
  x: number
  y: number
  w: number
  h: number
}

const PLACEHOLDER_WIDTH = 256
const MIN_HEIGHT = 120
const MIN_CENTER = 420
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

function zoneOf(r: SlotRect, stage: SlotRect): Zone {
  if (r === stage) return 'stage'
  if (r.x < stage.x + stage.w - EPS && r.x + r.w > stage.x + EPS) return 'timeline'
  return r.x + r.w / 2 < stage.x + stage.w / 2 ? 'left' : 'right'
}

const stageOf = (rects: SlotRect[]): SlotRect | undefined =>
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

const isSide = (n: Node): boolean =>
  n.type === 'leaf' ? !isProgram(n) : n.data.length === 2 && n.data.every(isCell)

export function fitsTemplate(layout: SerializedDockview): boolean {
  const { root, orientation } = gridOf(layout)
  if (root.type !== 'branch') return false
  const shown = root.data.map(visible).filter((n) => n !== null)
  const columns = (list: Node[], center: (n: Node) => boolean): boolean =>
    list.length === 3 && isSide(list[0]) && center(list[1]) && isSide(list[2])
  if (orientation === 'VERTICAL') {
    const [row, bottom, ...rest] = shown
    return (
      row?.type === 'branch' &&
      columns(
        row.data.map(visible).filter((n) => n !== null),
        isProgram
      ) &&
      (!bottom || isCell(bottom)) &&
      rest.length === 0
    )
  }
  return columns(
    shown,
    (c) =>
      isProgram(c) ||
      (c.type === 'branch' && c.data.length === 2 && isProgram(c.data[0]) && isCell(c.data[1]))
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
function build(layout: SerializedDockview, to?: Timeline): SerializedDockview {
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
    cells[side].length
      ? Math.round(Math.max(...cells[side].map((c) => c.rect.w)) * W)
      : PLACEHOLDER_WIDTH
  let left = widthOf('left')
  let right = widthOf('right')
  // The Program keeps its room.
  const room = Math.max(0, W - MIN_CENTER)
  if (left + right > room && room > 0) {
    const scale = room / (left + right)
    left = Math.round(left * scale)
    right = Math.round(right * scale)
  }

  const bottom = timeline
    ? Math.max(MIN_HEIGHT, Math.min(Math.round(timeline.rect.h * H), Math.round(H / 2)))
    : 0
  const columnHeight = position === 'full' ? H - bottom : H

  const column = (side: Side, size: number): Node => {
    let list = cells[side]
    if (list.length > 2) list = [list[0], list.slice(1).reduce(merge)]
    const hidden = homes(side)
    const only = list.length ? list[0].group : { id: `slot-${side}`, views: [] }
    if (list.length < 2 && !hidden.length) return leaf(only, size)
    const total = list.reduce((sum, c) => sum + c.rect.h, 0)
    const shown = list.length
      ? list.map((c) => leaf(c.group, Math.round((c.rect.h / total) * columnHeight)))
      : [leaf(only, columnHeight)]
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
  ]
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

/** The same object when the layout already is a template. */
export function fitTemplate(layout: SerializedDockview): SerializedDockview {
  return fitsTemplate(layout) ? layout : build(layout)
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

export function dropAllowed(layout: SerializedDockview, drop: Drop): boolean {
  const rects = slotRects(layout)
  const stage = stageOf(rects)
  if (!stage) return false
  const source = rects.find((r) => r.groupId === drop.sourceGroupId)
  if (source === stage) return false
  const vanishes = !!source && (drop.panelId === null || source.views.length === 1)
  const stays = rects.filter((r) => !(vanishes && r === source))
  const hasTimeline = stays.some((r) => zoneOf(r, stage) === 'timeline')
  if (drop.kind === 'edge') return drop.position === 'bottom' && !hasTimeline
  const target = rects.find((r) => r.groupId === drop.targetGroupId)
  if (!target) return false
  const onTab = drop.kind !== 'content' || drop.position === 'center'
  const zone = zoneOf(target, stage)
  if (zone === 'stage') return !onTab && drop.position === 'bottom' && !hasTimeline
  if (onTab) return true
  if (zone === 'timeline' || drop.position === 'left' || drop.position === 'right') return false
  // Splitting the group that is leaving would put the panel nowhere new.
  if (vanishes && target === source) return false
  return stays.filter((r) => zoneOf(r, stage) === zone).length < 2
}

/**
 * Where a closed panel reopens without leaving the templates. `place` is the preferred neighbour
 * (see placementFor); null when there is no Program.
 */
export function openPosition(
  layout: SerializedDockview,
  id: string,
  place: { referencePanel: string; direction: string }
): { group: string; direction: 'within' | 'above' | 'below' } | null {
  const rects = slotRects(layout)
  const stage = stageOf(rects)
  if (!stage) return null
  const inZone = (zone: Zone): SlotRect[] => rects.filter((r) => zoneOf(r, stage) === zone)
  const within = (r: SlotRect): { group: string; direction: 'within' } => ({
    group: r.groupId,
    direction: 'within'
  })
  if (id === 'strip') {
    const timeline = inZone('timeline')[0]
    return timeline ? within(timeline) : { group: stage.groupId, direction: 'below' }
  }
  const side = id === 'decks' ? 'left' : 'right'
  const near =
    id === 'decks' ? undefined : rects.find((r) => r.views.includes(place.referencePanel))
  if (near && near !== stage) {
    const zone = zoneOf(near, stage)
    const split = place.direction === 'above' || place.direction === 'below'
    if (split && zone !== 'timeline' && inZone(zone).length < 2) {
      return { group: near.groupId, direction: place.direction as 'above' | 'below' }
    }
    return within(near)
  }
  const column = inZone(side)
  return column.length ? within(column[column.length - 1]) : null
}
