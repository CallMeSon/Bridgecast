import { describe, expect, it } from 'vitest'
import { wheelZoomFactor } from './use-monitor-zoom'

describe('wheelZoomFactor', () => {
  it('one 100-unit notch is x1.1 in, 1/1.1 out', () => {
    expect(wheelZoomFactor(-100, 0, 500)).toBeCloseTo(1.1, 6)
    expect(wheelZoomFactor(100, 0, 500)).toBeCloseTo(1 / 1.1, 6)
  })
  it('clamps a huge delta to one notch', () => {
    expect(wheelZoomFactor(-1200, 0, 500)).toBeCloseTo(1.1, 6)
  })
  it('lines count 16 px each, pages the box height', () => {
    expect(wheelZoomFactor(-3, 1, 500)).toBeCloseTo(Math.exp((48 * Math.log(1.1)) / 100), 6)
    expect(wheelZoomFactor(-1, 2, 50)).toBeCloseTo(Math.exp((50 * Math.log(1.1)) / 100), 6)
  })
  it('a trackpad pinch stays proportional', () => {
    expect(wheelZoomFactor(-2, 0, 500)).toBeCloseTo(Math.exp((2 * Math.log(1.1)) / 100), 6)
  })
})
