import { describe, expect, it } from 'vitest'
import { clampNumber, getDecimalPlaces, normalizePercent, stepNumber } from './number-input-math'

describe('number-input-math', () => {
  it('clamps values to min/max bounds and handles NaN', () => {
    expect(clampNumber(50, 0, 100)).toBe(50)
    expect(clampNumber(-10, 0, 100)).toBe(0)
    expect(clampNumber(250, 0, 100)).toBe(100)
    expect(clampNumber(Number.NaN, 10, 100)).toBe(10)
    expect(clampNumber(Number.NaN)).toBe(0)
  })

  it('steps integer and fractional values without floating-point drift', () => {
    expect(stepNumber(60, 1, 1, 1, 120)).toBe(61)
    expect(stepNumber(120, 1, 1, 1, 120)).toBe(120)
    expect(stepNumber(0.1, 2, 0.1, 0, 1)).toBe(0.3)
    expect(stepNumber(0.3, -1, 0.1, 0, 1)).toBe(0.2)
  })

  it('counts decimal places of step sizes', () => {
    expect(getDecimalPlaces(1)).toBe(0)
    expect(getDecimalPlaces(0.5)).toBe(1)
    expect(getDecimalPlaces(0.25)).toBe(2)
  })

  it('normalizes slider percentages within [0, 1]', () => {
    expect(normalizePercent(50, 0, 100)).toBe(0.5)
    expect(normalizePercent(-10, 0, 100)).toBe(0)
    expect(normalizePercent(150, 0, 100)).toBe(1)
    expect(normalizePercent(50, 100, 100)).toBe(0)
  })
})
