import type { SerializedDockview } from 'dockview-react'
import { describe, expect, it } from 'vitest'
import defaultFixture from './fixtures/default.json'
import popoutFixture from './fixtures/popout.json'
import {
  legacyActiveTab,
  legacySizes,
  PANELS,
  placementFor,
  presetLayout,
  PRESETS,
  repairLayout,
  sameIds,
  sameLayout,
  signature
} from './panels'
import { fitsTemplate, slotRects, TEMPLATES, timelineOf } from './templates'

/* eslint-disable @typescript-eslint/no-explicit-any */
const IDS = PANELS.map((p) => p.id).sort()
const copy = (v: unknown): any => JSON.parse(JSON.stringify(v))
const leaves = (node: any): any[] =>
  node.type === 'leaf' ? [node] : node.data.flatMap((n: any) => leaves(n))
const leafOf = (layout: any, id: string): any =>
  leaves(layout.grid.root).find((l) => l.data.views.includes(id))
const repaired = (json: unknown): any => {
  const r = repairLayout(json)
  if (!r.ok) throw new Error(r.reason)
  return r.layout
}

describe('registry', () => {
  it('has 7 unique panels and only program is locked', () => {
    expect(new Set(IDS).size).toBe(7)
    expect(PANELS.filter((p) => p.locked).map((p) => p.id)).toEqual(['program'])
    expect(PANELS.map((p) => p.title)).toEqual([
      'Program',
      'Decks',
      'Slide strip',
      'Info',
      'Deck settings',
      'Notes',
      'Audio'
    ])
  })
})

describe('presets', () => {
  for (const { id } of PRESETS) {
    it(`${id}: every panel once, already repaired, no pop-outs`, () => {
      for (const [w, h] of [
        [1440, 900],
        [1024, 640]
      ]) {
        const layout = presetLayout(id, w, h)
        expect(
          leaves(layout.grid.root)
            .flatMap((l) => l.data.views)
            .sort()
        ).toEqual(IDS)
        expect(Object.keys(layout.panels).sort()).toEqual(IDS)
        expect(repairLayout(layout)).toEqual({ ok: true, layout })
        expect(layout.popoutGroups).toBeUndefined()
        for (const p of Object.values(layout.panels)) {
          expect(p.renderer).toBe('always')
          expect(p.minimumHeight).toBe(p.id === 'program' ? 200 : p.id === 'strip' ? 140 : 120)
          expect(p.minimumWidth).toBe(p.id === 'program' ? 480 : 240)
        }
        expect(layout.panels.program.tabComponent).toBeUndefined()
        expect(leafOf(layout, 'program').data.locked).toBe(true)
        expect(leafOf(layout, 'program').data.hideHeader).toBe(true)
        expect(leafOf(layout, 'strip').data.hideHeader).toBeUndefined()
      }
    })
  }

  it('default has the widths of today', () => {
    const root = presetLayout('default', 1440, 900).grid.root as any
    expect(root.data.map((n: any) => n.size)).toEqual([288, 800, 352])
    expect(root.data[1].data.map((n: any) => n.size)).toEqual([692, 208]) // 176 of strip under its 32px tab bar
    const narrow = presetLayout('default', 1024, 640).grid.root as any
    expect([narrow.data[0].size, narrow.data[2].size]).toEqual([256, 288])
  })

  it('sizes Up next to its card, leaving room under it', () => {
    const upper = (w: number, h: number): number =>
      (presetLayout('default', w, h).grid.root as any).data[2].data[0].size
    expect(upper(1440, 848)).toBe(400)
    expect(upper(1024, 500)).toBe(300)
  })

  it('takes sizes and the active tab from the options', () => {
    const layout = presetLayout('default', 1440, 900, {
      sizes: { left: 300, right: 340, strip: 200 },
      activeTab: 'notes'
    }) as any
    expect(layout.grid.root.data.map((n: any) => n.size)).toEqual([300, 800, 340])
    expect(leafOf(layout, 'notes').data.activeView).toBe('notes')
    expect(leafOf(layout, 'decks').data.activeView).toBe('decks')
  })

  it('audio puts Audio in the same row as Program', () => {
    const audio = presetLayout('audio', 1440, 900).grid.root as any
    expect(audio.data).toHaveLength(3)
    expect(leaves(audio.data[1])[0].data.views).toEqual(['program'])
    expect(audio.data[2].data.views).toEqual(['audio'])
    expect(audio.data[2].size).toBe(420)
    expect((presetLayout('audio', 1200, 800).grid.root as any).data[2].size).toBe(360)
  })

  it('each preset puts its panels in the slots of its template', () => {
    for (const { id, template, slots } of PRESETS) {
      for (const slot of Object.keys(slots)) {
        // A one-cell side stands where a template has two.
        expect(TEMPLATES[template].slots.map((s) => s.split('-')[0])).toContain(slot.split('-')[0])
      }
      const layout = presetLayout(id, 1440, 900)
      expect(fitsTemplate(layout)).toBe(true)
      expect(timelineOf(layout)).toBe('under')
      expect(slotRects(layout).map((r) => r.views)).toEqual(Object.values(slots))
    }
  })
})

describe('repairLayout', () => {
  it('accepts real dockview output and does not change its input', () => {
    for (const fixture of [defaultFixture, popoutFixture]) {
      const input = copy(fixture)
      const layout = repaired(input)
      expect(input).toEqual(fixture)
      expect(layout.panels.program.tabComponent).toBeUndefined()
      expect(layout.panels.audio.renderer).toBe('always')
      expect(leafOf(layout, 'program').data.locked).toBe(true)
    }
    expect(leafOf(repaired(defaultFixture), 'program').data.hideHeader).toBe(true)
    expect(repaired(popoutFixture).popoutGroups).toEqual(popoutFixture.popoutGroups)
  })

  it('drops tabGroups of a group (a junk one makes dockview throw, and the tabs are not needed)', () => {
    const json = copy(defaultFixture)
    leafOf(json, 'decks').data.tabGroups = [null]
    expect('tabGroups' in leafOf(repaired(json), 'decks').data).toBe(false)
  })

  it('drops unknown panels, emptied leaves, branches, pop-outs and floating groups', () => {
    const json = copy(popoutFixture)
    json.panels.ghost = { id: 'ghost', contentComponent: 'stub' }
    leafOf(json, 'decks').data.views.push('ghost')
    leafOf(json, 'decks').data.activeView = 'ghost'
    json.grid.root.data.push({
      type: 'branch',
      size: 100,
      data: [{ type: 'leaf', size: 100, data: { id: '9', views: ['ghost'] } }]
    })
    json.popoutGroups.push({ position: null, data: { id: '10', views: ['ghost'] } })
    json.floatingGroups = [{ data: { id: '11', views: ['notes'] } }]
    const layout = repaired(json)
    expect(layout.panels.ghost).toBeUndefined()
    expect(JSON.stringify(layout)).not.toContain('ghost')
    expect(leafOf(layout, 'decks').data.activeView).toBe('decks')
    expect(layout.grid.root.data).toHaveLength(3)
    expect(layout.popoutGroups).toHaveLength(1)
    expect(layout.floatingGroups).toBeUndefined()
  })

  it('keeps the empty hidden group a pop-out returns to', () => {
    const json = copy(popoutFixture)
    json.grid.root.data[2].data.push({
      type: 'leaf',
      size: 100,
      visible: false,
      data: { id: '12', views: [] }
    })
    json.popoutGroups[0].gridReferenceGroup = '12'
    expect(repaired(json).grid.root.data[2].data).toHaveLength(3)
  })

  it('handles a pop-out window with several groups', () => {
    const json = copy(popoutFixture)
    leafOf(json, 'notes').data.views = ['deck-settings']
    const [popout] = json.popoutGroups
    delete popout.data
    popout.grid = {
      width: 464,
      height: 295,
      orientation: 'HORIZONTAL',
      root: {
        type: 'branch',
        size: 295,
        data: [
          { type: 'leaf', size: 232, data: { id: '6', views: ['audio'] } },
          { type: 'leaf', size: 232, data: { id: '7', views: ['notes', 'ghost'] } }
        ]
      }
    }
    const grid = repaired(json).popoutGroups[0].grid
    expect(leaves(grid.root).map((l) => l.data.views)).toEqual([['audio'], ['notes']])
  })

  it('refuses a layout without Program or with Program popped out', () => {
    const none = copy(defaultFixture)
    delete none.panels.program
    expect(repairLayout(none)).toEqual({ ok: false, reason: 'no-program' })
    const popped = copy(popoutFixture)
    popped.popoutGroups[0].data.views.push('program')
    expect(repairLayout(popped)).toEqual({ ok: false, reason: 'program-in-popout' })
  })

  it('refuses anything that is not a layout', () => {
    const badNode = copy(defaultFixture)
    badNode.grid.root.data.push(null)
    for (const json of [null, 'x', [], {}, badNode]) {
      expect(repairLayout(json)).toEqual({ ok: false, reason: 'bad-shape' })
    }
  })

  it('rebuilds panel state from the registry', () => {
    const json = copy(defaultFixture)
    json.panels.program = {}
    json.panels.audio = { id: 'x', title: { a: 1 }, tabComponent: 'locked', params: { a: 1 } }
    const { panels } = repaired(json)
    const preset = presetLayout('default', 1440, 900).panels
    expect(panels).toEqual(preset)
  })

  it('never leaves Program hidden, behind a tab or under a maximized group', () => {
    const json = copy(defaultFixture)
    const stage = json.grid.root.data[1]
    json.grid.root.visible = false
    stage.visible = false
    stage.data[0].visible = false
    stage.data[0].data.views = ['program', 'notes']
    stage.data[0].data.activeView = 'notes'
    json.grid.maximizedNode = { location: [9, 9] }
    const layout = repaired(json)
    expect(JSON.stringify(layout)).not.toContain('"visible"')
    expect(leafOf(layout, 'program').data.activeView).toBe('program')
    expect(layout.grid.maximizedNode).toBeUndefined()
  })

  it("moves other panels out of Program's group (its header is hidden)", () => {
    const json = copy(defaultFixture)
    const stage = json.grid.root.data[1]
    stage.data[0].data.views = ['program', 'notes']
    const layout = repaired(json)
    expect(leafOf(layout, 'program').data.views).toEqual(['program'])
    const places = leaves(layout.grid.root).filter((l) => l.data.views.includes('notes'))
    expect(places).toHaveLength(1)
    expect(places[0].data.views).not.toContain('program')
    expect(Object.keys(layout.panels)).toContain('notes')
  })

  it('closes the extra panels when Program is alone in the layout', () => {
    const json = copy(defaultFixture)
    json.grid.root.data = [json.grid.root.data[1]]
    json.grid.root.data[0].data = [json.grid.root.data[0].data[0]]
    json.grid.root.data[0].data[0].data.views = ['program', 'notes']
    const layout = repaired(json)
    expect(leafOf(layout, 'program').data.views).toEqual(['program'])
    expect(Object.keys(layout.panels)).toEqual(['program'])
    expect(slotRects(layout).map((r) => r.views)).toEqual([['program']])
  })

  it('does not throw on absurdly deep input', () => {
    let node: unknown = { type: 'leaf', size: 1, data: { id: '1', views: ['program'] } }
    for (let i = 0; i < 20000; i++) node = { type: 'branch', size: 1, data: [node] }
    const json = copy(defaultFixture)
    json.grid.root = node
    expect(repairLayout(json)).toEqual({ ok: false, reason: 'bad-shape' })
  })

  it('does not add a panel the layout does not have', () => {
    const json = copy(defaultFixture)
    leafOf(json, 'audio').data.views = ['deck-settings', 'notes']
    delete json.panels.audio
    expect(repaired(json).panels.audio).toBeUndefined()
  })
})

describe('signature', () => {
  const base = (): any => copy(popoutFixture)
  const same = (json: unknown): boolean =>
    sameLayout(signature(base()), signature(json as SerializedDockview))

  it('ignores the window size, the active tab and group ids', () => {
    const json = base()
    const scale = (n: any): void => {
      n.size *= 2
      if (n.type === 'branch') n.data.forEach(scale)
    }
    scale(json.grid.root)
    json.grid.width *= 2
    json.grid.height *= 2
    leafOf(json, 'notes').data.activeView = 'notes'
    leafOf(json, 'notes').data.id = '99'
    json.activeGroup = '1'
    expect(same(json)).toBe(true)
  })

  it('sees a moved tab, a resized column and a moved pop-out', () => {
    const moved = base()
    leafOf(moved, 'notes').data.views = ['deck-settings']
    leafOf(moved, 'decks').data.views.push('notes')
    expect(same(moved)).toBe(false)

    const wider = base()
    wider.grid.root.data[0].size += 72
    wider.grid.root.data[1].size -= 72
    expect(same(wider)).toBe(false)

    const popout = base()
    popout.popoutGroups[0].position.left += 8
    expect(same(popout)).toBe(true)
    popout.popoutGroups[0].position.left += 32
    expect(same(popout)).toBe(false)
  })
})

describe('legacy settings and placement', () => {
  it('reads the old splitter sizes', () => {
    const defaults = { left: 288, right: 352, strip: 176 }
    expect(legacySizes(null, 1440, 900)).toEqual(defaults)
    expect(legacySizes('{"left":300,"right":320,"strip":200}', 1440, 900)).toEqual({
      left: 300,
      right: 320,
      strip: 200
    })
    expect(legacySizes('nope{', 1440, 900)).toEqual(defaults)
  })

  it('reads the old panel tab', () => {
    expect(legacyActiveTab('info')).toBe('notes')
    expect(legacyActiveTab('audio')).toBe('audio')
    expect(legacyActiveTab('controls')).toBe('deck-settings')
    expect(legacyActiveTab(null)).toBe('deck-settings')
  })

  it('places a reopened panel by an open one', () => {
    expect(placementFor('audio', new Set(['program', 'deck-settings']))).toEqual({
      referencePanel: 'deck-settings',
      direction: 'within'
    })
    expect(placementFor('audio', new Set(['program']))).toEqual({
      referencePanel: 'program',
      direction: 'right'
    })
    expect(placementFor('decks', new Set(['program']))).toEqual({
      referencePanel: 'program',
      direction: 'left'
    })
  })

  it('compares open panel id sets', () => {
    expect(sameIds(new Set(['program', 'decks']), new Set(['program', 'decks']))).toBe(true)
    expect(sameIds(new Set(['program', 'decks']), new Set(['decks', 'program']))).toBe(true)
    expect(sameIds(new Set(['program']), new Set(['program', 'decks']))).toBe(false)
    expect(sameIds(new Set(['program', 'decks']), new Set(['program']))).toBe(false)
    expect(sameIds(new Set(), new Set())).toBe(true)
    expect(sameIds(new Set(), new Set(['program']))).toBe(false)
  })
})
