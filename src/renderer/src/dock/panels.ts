// Panel registry, preset layouts, repair and comparison of dockview layouts. No DOM.
import type { SerializedDockview } from 'dockview-react'
import { parseStored, resolveLayout } from '../layout'
import {
  fitTemplate,
  MIN,
  minHeightOf,
  type Group,
  type Node,
  type Orientation,
  type Slot,
  type TemplateId
} from './templates'

export type PanelId =
  'program' | 'decks' | 'strip' | 'up-next' | 'deck-settings' | 'notes' | 'audio'

export const PANELS: readonly { id: PanelId; title: string; locked: boolean }[] = [
  { id: 'program', title: 'Program', locked: true },
  { id: 'decks', title: 'Decks', locked: false },
  { id: 'strip', title: 'Slide strip', locked: false },
  { id: 'up-next', title: 'Info', locked: false },
  { id: 'deck-settings', title: 'Deck settings', locked: false },
  { id: 'notes', title: 'Notes', locked: false },
  { id: 'audio', title: 'Audio', locked: false }
]

export type PresetId = 'default' | 'audio'

/** A preset is a template and the panels of each of its slots (the first one is on top). */
export const PRESETS: readonly {
  id: PresetId
  name: 'Default' | 'Audio'
  template: TemplateId
  slots: Partial<Record<Slot, PanelId[]>>
}[] = [
  {
    id: 'default',
    name: 'Default',
    template: 'T3',
    slots: {
      left: ['decks'],
      center: ['program'],
      strip: ['strip'],
      'right-top': ['up-next'],
      'right-bottom': ['deck-settings', 'notes', 'audio']
    }
  },
  {
    id: 'audio',
    name: 'Audio',
    template: 'T2',
    slots: {
      left: ['decks', 'up-next', 'deck-settings', 'notes'],
      center: ['program'],
      strip: ['strip'],
      right: ['audio']
    }
  }
]

export interface Sizes {
  left: number
  right: number
  strip: number
}

type Tab = 'deck-settings' | 'notes' | 'audio'

/** Height of a group's tab bar (--h-sm in dock.css). */
export const TAB_BAR = 32

type GridRoot = SerializedDockview['grid']['root']
type PopoutGroup = NonNullable<SerializedDockview['popoutGroups']>[number]

// Panel state always comes from the registry: a stored one may be old or corrupt.
export function panelState(id: PanelId): SerializedDockview['panels'][string] {
  const { title } = PANELS.find((p) => p.id === id)!
  return {
    id,
    contentComponent: id,
    title,
    renderer: 'always',
    // A panel's minimum wins over its group's: these are the docking minimums.
    minimumWidth: id === 'program' ? MIN.program : MIN.side,
    minimumHeight: minHeightOf([id])
  }
}

export function presetLayout(
  id: PresetId,
  width: number,
  height: number,
  opts: { sizes?: Sizes; activeTab?: Tab } = {}
): SerializedDockview {
  const sizes = opts.sizes ?? legacySizes(null, width, height)
  const { slots } = PRESETS.find((p) => p.id === id)!

  const leaf = (size: number, slot: Slot): Node => {
    const views: string[] = slots[slot]!
    const tab = opts.activeTab
    const data: Group = {
      // Not a number: dockview numbers its own (and its temporary) groups.
      id: `g-${views[0]}`,
      views,
      activeView: tab && views.includes(tab) ? tab : views[0]
    }
    if (slot === 'center') {
      data.locked = true
      data.hideHeader = true
    }
    return { type: 'leaf', data, size }
  }
  const column = (size: number, ...data: Node[]): Node => ({ type: 'branch', data, size })
  // `strip` is the height of the slide strip itself, under its tab bar.
  const stage = (size: number, strip: number): Node =>
    column(size, leaf(height - strip - TAB_BAR, 'center'), leaf(strip + TAB_BAR, 'strip'))

  let columns: Node[]
  if (id === 'default') {
    const { left, right, strip } = sizes
    // Tall enough for the Up next card (16:9 of the column minus 40 px of side padding) plus
    // 224 px: the group's tab bar (32) and what sits under the card (deck buttons and paddings),
    // measured at 640 px high, where less clipped the buttons.
    const card = Math.round(((right - 40) * 9) / 16)
    const upper = Math.max(120, Math.min(224 + card, height - 200))
    columns = [
      leaf(left, 'left'),
      stage(width - left - right, strip),
      column(right, leaf(upper, 'right-top'), leaf(height - upper, 'right-bottom'))
    ]
  } else {
    const mixer = width < 1280 ? 360 : 420
    columns = [leaf(256, 'left'), stage(width - 256 - mixer, 176), leaf(mixer, 'right')]
  }

  return {
    grid: {
      root: { type: 'branch', data: columns, size: height } as unknown as GridRoot,
      width,
      height,
      orientation: 'HORIZONTAL' as Orientation
    },
    panels: Object.fromEntries(PANELS.map((p) => [p.id, panelState(p.id)])),
    activeGroup: 'g-program'
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isGroup = (v: unknown): v is Group =>
  isObject(v) && typeof v.id === 'string' && Array.isArray(v.views)

function isNode(v: unknown): v is Node {
  if (!isObject(v) || typeof v.size !== 'number') return false
  if (v.type === 'leaf') return isGroup(v.data)
  return v.type === 'branch' && Array.isArray(v.data) && v.data.every(isNode)
}

const isGrid = (v: unknown): v is { root: Node & { type: 'branch' } } & Record<string, unknown> =>
  isObject(v) &&
  typeof v.width === 'number' &&
  typeof v.height === 'number' &&
  (v.orientation === 'HORIZONTAL' || v.orientation === 'VERTICAL') &&
  isNode(v.root) &&
  v.root.type === 'branch'

const groupsOf = (node: Node): Group[] =>
  node.type === 'leaf' ? [node.data] : node.data.flatMap(groupsOf)

type Repaired =
  | { ok: true; layout: SerializedDockview }
  | { ok: false; reason: 'bad-shape' | 'no-program' | 'program-in-popout' }

// Never throws: absurdly deep input overflows the stack.
export function repairLayout(json: unknown): Repaired {
  try {
    return repair(json)
  } catch {
    return { ok: false, reason: 'bad-shape' }
  }
}

function repair(json: unknown): Repaired {
  if (!isObject(json) || !isGrid(json.grid) || !isObject(json.panels)) {
    return { ok: false, reason: 'bad-shape' }
  }
  const source = json.panels
  const known = new Set<string>(
    PANELS.filter((p) => isObject(source[p.id])).map((p) => p.id as string)
  )
  const placed = new Set<string>()
  // Groups that pop-outs return to: dockview keeps them in the grid, empty and hidden.
  const homes = new Set<string>()

  const group = (g: Group): Group | null => {
    const views = g.views.filter((v) => known.has(v) && !placed.has(v))
    views.forEach((v) => placed.add(v))
    if (!views.length && !homes.has(g.id)) return null
    const out: Group = { ...g, views }
    // Junk in it makes dockview's fromJSON throw after it removed every panel; panels carry the tabs.
    delete out.tabGroups
    if (!views.length) delete out.activeView
    else if (!views.includes(out.activeView as string)) out.activeView = views[0]
    if (views.includes('program')) {
      // Never behind another tab.
      out.activeView = 'program'
      out.locked = true
      out.hideHeader = true
    }
    return out
  }
  const prune = (node: Node): Node | null => {
    if (node.type === 'leaf') {
      const data = group(node.data)
      return data && { ...node, data }
    }
    const data = node.data.map(prune).filter((n) => n !== null)
    return data.length ? { ...node, data } : null
  }

  const popouts: Record<string, unknown>[] = []
  for (const p of Array.isArray(json.popoutGroups) ? json.popoutGroups : []) {
    if (!isObject(p)) continue
    const inside = isGrid(p.grid) ? groupsOf(p.grid.root) : isGroup(p.data) ? [p.data] : []
    if (inside.some((g) => g.views.includes('program'))) {
      return { ok: false, reason: 'program-in-popout' }
    }
    let next: Record<string, unknown> | null = null
    if (isGrid(p.grid)) {
      const root = prune(p.grid.root)
      const grid: Record<string, unknown> = { ...p.grid, root }
      delete grid.maximizedNode
      if (root) next = { ...p, grid }
    } else if (isGroup(p.data)) {
      const data = group(p.data)
      if (data) next = { ...p, data }
    }
    if (!next) continue
    popouts.push(next)
    if (typeof p.gridReferenceGroup === 'string') homes.add(p.gridReferenceGroup)
  }

  const root = prune(json.grid.root)
  if (!root || !groupsOf(root).some((g) => g.views.includes('program'))) {
    return { ok: false, reason: 'no-program' }
  }

  // Program's header is hidden, so a tab sharing its group could not be reached: each goes to
  // its default place, or to the first other group; with no other group it is closed.
  const all = groupsOf(root)
  const home = all.find((g) => g.views.includes('program'))!
  const others = all.filter((g) => g !== home)
  for (const id of home.views.filter((v) => v !== 'program')) {
    const open = new Set(all.flatMap((g) => g.views).filter((v) => v !== id) as PanelId[])
    const { referencePanel } = placementFor(id as PanelId, open)
    const target = others.find((g) => g.views.includes(referencePanel)) ?? others[0]
    if (target) target.views.push(id)
    else placed.delete(id)
  }
  home.views = ['program']

  // Never hidden: neither Program's group nor a branch above it.
  const reveal = (node: Node): boolean => {
    const found =
      node.type === 'leaf'
        ? node.data.views.includes('program')
        : node.data.map(reveal).includes(true)
    if (found) delete node.visible
    return found
  }
  reveal(root)

  const panels = Object.fromEntries(
    Object.keys(source)
      .filter((id) => placed.has(id))
      .map((id) => [id, panelState(id as PanelId)])
  )
  // A maximized group can cover Program, and a stale location makes fromJSON throw.
  const grid: Record<string, unknown> = { ...json.grid, root }
  delete grid.maximizedNode

  const layout: Record<string, unknown> = { ...json, grid, panels }
  delete layout.floatingGroups
  delete layout.edgeGroups
  if (popouts.length) layout.popoutGroups = popouts
  else delete layout.popoutGroups
  // Stored and saved layouts from before the templates come back as the closest one.
  return { ok: true, layout: fitTemplate(layout as unknown as SerializedDockview) }
}

type Direction = 'left' | 'right' | 'above' | 'below' | 'within'
type Place = [PanelId, Direction]

// Where a closed panel reopens, following the default preset: the first open reference wins.
const PLACES: Record<PanelId, Place[]> = {
  program: [['strip', 'above']],
  decks: [['program', 'left']],
  strip: [['program', 'below']],
  'up-next': [
    ['deck-settings', 'above'],
    ['notes', 'above'],
    ['audio', 'above']
  ],
  'deck-settings': [
    ['notes', 'within'],
    ['audio', 'within'],
    ['up-next', 'below']
  ],
  notes: [
    ['deck-settings', 'within'],
    ['audio', 'within'],
    ['up-next', 'below']
  ],
  audio: [
    ['deck-settings', 'within'],
    ['notes', 'within'],
    ['up-next', 'below']
  ]
}

export function placementFor(
  id: PanelId,
  open: ReadonlySet<PanelId>
): { referencePanel: PanelId; direction: Direction } {
  const [referencePanel, direction] = PLACES[id].find(([ref]) => open.has(ref)) ?? [
    'program',
    'right'
  ]
  return { referencePanel, direction }
}

export interface Signature {
  shape: string
  sizes: number[]
  popouts: number[]
}

export function signature(layout: SerializedDockview): Signature {
  const sizes: number[] = []
  const walk = (node: Node): unknown => {
    if (node.type === 'leaf') return node.data.views
    const total = node.data.reduce((sum, child) => sum + child.size, 0)
    return node.data.map((child) => {
      sizes.push(total ? child.size / total : 0)
      return walk(child)
    })
  }
  const tree = (grid: { root: unknown; orientation: string }): unknown => [
    grid.orientation,
    walk(grid.root as Node)
  ]
  const popoutGroups: PopoutGroup[] = layout.popoutGroups ?? []
  const shape = JSON.stringify([
    tree(layout.grid),
    popoutGroups.map((p) => (p.grid ? tree(p.grid) : p.data?.views))
  ])
  const popouts = popoutGroups.flatMap(({ position: at }) =>
    at
      ? Object.entries(at)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([, value]) => value as number)
      : []
  )
  return { shape, sizes, popouts }
}

export function sameLayout(a: Signature, b: Signature): boolean {
  const near = (x: number[], y: number[], by: number): boolean =>
    x.length === y.length && x.every((v, i) => Math.abs(v - y[i]) <= by)
  return a.shape === b.shape && near(a.sizes, b.sizes, 0.01) && near(a.popouts, b.popouts, 8)
}

/** True when both sets name the exact same panel ids. */
export function sameIds(a: ReadonlySet<PanelId>, b: ReadonlySet<PanelId>): boolean {
  if (a.size !== b.size) return false
  for (const id of a) if (!b.has(id)) return false
  return true
}

export function legacySizes(stored: string | null, width: number, height: number): Sizes {
  return resolveLayout(parseStored(stored), width, height)
}

export function legacyActiveTab(value: string | null): Tab {
  if (value === 'info') return 'notes'
  return value === 'audio' ? 'audio' : 'deck-settings'
}
