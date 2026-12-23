import { describe, expect, it } from 'vitest'
import { parseVolume, wheelDelta } from './volume-input'

describe('parseVolume', () => {
  it('reads whole percents, with or without %', () => {
    expect(parseVolume('80', 400, 50)).toBe(80)
    expect(parseVolume(' 80 % ', 400, 50)).toBe(80)
    expect(parseVolume('79.6', 400, 50)).toBe(80)
  })
  it('clamps to 0..max', () => {
    expect(parseVolume('900', 400, 50)).toBe(400)
    expect(parseVolume('150', 100, 50)).toBe(100)
    expect(parseVolume('0', 100, 50)).toBe(0)
  })
  it('keeps the old value for empty or non-numeric text', () => {
    for (const t of ['', '  ', 'abc', '-5', '1e3', '%', '12a'])
      expect(parseVolume(t, 400, 42)).toBe(42)
  })
})

describe('wheelDelta', () => {
  /** A Windows wheel event: `notches` up, `deltaY` sized by the "lines per scroll" setting. */
  const ev = (
    wheelDeltaY: number,
    o: { wheelDeltaX?: number; shiftKey?: boolean; deltaY?: number } = {}
  ): { wheelDeltaX: number; wheelDeltaY: number; shiftKey: boolean; deltaY: number } => ({
    wheelDeltaX: o.wheelDeltaX ?? 0,
    wheelDeltaY,
    shiftKey: o.shiftKey ?? false,
    deltaY: o.deltaY ?? -wheelDeltaY
  })
  for (const lines of [1, 3, 10]) {
    it(`is 1 per notch in both directions at ${lines} lines per scroll, Shift or not`, () => {
      const deltaY = (lines * 100) / 3
      const acc = { rest: 0 }
      expect(wheelDelta(acc, ev(120, { deltaY: -deltaY }))).toBe(1)
      expect(wheelDelta(acc, ev(-120, { deltaY }))).toBe(-1)
      expect(wheelDelta(acc, ev(0, { wheelDeltaX: 120, shiftKey: true }))).toBe(1)
      expect(wheelDelta(acc, ev(0, { wheelDeltaX: -120, shiftKey: true }))).toBe(-1)
      expect(wheelDelta(acc, ev(120, { shiftKey: true }))).toBe(1)
    })
  }
  it('gives exactly 10 for ten quick notches, one by one or merged into one event', () => {
    const acc = { rest: 0 }
    let sum = 0
    for (let i = 0; i < 10; i++) sum += wheelDelta(acc, ev(120))
    expect(sum).toBe(10)
    expect(wheelDelta(acc, ev(1200))).toBe(10)
  })
  it('adds up small touchpad deltas', () => {
    const acc = { rest: 0 }
    let sum = 0
    for (let i = 0; i < 20; i++) sum += wheelDelta(acc, ev(12))
    expect(sum).toBe(2)
    expect(acc.rest).toBe(0)
  })
  it('drops what was kept when the wheel turns back', () => {
    const acc = { rest: 0 }
    expect(wheelDelta(acc, ev(60))).toBe(0)
    expect(wheelDelta(acc, ev(-60))).toBe(0)
    expect(acc.rest).toBe(-60)
  })
})
