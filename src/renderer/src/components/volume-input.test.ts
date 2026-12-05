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
  const ev = (
    deltaY: number,
    o: { deltaX?: number; shiftKey?: boolean; deltaMode?: number } = {}
  ): { deltaX: number; deltaY: number; deltaMode: number; shiftKey: boolean } => ({
    deltaX: o.deltaX ?? 0,
    deltaY,
    deltaMode: o.deltaMode ?? 0,
    shiftKey: o.shiftKey ?? false
  })
  it('is 5 per notch, up is louder', () => {
    const acc = { rest: 0 }
    expect(wheelDelta(acc, ev(-100))).toBe(5)
    expect(wheelDelta(acc, ev(100))).toBe(-5)
  })
  it('is 1 per notch with Shift, read from deltaX', () => {
    const acc = { rest: 0 }
    expect(wheelDelta(acc, ev(0, { deltaX: -100, shiftKey: true }))).toBe(1)
    expect(wheelDelta(acc, ev(100, { shiftKey: true }))).toBe(-1)
  })
  it('adds up small touchpad deltas', () => {
    const acc = { rest: 0 }
    let sum = 0
    for (let i = 0; i < 10; i++) sum += wheelDelta(acc, ev(-4))
    expect(sum).toBe(2)
    expect(acc.rest).toBeCloseTo(0, 5)
  })
  it('drops what was kept when the wheel turns back', () => {
    const acc = { rest: 0 }
    expect(wheelDelta(acc, ev(-10))).toBe(0)
    expect(wheelDelta(acc, ev(10))).toBe(0)
    expect(acc.rest).toBeCloseTo(-0.5, 5)
  })
  it('counts lines and pages', () => {
    expect(wheelDelta({ rest: 0 }, ev(-1, { deltaMode: 1 }))).toBe(2)
    expect(wheelDelta({ rest: 0 }, ev(-1, { deltaMode: 2 }))).toBe(40)
  })
})
