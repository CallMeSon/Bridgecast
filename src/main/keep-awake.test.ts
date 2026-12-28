import { describe, expect, it } from 'vitest'
import cases from './keep-awake.cases.json'
import { createKeepAwake, outputsOn, type OutputStates } from './keep-awake'

/** The system's side: the holds that are on, and how many were ever taken. */
function fakeBlocker(
  start?: () => number
): Parameters<typeof createKeepAwake>[0] & { on: Set<number>; taken: () => number } {
  const on = new Set<number>()
  let taken = 0
  return {
    on,
    taken: () => taken,
    start:
      start ??
      (() => {
        on.add(++taken)
        return taken
      }),
    stop: (id: number) => on.delete(id),
    isStarted: (id: number) => on.has(id)
  }
}

describe('keep awake', () => {
  // One show from start to end; the Rust app reads the same table (keep_awake.rs).
  it('holds the displays only while an output is on, with one hold at a time', () => {
    const blocker = fakeBlocker()
    const keepAwake = createKeepAwake(blocker, () => {})
    for (const c of cases) {
      const on = outputsOn(c.outputs as OutputStates)
      keepAwake(on)
      expect({ on, holds: blocker.on.size, taken: blocker.taken() }, c.name).toEqual({
        on: c.hold,
        holds: c.hold ? 1 : 0,
        taken: c.taken
      })
    }
  })

  it.each([
    [
      'throws',
      () => {
        throw new Error('no')
      }
    ],
    ['is not started', () => 7]
  ])('writes one log line for a show when the hold %s', (_name, start) => {
    const lines: string[] = []
    const keepAwake = createKeepAwake(fakeBlocker(start), (m) => lines.push(m))
    keepAwake(true)
    keepAwake(true)
    keepAwake(false)
    expect(lines).toHaveLength(1)
  })
})
