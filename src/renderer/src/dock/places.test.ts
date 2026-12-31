import type { SerializedDockview } from 'dockview-react'
import { describe, expect, it } from 'vitest'
import { presetLayout } from './panels'
import { dropPlaces, placeKey, type DragSource, type Place } from './places'
import {
  dropPlan,
  setTimeline,
  slotRects,
  type Drop,
  type Node,
  type TemplateId
} from './templates'

const W = 1440
const H = 800

// The strip's cell taken out, so the Program has the centre to itself (T4).
function withoutStrip(layout: SerializedDockview): SerializedDockview {
  const prune = (n: Node): Node | null => {
    if (n.type === 'leaf') return n.data.views.includes('strip') ? null : n
    const data = n.data.map(prune).filter((c) => c !== null)
    return data.length === 1 ? { ...data[0], size: n.size } : { ...n, data }
  }
  const root = prune(layout.grid.root as unknown as Node)
  return {
    ...layout,
    grid: { ...layout.grid, root: root as unknown as SerializedDockview['grid']['root'] }
  }
}

const templates: Record<TemplateId, SerializedDockview> = {
  T1: setTimeline(presetLayout('audio', W, H), 'full'),
  T2: presetLayout('audio', W, H),
  T3: presetLayout('default', W, H),
  T4: withoutStrip(presetLayout('audio', W, H))
}

/** Every drag an operator can start: each tab, and each cell as a whole, but never the Program. */
const sourcesOf = (layout: SerializedDockview): DragSource[] =>
  slotRects(layout)
    .filter((r) => !r.views.includes('program'))
    .flatMap((r) => [
      { sourceGroupId: r.groupId, panelId: null },
      ...r.views.map((panelId) => ({ sourceGroupId: r.groupId, panelId }))
    ])

describe('dropPlaces', () => {
  for (const [id, layout] of Object.entries(templates)) {
    it(`${id}: the lit places are exactly the drops dropPlan accepts`, () => {
      for (const source of sourcesOf(layout)) {
        const positions = ['center', 'top', 'bottom', 'left', 'right'] as const
        const all: Drop[] = [
          ...slotRects(layout).flatMap((r) =>
            positions.map((position) => ({
              ...source,
              kind: 'content' as const,
              position,
              targetGroupId: r.groupId
            }))
          ),
          ...positions.slice(1).map((position) => ({ ...source, kind: 'edge' as const, position }))
        ]
        const accepted = all
          .filter((d) => dropPlan(layout, d) !== null)
          .map((d) => placeKey(d.kind, d.position, d.targetGroupId))
        const places = dropPlaces(layout, source)
        expect(places.map((p) => p.key).sort()).toEqual(accepted.sort())
        for (const p of places) {
          expect(p.x).toBeGreaterThanOrEqual(0)
          expect(p.y).toBeGreaterThanOrEqual(0)
          expect(p.x + p.w).toBeLessThanOrEqual(W + 1)
          expect(p.y + p.h).toBeLessThanOrEqual(H + 1)
          expect(p.w).toBeGreaterThan(0)
          expect(p.h).toBeGreaterThan(0)
        }
      }
    })
  }

  it('keeps its height when it swaps places with the other cell of its column', () => {
    const layout = templates.T3
    const rects = slotRects(layout)
    const top = rects.find((r) => r.views.includes('up-next'))!
    const bottom = rects.find((r) => r.views.includes('notes'))!
    const above = dropPlaces(layout, { sourceGroupId: bottom.groupId, panelId: null }).find(
      (p) => p.key === placeKey('content', 'top', top.groupId)
    )!
    expect(above.y).toBe(0)
    expect(above.h).toBeCloseTo(bottom.h * H)
  })

  /** The places of a drag of Notes out of the left column of a two-column layout. */
  type At = (panel: string, position: Drop['position']) => Place
  const notesDrag = (layout: SerializedDockview): At => {
    const id = (panel: string): string =>
      slotRects(layout).find((r) => r.views.includes(panel))!.groupId
    const places = dropPlaces(layout, { sourceGroupId: id('notes'), panelId: 'notes' })
    return (panel, position) =>
      places.find((p) => p.key === placeKey('content', position, id(panel)))!
  }

  it('draws the cell of a one-cell side column, not the halves inside it', () => {
    const at = notesDrag(templates.T2)
    expect(at('audio', 'center').inside).toBe(false)
    expect(at('audio', 'top').inside).toBe(true)
    expect(at('audio', 'bottom').inside).toBe(true)
  })

  it('draws one of two places with the same box', () => {
    // The full-width row is both the strip's cell and the window's bottom edge.
    const layout = templates.T1
    const strip = slotRects(layout).find((r) => r.views.includes('strip'))!
    const places = dropPlaces(layout, {
      sourceGroupId: slotRects(layout).find((r) => r.views.includes('notes'))!.groupId,
      panelId: 'notes'
    })
    const cell = places.find((p) => p.key === placeKey('content', 'center', strip.groupId))!
    const edge = places.find((p) => p.key === 'edge:bottom')!
    for (const side of ['x', 'y', 'w', 'h'] as const) {
      expect(edge[side]).toBeCloseTo(cell[side], 0)
    }
    expect([cell.inside, edge.inside]).toEqual([false, true])
  })

  it('names a tab, the header and the middle of a cell the same', () => {
    expect(placeKey('tab', 'left', 'g')).toBe('g:center')
    expect(placeKey('header_space', 'center', 'g')).toBe('g:center')
    expect(placeKey('content', 'left', 'g')).toBe('g:left')
    expect(placeKey('edge', 'left')).toBe('edge:left')
  })

  it('shows a side column that empties as room for the Program', () => {
    const layout = templates.T2
    const decks = slotRects(layout).find((r) => r.views.includes('decks'))!
    const onStrip = dropPlaces(layout, { sourceGroupId: decks.groupId, panelId: null }).find(
      (p) => p.key === 'g-strip:center'
    )!
    expect(onStrip.x).toBe(0)
  })
})
