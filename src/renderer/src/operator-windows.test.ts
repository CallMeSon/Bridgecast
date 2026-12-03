import { describe, expect, it, vi } from 'vitest'
import { createWindowRegistry, listenOn, tabKeyPolicy } from './operator-windows'

interface FakeWin {
  name: string
  added: [string, unknown, unknown][]
  removed: [string, unknown, unknown][]
  addEventListener(t: string, f: unknown, o?: unknown): void
  removeEventListener(t: string, f: unknown, o?: unknown): void
}
const fake = (name: string): FakeWin => {
  const w: FakeWin = {
    name,
    added: [],
    removed: [],
    addEventListener: (t, f, o) => void w.added.push([t, f, o]),
    removeEventListener: (t, f, o) => void w.removed.push([t, f, o])
  }
  return w
}

describe('createWindowRegistry', () => {
  it('runs each callback for current and later windows, and cleans up once on removal', () => {
    const reg = createWindowRegistry<FakeWin>()
    const a = fake('a')
    reg.add(a)
    const cleanup = vi.fn()
    const seen: string[] = []
    reg.each((w) => {
      seen.push(w.name)
      return () => cleanup(w.name)
    })
    const b = fake('b')
    const removeB = reg.add(b)
    expect(seen).toEqual(['a', 'b'])
    removeB()
    removeB()
    expect(cleanup.mock.calls).toEqual([['b']])
  })

  it('does not run a window twice when it is added twice', () => {
    const reg = createWindowRegistry<FakeWin>()
    const a = fake('a')
    const seen: string[] = []
    reg.each((w) => void seen.push(w.name))
    reg.add(a)
    reg.add(a)
    expect(seen).toEqual(['a'])
  })

  it('the disposer of each cleans every window and ignores windows added later', () => {
    const reg = createWindowRegistry<FakeWin>()
    reg.add(fake('a'))
    const cleanup = vi.fn()
    const seen: string[] = []
    const stop = reg.each((w) => {
      seen.push(w.name)
      return cleanup
    })
    stop()
    stop()
    reg.add(fake('b'))
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(seen).toEqual(['a'])
  })

  it('a disposed callback leaves nothing held on its windows', () => {
    const reg = createWindowRegistry<FakeWin>()
    reg.add(fake('a'))
    const stops = Array.from({ length: 5 }, () => reg.each(() => () => {}))
    expect(reg.held()).toBe(5)
    stops.forEach((s) => s())
    expect(reg.held()).toBe(0)
  })

  it('a window removed before a callback was registered is not visited', () => {
    const reg = createWindowRegistry<FakeWin>()
    reg.add(fake('a'))()
    const seen: string[] = []
    reg.each((w) => void seen.push(w.name))
    expect(seen).toEqual([])
  })
})

describe('listenOn', () => {
  it('uses the same function and capture flag on every window and removes both', () => {
    const reg = createWindowRegistry<FakeWin>()
    const a = fake('a')
    const b = fake('b')
    reg.add(a)
    const fn = (): void => {}
    const stop = listenOn(reg, 'keydown', fn, true)
    const removeB = reg.add(b)
    expect(a.added).toEqual([['keydown', fn, true]])
    expect(b.added).toEqual([['keydown', fn, true]])
    stop()
    expect(a.removed).toEqual([['keydown', fn, true]])
    expect(b.removed).toEqual([['keydown', fn, true]])
    removeB()
    expect(b.removed).toHaveLength(1)
  })
})

describe('tabKeyPolicy', () => {
  const rows: [string, boolean, boolean, string][] = [
    ['Delete', true, false, 'block'],
    ['Backspace', true, false, 'block'],
    ['Delete', false, false, 'pass'],
    ['Delete', true, true, 'block'],
    ['Backspace', true, true, 'block'],
    ['Delete', false, true, 'pass'],
    ['ArrowLeft', false, false, 'contain'],
    ['ArrowRight', true, false, 'contain'],
    ['Home', false, false, 'contain'],
    ['End', false, false, 'contain'],
    ['Enter', false, false, 'contain'],
    [' ', false, false, 'contain'],
    [' ', true, false, 'contain'],
    [' ', false, true, 'pass'],
    ['ArrowLeft', false, true, 'pass'],
    ['PageDown', false, false, 'pass'],
    ['PageUp', false, false, 'pass'],
    ['ArrowDown', false, false, 'pass'],
    ['f', false, false, 'pass'],
    ['b', true, false, 'pass']
  ]
  it.each(rows)('%j program=%s mod=%s -> %s', (key, program, mod, want) => {
    expect(tabKeyPolicy(key, program, mod)).toBe(want)
  })
})
