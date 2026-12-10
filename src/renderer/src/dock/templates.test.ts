import type { SerializedDockview } from 'dockview-react'
import { describe, expect, it } from 'vitest'
import {
  dropAllowed,
  fitsTemplate,
  fitTemplate,
  openPosition,
  setTimeline,
  slotRects,
  TEMPLATES,
  timelineOf,
  type Drop,
  type Node,
  type TemplateId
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
const grid = (orientation: 'HORIZONTAL' | 'VERTICAL', root: Node): SerializedDockview =>
  ({
    grid: { root, orientation, width: 1440, height: 800 },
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
  T4: across(leaf('decks', 288), leaf('program', 864), leaf('audio', 288)),
  T5: across(leaf('decks', 480), leaf('program', 480), leaf('audio', 480))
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
    'two columns': across(leaf('decks', 288), stage(1152)),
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

  it('keeps a side without panels as an empty placeholder', () => {
    const out = fitTemplate(cases['two columns'])
    expect(views(out)).toEqual([['decks'], ['program'], ['strip'], []])
    expect(slotRects(out).at(-1)!.groupId).toBe('slot-right')
  })

  it('drops a placeholder that shares its side with a real cell', () => {
    const layout = across(
      branch(288, empty('slot-left', 400), leaf('decks', 400)),
      stage(),
      leaf('audio', 352)
    )
    expect(views(fitTemplate(layout))).toEqual([['decks'], ['program'], ['strip'], ['audio']])
  })

  it('keeps the hidden home of a pop-out', () => {
    const home: Node = { ...empty('9', 0), visible: false }
    const layout = across(leaf('decks', 200), leaf('notes', 200), stage(640), home)
    expect(JSON.stringify(fitTemplate(layout))).toContain('"id":"9"')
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

describe('dropAllowed', () => {
  const drop = (
    layout: SerializedDockview,
    from: string,
    to: string | undefined,
    position: Drop['position'],
    kind: Drop['kind'] = 'content',
    panelId: string | null = from
  ): boolean =>
    dropAllowed(layout, {
      sourceGroupId: from,
      panelId,
      kind,
      position,
      targetGroupId: to
    })
  const { T2, T3, T4 } = templates

  it('stacks as tabs in any slot but the Program', () => {
    expect(drop(T2, 'decks', 'audio', 'center')).toBe(true)
    expect(drop(T2, 'decks', 'strip', 'center', 'tab')).toBe(true)
    expect(drop(T2, 'decks', 'program', 'center')).toBe(false)
  })

  it('splits a side only while it has one cell', () => {
    expect(drop(T2, 'decks', 'audio', 'bottom')).toBe(true)
    expect(drop(T2, 'decks', 'audio', 'top')).toBe(true)
    expect(drop(T3, 'strip', 'audio', 'bottom')).toBe(false)
    // Reordering the two cells of one side is no third cell.
    expect(drop(T3, 'up-next', 'audio', 'bottom')).toBe(true)
  })

  it('never makes a column', () => {
    expect(drop(T2, 'decks', 'audio', 'left')).toBe(false)
    expect(drop(T2, 'decks', 'audio', 'right')).toBe(false)
    expect(drop(T2, 'decks', undefined, 'left', 'edge')).toBe(false)
    expect(drop(T2, 'decks', undefined, 'right', 'edge')).toBe(false)
    expect(drop(T2, 'decks', undefined, 'top', 'edge')).toBe(false)
  })

  it('takes one timeline, never above the Program or split', () => {
    expect(drop(T2, 'decks', undefined, 'bottom', 'edge')).toBe(false)
    expect(drop(T2, 'strip', undefined, 'bottom', 'edge')).toBe(true)
    expect(drop(T4, 'decks', undefined, 'bottom', 'edge')).toBe(true)
    expect(drop(T4, 'decks', 'program', 'bottom')).toBe(true)
    expect(drop(T2, 'decks', 'program', 'bottom')).toBe(false)
    expect(drop(T4, 'decks', 'program', 'top')).toBe(false)
    expect(drop(T4, 'decks', 'program', 'left')).toBe(false)
    expect(drop(T2, 'decks', 'strip', 'right')).toBe(false)
    expect(drop(T2, 'decks', 'strip', 'bottom')).toBe(false)
  })

  it('never moves the Program', () => {
    expect(drop(T2, 'program', 'audio', 'center')).toBe(false)
  })
})

describe('openPosition', () => {
  it('opens in the slot kept for the panel', () => {
    const bare = fitTemplate(across(leaf('program', 1440)))
    expect(openPosition(bare, 'decks', { referencePanel: 'program', direction: 'left' })).toEqual({
      group: 'slot-left',
      direction: 'within'
    })
    expect(openPosition(bare, 'audio', { referencePanel: 'program', direction: 'right' })).toEqual({
      group: 'slot-right',
      direction: 'within'
    })
    expect(openPosition(bare, 'strip', { referencePanel: 'program', direction: 'below' })).toEqual({
      group: 'program',
      direction: 'below'
    })
  })

  it('never splits a side that has two cells', () => {
    expect(
      openPosition(templates.T3, 'deck-settings', {
        referencePanel: 'up-next',
        direction: 'below'
      })
    ).toEqual({ group: 'up-next', direction: 'within' })
  })
})
