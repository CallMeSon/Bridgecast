import { describe, expect, it } from 'vitest'
import { createLayoutSaver, type LayoutSaver } from './layout-saver'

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
