import type { SerializedDockview } from 'dockview-react'
import { describe, expect, it } from 'vitest'
import {
  defaultPlace,
  dropPlan,
  fitsTemplate,
  fitTemplate,
  narrowMerge,
  narrowRestore,
  placesOf,
  reopenAt,
  setTimeline,
  slotRects,
  TEMPLATES,
  timelineOf,
  type Drop,
  type DropPlan,
  type Node,
  type TemplateId,
  MIN,
  minHeightOf,
  columnStrays,
  homeUnderProgram,
  joinMerged,
  sideColumns,
  timelineStrays
} from './templates'

const leaf = (id: string, size: number, ...views: string[]): Node => ({
  type: 'leaf',
  size,
  data: { id, views: views.length ? views : [id] }
})
const empty = (id: string, size: number): Node => ({
  type: 'leaf',
  size,
  data: { id, views: [] }
})
const branch = (size: number, ...data: Node[]): Node => ({ type: 'branch', size, data })
const grid = (
  orientation: 'HORIZONTAL' | 'VERTICAL',
  root: Node,
  width = 1440
): SerializedDockview =>
  ({
    grid: { root, orientation, width, height: 800 },
    panels: {}
  }) as unknown as SerializedDockview
const across = (...data: Node[]): SerializedDockview => grid('HORIZONTAL', branch(800, ...data))

const stage = (size = 800): Node => branch(size, leaf('program', 600), leaf('strip', 200))
const full = (...row: Node[]): SerializedDockview =>
  grid('VERTICAL', branch(1440, branch(600, ...row), leaf('strip', 200)))

const templates: Record<TemplateId, SerializedDockview> = {
  T1: full(leaf('decks', 288), leaf('program', 800), leaf('audio', 352)),
  T2: across(leaf('decks', 288), stage(), leaf('audio', 352)),
  T3: across(
    branch(288, leaf('decks', 400), leaf('notes', 400)),
    stage(),
    branch(352, leaf('up-next', 400), leaf('audio', 400))
  ),
  T4: across(leaf('decks', 288), leaf('program', 864), leaf('audio', 288))
}

const views = (l: SerializedDockview): string[][] => slotRects(l).map((r) => r.views)
const sorted = (l: SerializedDockview): string[] => views(l).flat().sort()

describe('templates', () => {
  for (const id of Object.keys(templates) as TemplateId[]) {
    it(`${id} is a template and stays as it is`, () => {
      const layout = templates[id]
      expect(fitsTemplate(layout)).toBe(true)
      expect(fitTemplate(layout)).toBe(layout)
      expect(slotRects(layout)).toHaveLength(TEMPLATES[id].slots.length)
    })
  }

  it('takes one side only, left or right, with or without a bottom row', () => {
    expect(fitsTemplate(across(leaf('decks', 288), stage(1152)))).toBe(true)
    expect(fitsTemplate(across(stage(1152), leaf('audio', 288)))).toBe(true)
    expect(fitsTemplate(across(leaf('decks', 288), leaf('program', 1152)))).toBe(true)
    expect(fitsTemplate(full(leaf('program', 1152), leaf('audio', 288)))).toBe(true)
    expect(fitsTemplate(across(leaf('program', 1440)))).toBe(true)
  })

  it('loads the old three equal columns as T4', () => {
    const t5 = across(leaf('decks', 480), leaf('program', 480), leaf('audio', 480))
    expect(fitsTemplate(t5)).toBe(true)
    const out = fitTemplate(t5)
    expect(views(out)).toEqual(views(templates.T4))
    expect(slotRects(out).map((r) => Math.round(r.w * 1440))).toEqual([288, 864, 288])
  })

  it('takes a one-cell side beside a two-cell side', () => {
    const mixed = across(
      leaf('decks', 288),
      stage(),
      branch(352, leaf('up-next', 400), leaf('audio', 400))
    )
    expect(fitsTemplate(mixed)).toBe(true)
  })
})

describe('refused shapes become the closest template', () => {
  const cases: Record<string, SerializedDockview> = {
    'a fourth column': across(
      leaf('decks', 200),
      leaf('notes', 200),
      stage(640),
      leaf('audio', 400)
    ),
    'a third cell in a side': across(
      branch(288, leaf('decks', 300), leaf('notes', 300), leaf('up-next', 200)),
      stage(),
      leaf('audio', 352)
    ),
    'a second bottom row': grid(
      'VERTICAL',
      branch(1440, branch(500, leaf('decks', 288), stage(), leaf('audio', 352)), leaf('notes', 300))
    ),
    'a row above the Program': grid(
      'VERTICAL',
      branch(1440, leaf('notes', 200), branch(600, leaf('decks', 288), leaf('program', 1152)))
    ),
    'two columns on one side': across(leaf('decks', 288), leaf('notes', 288), stage(864)),
    'a split inside the bottom row': grid(
      'VERTICAL',
      branch(
        1440,
        branch(600, leaf('decks', 288), leaf('program', 800), leaf('audio', 352)),
        branch(200, leaf('strip', 700), leaf('notes', 740))
      )
    )
  }
  for (const [name, layout] of Object.entries(cases)) {
    it(name, () => {
      expect(fitsTemplate(layout)).toBe(false)
      const out = fitTemplate(layout)
      expect(fitsTemplate(out)).toBe(true)
      expect(sorted(out)).toEqual(sorted(layout))
    })
  }

  it('removes a side without panels; the Program takes its width', () => {
    const layout = across(empty('9', 288), stage(864), leaf('audio', 288))
    const out = fitTemplate(layout)
    expect(views(out)).toEqual([['program'], ['strip'], ['audio']])
    expect(Math.round(slotRects(out)[0].w * 1440)).toBe(1152)
  })

  it('removes an empty cell; the other cell of its side takes the full height', () => {
    const layout = across(
      branch(288, empty('9', 400), leaf('decks', 400)),
      stage(),
      leaf('audio', 352)
    )
    const out = fitTemplate(layout)
    expect(views(out)).toEqual([['decks'], ['program'], ['strip'], ['audio']])
    expect(slotRects(out)[0].h).toBe(1)
  })

  it('keeps the hidden home of a pop-out', () => {
    const home: Node = { ...empty('9', 0), visible: false }
    const layout = across(leaf('decks', 200), leaf('notes', 200), stage(640), home)
    expect(JSON.stringify(fitTemplate(layout))).toContain('"id":"9"')
  })
})

describe('minimum heights', () => {
  it('a cell with the Slide strip keeps the strip minimum, alone or as a tab', () => {
    expect(minHeightOf(['strip'])).toBe(MIN.strip)
    expect(minHeightOf(['notes', 'strip'])).toBe(MIN.strip)
  })
  it('the Program keeps its transport row on screen', () => {
    expect(minHeightOf(['program'])).toBe(MIN.programHeight)
  })

  it('a narrow dock takes no right column beside a left one', () => {
    const layout = (width: number): SerializedDockview =>
      grid('HORIZONTAL', branch(800, leaf('decks', 240), leaf('program', width - 240)), width)
    const toRight = (width: number, panel: string): DropPlan =>
      dropPlan(layout(width), {
        sourceGroupId: panel === 'decks' ? 'decks' : 'gone',
        panelId: panel,
        kind: 'edge',
        position: 'right'
      })
    expect(toRight(1100, 'notes')).toBe('native')
    expect(toRight(900, 'notes')).toBeNull()
    // The only left panel moving across leaves nothing to merge into.
    expect(toRight(900, 'decks')).toBe('native')
  })

  it('other cells keep 120 px', () => {
    expect(minHeightOf(['notes', 'audio'])).toBe(120)
    expect(minHeightOf([])).toBe(120)
  })
})

describe('setTimeline', () => {
  it('moves the timeline between under the Program and the bottom row', () => {
    const wide = setTimeline(templates.T2, 'full')
    expect(timelineOf(wide)).toBe('full')
    expect(fitsTemplate(wide)).toBe(true)
    const under = setTimeline(wide, 'under')
    expect(timelineOf(under)).toBe('under')
    expect(views(under)).toEqual(views(templates.T2))
  })

  it('does nothing without a timeline', () => {
    expect(setTimeline(templates.T4, 'full')).toBe(templates.T4)
  })
})

describe('dropPlan', () => {
  const drop = (
    layout: SerializedDockview,
    from: string,
    to: string | undefined,
    position: Drop['position'],
    kind: Drop['kind'] = 'content',
    panelId: string | null = from
  ): DropPlan =>
    dropPlan(layout, { sourceGroupId: from, panelId, kind, position, targetGroupId: to })
  const { T1, T2, T3, T4 } = templates
  const leftOnly = across(leaf('decks', 288), stage(1152))
  const leftOnlyFull = full(leaf('decks', 288), leaf('program', 1152))

  it('stacks as tabs in any slot but the Program', () => {
    expect(drop(T2, 'decks', 'audio', 'center')).toBe('native')
    expect(drop(T2, 'decks', 'strip', 'center', 'tab')).toBe('native')
    expect(drop(T2, 'decks', 'program', 'center')).toBeNull()
  })

  it('splits a side only while it has one cell', () => {
    expect(drop(T2, 'decks', 'audio', 'bottom')).toBe('native')
    expect(drop(T2, 'decks', 'audio', 'top')).toBe('native')
    expect(drop(T3, 'strip', 'audio', 'bottom')).toBeNull()
    // Reordering the two cells of one side is no third cell.
    expect(drop(T3, 'up-next', 'audio', 'bottom')).toBe('native')
  })

  it('never makes a fourth column', () => {
    expect(drop(T2, 'decks', 'audio', 'left')).toBeNull()
    expect(drop(T2, 'decks', 'audio', 'right')).toBeNull()
    expect(drop(T2, 'notes', undefined, 'left', 'edge')).toBeNull()
    expect(drop(T2, 'notes', undefined, 'right', 'edge')).toBeNull()
    expect(drop(T4, 'notes', 'program', 'left')).toBeNull()
    expect(drop(T2, 'decks', undefined, 'top', 'edge')).toBeNull()
  })

  it('makes a missing side column, never splitting the Program', () => {
    // Bottom row under the Program: only the window edge.
    expect(drop(leftOnly, 'decks', undefined, 'right', 'edge', 'notes')).toBe('native')
    expect(drop(leftOnly, 'decks', 'program', 'right', 'content', 'notes')).toBeNull()
    // Full-width bottom row: only the Program's edge.
    expect(drop(leftOnlyFull, 'decks', 'program', 'right', 'content', 'notes')).toBe('native')
    expect(drop(leftOnlyFull, 'decks', undefined, 'right', 'edge', 'notes')).toBeNull()
    // The last panel of a side leaving it may start that side again.
    expect(drop(leftOnly, 'decks', undefined, 'left', 'edge')).toBe('native')
  })

  it('takes one bottom row, never above the Program', () => {
    expect(drop(T4, 'decks', undefined, 'bottom', 'edge')).toBe('native')
    expect(drop(T4, 'decks', 'program', 'bottom')).toBe('native')
    expect(drop(T4, 'decks', 'program', 'top')).toBeNull()
    expect(drop(T2, 'decks', 'strip', 'right')).toBeNull()
    expect(drop(T2, 'decks', 'strip', 'bottom')).toBeNull()
  })

  it('switches the bottom row by the edge it is dropped on', () => {
    // A panel at the window's bottom edge joins the bottom row, which goes full width.
    expect(drop(T2, 'decks', undefined, 'bottom', 'edge')).toEqual({
      join: 'strip',
      timeline: 'full'
    })
    expect(drop(T1, 'decks', 'program', 'bottom')).toEqual({ join: 'strip', timeline: 'under' })
    // The bottom row itself is dragged: dockview moves it.
    expect(drop(T2, 'strip', undefined, 'bottom', 'edge')).toBe('native')
    expect(drop(T1, 'strip', 'program', 'bottom')).toBe('native')
  })

  it('never moves the Program', () => {
    expect(drop(T2, 'program', 'audio', 'center')).toBeNull()
  })
})

describe('placesOf and reopenAt', () => {
  it('reopens a panel in its own cell while that cell is there', () => {
    const place = placesOf(templates.T3)['notes']
    expect(place).toEqual({ zone: 'left', row: 1, rows: 2, width: 288, height: 400 })
    expect(reopenAt(templates.T3, place)).toEqual({ group: 'notes', direction: 'within' })
  })

  it('splits the side again at its last size when its cell went', () => {
    const place = placesOf(templates.T3)['notes']
    const after = across(leaf('decks', 288), stage(), leaf('audio', 352))
    expect(reopenAt(after, place)).toEqual({ group: 'decks', direction: 'below', height: 400 })
  })

  it('makes the side column again at its last width', () => {
    const place = placesOf(templates.T2)['audio']
    const leftOnly = across(leaf('decks', 288), stage(1152))
    expect(reopenAt(leftOnly, place)).toEqual({ direction: 'right', width: 352 })
    const leftOnlyFull = full(leaf('decks', 288), leaf('program', 1152))
    expect(reopenAt(leftOnlyFull, place)).toEqual({
      group: 'program',
      direction: 'right',
      width: 352
    })
  })

  it('puts the bottom row back where it was', () => {
    const under = placesOf(templates.T2)['strip']
    const wide = placesOf(templates.T1)['strip']
    expect(reopenAt(templates.T4, under)).toEqual({
      group: 'program',
      direction: 'below',
      height: 200
    })
    expect(reopenAt(templates.T4, wide)).toEqual({ direction: 'below', height: 200 })
    expect(reopenAt(templates.T2, wide)).toEqual({ group: 'strip', direction: 'within' })
  })

  it('has a default place for a panel never seen', () => {
    expect(reopenAt(templates.T4, defaultPlace('notes'))).toEqual({
      group: 'audio',
      direction: 'within'
    })
  })
})

describe('what dockview leaves to repair', () => {
  const hidden = (id: string): Node => ({ ...empty(id, 0), visible: false }) as Node
  // The Slide strip is popped out: its home stays, hidden, in the Program's column.
  const stripOut = across(
    leaf('decks', 288),
    branch(800, leaf('program', 800), hidden('strip')),
    leaf('audio', 352)
  )

  it('names each side column and its width', () => {
    expect(sideColumns(templates.T3)).toEqual({
      left: { group: 'decks', width: 288 },
      right: { group: 'up-next', width: 352 }
    })
    expect(sideColumns(across(leaf('decks', 288), stage(1152))).right).toBeUndefined()
  })

  it('joins a second bottom row to the full-width one, else to the upper one', () => {
    expect(timelineStrays(templates.T2)).toEqual([])
    const stacked = across(
      leaf('decks', 288),
      branch(800, leaf('program', 400), leaf('notes', 200), leaf('strip', 200)),
      leaf('audio', 352)
    )
    expect(timelineStrays(stacked)).toEqual([{ panel: 'strip', into: 'notes' }])
    const both = grid(
      'VERTICAL',
      branch(1440, branch(600, leaf('decks', 288), stage(1152)), leaf('notes', 200))
    )
    expect(timelineStrays(both)).toEqual([{ panel: 'strip', into: 'notes' }])
  })

  it('never keeps a row above the Program', () => {
    const rows = (...data: Node[]): SerializedDockview =>
      grid('VERTICAL', branch(1440, ...data))
    const row = branch(400, leaf('decks', 288), leaf('program', 1152))
    expect(timelineStrays(rows(leaf('audio', 200), row, leaf('strip', 200)))).toEqual([
      { panel: 'audio', into: 'strip' }
    ])
    expect(timelineStrays(rows(leaf('audio', 200), row))).toEqual([
      { panel: 'audio', into: 'decks' }
    ])
    expect(timelineStrays(rows(leaf('audio', 200), leaf('program', 600)))).toEqual([
      { panel: 'audio', into: undefined }
    ])
  })

  it('joins a second column on a side to the one next to the Program', () => {
    expect(columnStrays(templates.T3)).toEqual([])
    const two = across(leaf('audio', 240), leaf('decks', 240), stage(720), leaf('notes', 240))
    expect(columnStrays(two)).toEqual([{ panel: 'audio', into: 'decks' }])
    const right = across(leaf('decks', 240), stage(720), leaf('notes', 240), leaf('audio', 240))
    expect(columnStrays(right)).toEqual([{ panel: 'audio', into: 'notes' }])
  })

  it('opens a side column at the window edge while the Program column holds a hidden home', () => {
    expect(homeUnderProgram(templates.T2)).toBe(false)
    expect(homeUnderProgram(stripOut)).toBe(true)
    const noLeft = across(branch(1152, leaf('program', 800), hidden('strip')), leaf('audio', 288))
    expect(reopenAt(noLeft, defaultPlace('decks'))).toEqual({ direction: 'left', width: 288 })
  })

  it('keeps the first width when panels merge again', () => {
    const was = { width: 352, rows: [['up-next'], ['audio']] }
    expect(joinMerged(was, { width: 240, rows: [['audio', 'notes']] })).toEqual({
      width: 352,
      rows: [['up-next', 'audio', 'notes']]
    })
  })
})

describe('narrow window', () => {
  const t3 = (width: number): SerializedDockview =>
    grid(
      'HORIZONTAL',
      branch(
        800,
        branch(240, leaf('decks', 400), leaf('notes', 400)),
        stage(width - 480),
        branch(240, leaf('up-next', 400), leaf('audio', 400))
      ),
      width
    )

  it('merges the right column into the left one row by row', () => {
    expect(narrowMerge(t3(1200))).toBeNull()
    const out = narrowMerge(t3(900))!
    expect(out.moves).toEqual([
      { panel: 'up-next', into: 'decks' },
      { panel: 'audio', into: 'notes' }
    ])
    expect(out.merged).toEqual({ width: 240, rows: [['up-next'], ['audio']] })
  })

  it('puts a full-height right cell into the left top cell', () => {
    const layout = grid(
      'HORIZONTAL',
      branch(
        800,
        branch(240, leaf('decks', 400), leaf('notes', 400)),
        stage(420),
        leaf('audio', 240)
      ),
      900
    )
    expect(narrowMerge(layout)!.moves).toEqual([{ panel: 'audio', into: 'decks' }])
  })

  it('restores the merged panels once the window is wide again', () => {
    const merged = { width: 240, rows: [['up-next'], ['audio']] }
    const narrow = grid(
      'HORIZONTAL',
      branch(
        800,
        branch(240, leaf('decks', 400, 'decks', 'up-next'), leaf('notes', 400, 'notes', 'audio')),
        stage(660)
      ),
      900
    )
    expect(narrowRestore(narrow, merged)).toBeNull()
    const wide = { ...narrow, grid: { ...narrow.grid, width: 1200 } } as SerializedDockview
    expect(narrowRestore(wide, merged)).toEqual(merged)
    // A panel closed meanwhile is not brought back.
    const closed = grid(
      'HORIZONTAL',
      branch(
        800,
        branch(240, leaf('decks', 400), leaf('notes', 400, 'notes', 'audio')),
        stage(960)
      ),
      1200
    )
    expect(narrowRestore(closed, merged)).toEqual({ width: 240, rows: [['audio']] })
  })
})
