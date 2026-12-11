import { describe, expect, it } from 'vitest'
import { createLayoutSaver, type LayoutSaver } from './layout-saver'
import { PANELS, panelState, repairLayout } from './panels'
import { fitsTemplate, slotRects, type Node } from './templates'

function setup(): {
  writes: string[]
  saver: LayoutSaver
  fire(): void
  timers: Map<number, () => void>
} {
  const writes: string[] = []
  const timers = new Map<number, () => void>()
  let next = 1
  const saver = createLayoutSaver({
    write: (json) => writes.push(json),
    delayMs: 400,
    schedule: (fn) => {
      timers.set(next, fn)
      return next++
    },
    cancel: (h) => void timers.delete(h as number)
  })
  const fire = (): void => [...timers.values()].forEach((fn) => fn())
  return { writes, saver, fire, timers }
}

describe('createLayoutSaver', () => {
  it('writes only the last of several saves, once', () => {
    const { writes, saver, fire } = setup()
    saver.save(() => 'a')
    saver.save(() => 'b')
    saver.save(() => 'c')
    expect(writes).toEqual([])
    fire()
    expect(writes).toEqual(['c'])
  })

  it('flush with nothing pending writes nothing', () => {
    const { writes, saver } = setup()
    saver.flush()
    expect(writes).toEqual([])
  })

  it('flush writes now and the timer then does nothing', () => {
    const { writes, saver, fire, timers } = setup()
    saver.save(() => 'a')
    saver.flush()
    expect(writes).toEqual(['a'])
    fire()
    expect(timers.size).toBe(0)
    expect(writes).toEqual(['a'])
  })

  it('freeze writes a pending save first, then ignores every save', () => {
    const { writes, saver, fire } = setup()
    saver.save(() => 'a')
    saver.freeze()
    saver.save(() => 'b')
    saver.flush()
    fire()
    expect(writes).toEqual(['a'])
  })

  it('freeze with nothing pending writes nothing and still ignores saves', () => {
    const { writes, saver, fire } = setup()
    saver.freeze()
    saver.save(() => 'x')
    fire()
    expect(writes).toEqual([])
  })

  it('freeze still freezes when the last write throws', () => {
    const writes: string[] = []
    const saver = createLayoutSaver({
      write: (json) => {
        writes.push(json)
        if (json === 'boom') throw new Error('disposed')
      },
      delayMs: 400,
      schedule: () => 1,
      cancel: () => {}
    })
    saver.save(() => 'boom')
    expect(() => saver.freeze()).toThrow()
    saver.save(() => 'later')
    saver.flush()
    expect(writes).toEqual(['boom'])
  })
})

// Layouts written before the templates: saved as they were, repaired when read back.
describe('old stored layouts', () => {
  const leaf = (size: number, ...views: string[]): Node => ({
    type: 'leaf',
    size,
    data: { id: `g-${views[0]}`, views, activeView: views[0] }
  })
  const branch = (size: number, ...data: Node[]): Node => ({ type: 'branch', size, data })
  const ids = PANELS.map((p) => p.id)
  const stored = (orientation: string, root: Node): string => {
    let written = ''
    const saver = createLayoutSaver({
      write: (json) => (written = json),
      delayMs: 400,
      schedule: () => 1,
      cancel: () => {}
    })
    saver.save(() =>
      JSON.stringify({
        grid: { root, orientation, width: 1440, height: 848 },
        panels: Object.fromEntries(ids.map((id) => [id, panelState(id)]))
      })
    )
    saver.flush()
    return written
  }
  const cases: Record<string, string> = {
    'the old Compact preset': stored(
      'HORIZONTAL',
      branch(
        848,
        leaf(256, 'decks', 'up-next', 'deck-settings', 'notes', 'audio'),
        branch(1184, leaf(676, 'program'), leaf(172, 'strip'))
      )
    ),
    'four columns': stored(
      'HORIZONTAL',
      branch(
        848,
        leaf(240, 'decks'),
        branch(700, leaf(648, 'program'), leaf(200, 'strip')),
        leaf(250, 'up-next'),
        leaf(250, 'deck-settings', 'notes', 'audio')
      )
    ),
    'a top row': stored(
      'VERTICAL',
      branch(
        1440,
        leaf(160, 'notes'),
        branch(
          688,
          leaf(288, 'decks', 'up-next'),
          branch(800, leaf(500, 'program'), leaf(188, 'strip')),
          leaf(352, 'deck-settings', 'audio')
        )
      )
    )
  }

  for (const [name, json] of Object.entries(cases)) {
    it(`${name} loads as a template with every panel`, () => {
      const result = repairLayout(JSON.parse(json))
      if (!result.ok) throw new Error(result.reason)
      expect(fitsTemplate(result.layout)).toBe(true)
      expect(
        slotRects(result.layout)
          .flatMap((r) => r.views)
          .sort()
      ).toEqual([...ids].sort())
    })
  }
})
