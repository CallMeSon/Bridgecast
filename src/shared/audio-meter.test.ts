import { describe, expect, it } from 'vitest'
import {
  clipLatchStep,
  dbFill,
  formatDb,
  formatDeckDb,
  meterFill,
  meterStep,
  peakHoldStep,
  rms,
  toDb,
  zoneOf
} from './audio-meter'
import { operatorPlays } from './omt'

describe('toDb', () => {
  it('maps linear to dBFS, -Infinity for silence and bad input', () => {
    expect(toDb(1)).toBe(0)
    expect(toDb(0.5)).toBeCloseTo(-6.02, 2)
    expect(toDb(0)).toBe(-Infinity)
    expect(toDb(NaN)).toBe(-Infinity)
    expect(toDb(-1)).toBe(-Infinity)
  })
})

describe('zoneOf boundaries', () => {
  it('puts a level exactly on a lower edge in the zone below it, except 0 (safety)', () => {
    expect(zoneOf(0.1)).toBe('clip')
    expect(zoneOf(0)).toBe('safety')
    expect(zoneOf(-11.99)).toBe('safety')
    expect(zoneOf(-12)).toBe('target')
    expect(zoneOf(-12.01)).toBe('target')
    expect(zoneOf(-28)).toBe('low')
    expect(zoneOf(-28.01)).toBe('low')
    expect(zoneOf(-60)).toBe('noise')
    expect(zoneOf(-60.01)).toBe('noise')
    expect(zoneOf(-Infinity)).toBe('noise')
  })
})

describe('dbFill', () => {
  it('spans -60..0 and matches meterFill', () => {
    expect(dbFill(-60)).toBe(0)
    expect(dbFill(0)).toBe(1)
    expect(dbFill(-20)).toBeCloseTo(2 / 3, 5)
    for (const x of [0.001, 0.1, 1]) expect(dbFill(toDb(x))).toBeCloseTo(meterFill(x), 10)
  })
})

describe('peakHoldStep', () => {
  it('holds for 1.5 s, then falls; a new peak renews the hold', () => {
    const s = { value: 0.8, heldAt: 0 }
    expect(peakHoldStep(s, 0.3, 1400).value).toBe(0.8)
    expect(peakHoldStep(s, 0.3, 1600).value).toBeCloseTo(0.78, 10)
    expect(peakHoldStep(s, 0.9, 1600)).toEqual({ value: 0.9, heldAt: 1600 })
  })
})

describe('clipLatchStep', () => {
  it('latches at 0 dBFS and stays latched', () => {
    expect(clipLatchStep(false, 0.5)).toBe(false)
    expect(clipLatchStep(false, 1)).toBe(true)
    expect(clipLatchStep(false, 1.4)).toBe(true)
    expect(clipLatchStep(true, 0.1)).toBe(true)
  })
})

describe('dB text', () => {
  it('formats meter and deck values', () => {
    expect(formatDb(-8)).toBe('-8.0')
    expect(formatDb(-Infinity)).toBe('-∞')
    expect(formatDeckDb(400)).toBe('+12 dB')
    expect(formatDeckDb(100)).toBe('0 dB')
    expect(formatDeckDb(250)).toBe('+8 dB')
    expect(formatDeckDb(0)).toBe('-∞ dB')
  })
})

describe('rms', () => {
  it('is 0 for silence and empty blocks, the amplitude for a constant block', () => {
    expect(rms([])).toBe(0)
    expect(rms([0, 0, 0])).toBe(0)
    expect(rms([0.5, -0.5, 0.5, -0.5])).toBeCloseTo(0.5)
  })
})

describe('meterFill', () => {
  it('rests empty for silence and below the floor, full at 0 dBFS', () => {
    expect(meterFill(0)).toBe(0)
    expect(meterFill(NaN)).toBe(0)
    expect(meterFill(0.0005)).toBe(0)
    expect(meterFill(1)).toBe(1)
    expect(meterFill(2)).toBe(1)
  })
  it('puts -30 dBFS halfway', () => {
    expect(meterFill(Math.pow(10, -30 / 20))).toBeCloseTo(0.5)
  })
})

describe('meterStep', () => {
  it('rises at once and falls slowly', () => {
    expect(meterStep(0.2, 0.8)).toBe(0.8)
    expect(meterStep(0.8, 0)).toBeCloseTo(0.74)
    expect(meterStep(0.03, 0)).toBe(0)
  })
})

describe('operatorPlays', () => {
  it('plays by itself only when no output owns the sound', () => {
    expect(operatorPlays(false, false, false)).toEqual({ local: true, auto: true })
    expect(operatorPlays(true, false, false)).toEqual({ local: false, auto: false })
    expect(operatorPlays(false, true, false)).toEqual({ local: false, auto: false })
  })
  it('Monitor plays it as well, even while an output does', () => {
    expect(operatorPlays(true, true, true)).toEqual({ local: true, auto: false })
    expect(operatorPlays(false, false, true)).toEqual({ local: true, auto: true })
  })
})
