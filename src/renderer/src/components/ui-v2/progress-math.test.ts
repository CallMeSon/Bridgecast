import { describe, expect, it } from 'vitest'
import { clampProgressPercent, formatProgressPercent } from './progress-math'

describe('progress-math', () => {
  it('computes percentage within [0, 100]', () => {
    expect(clampProgressPercent(0)).toBe(0)
    expect(clampProgressPercent(30)).toBe(30)
    expect(clampProgressPercent(72)).toBe(72)
    expect(clampProgressPercent(100)).toBe(100)
  })

  it('clamps out-of-range values', () => {
    expect(clampProgressPercent(-20)).toBe(0)
    expect(clampProgressPercent(150)).toBe(100)
  })

  it('scales custom min and max bounds', () => {
    expect(clampProgressPercent(5, 0, 20)).toBe(25)
    expect(clampProgressPercent(15, 10, 20)).toBe(50)
    expect(clampProgressPercent(10, 10, 20)).toBe(0)
    expect(clampProgressPercent(20, 10, 20)).toBe(100)
  })

  it('handles degenerate or non-finite inputs safely', () => {
    expect(clampProgressPercent(Number.NaN)).toBe(0)
    expect(clampProgressPercent(Number.POSITIVE_INFINITY)).toBe(0)
    expect(clampProgressPercent(10, 10, 10)).toBe(100)
    expect(clampProgressPercent(5, 10, 10)).toBe(0)
    expect(clampProgressPercent(5, 20, 10)).toBe(0)
  })

  it('formats rounded percentages', () => {
    expect(formatProgressPercent(30)).toBe('30%')
    expect(formatProgressPercent(1, 0, 3)).toBe('33%')
    expect(formatProgressPercent(2, 0, 3)).toBe('67%')
    expect(formatProgressPercent(120)).toBe('100%')
  })
})
