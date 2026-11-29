import { describe, expect, it } from 'vitest'
import {
  CLICKER_KEYS,
  DEFAULT_CLICKER_KEYS,
  DEFAULT_GLOBAL_CLICKER,
  sanitizeClickerKeys,
  sanitizeGlobalClicker,
  shouldRegisterClicker
} from './clicker'

const base = { enabled: true, operatorOpen: true, bridgecastFocused: false, onAir: true }

describe('shouldRegisterClicker', () => {
  it('claims the keys only when on, operator open, on air and no Bridgecast window focused', () => {
    expect(shouldRegisterClicker({ ...base, onAir: false })).toBe(false)
    expect(shouldRegisterClicker(base)).toBe(true)
    expect(shouldRegisterClicker({ ...base, enabled: false })).toBe(false)
    expect(shouldRegisterClicker({ ...base, operatorOpen: false })).toBe(false)
    expect(shouldRegisterClicker({ ...base, bridgecastFocused: true })).toBe(false)
  })
})

describe('sanitizeGlobalClicker', () => {
  it('defaults on and accepts only booleans', () => {
    expect(DEFAULT_GLOBAL_CLICKER).toBe(true)
    expect(sanitizeGlobalClicker(undefined)).toBe(true)
    expect(sanitizeGlobalClicker('no')).toBe(true)
    expect(sanitizeGlobalClicker(false)).toBe(false)
    expect(sanitizeGlobalClicker(true)).toBe(true)
  })
})

describe('CLICKER_KEYS', () => {
  it('lists ten keys; arrows and page keys are on by default', () => {
    expect(DEFAULT_CLICKER_KEYS).toEqual(['pagedown', 'right', 'down', 'pageup', 'left', 'up'])
    const m = Object.fromEntries(CLICKER_KEYS.map((k) => [k.id, [k.vk, k.action.type]]))
    expect(m.pagedown).toEqual([0x22, 'next'])
    expect(m.right).toEqual([0x27, 'next'])
    expect(m.down).toEqual([0x28, 'next'])
    expect(m.pageup).toEqual([0x21, 'prev'])
    expect(m.left).toEqual([0x25, 'prev'])
    expect(m.up).toEqual([0x26, 'prev'])
    expect(m.b).toEqual([0x42, 'toggleBlack'])
    expect(m.period).toEqual([0xbe, 'toggleBlack'])
    expect(m.f5).toEqual([0x74, 'toggleBlack'])
    expect(m.escape).toEqual([0x1b, 'toggleBlack'])
    expect(CLICKER_KEYS).toHaveLength(10)
  })
})

describe('sanitizeClickerKeys', () => {
  it('keeps known ids once, in table order; an empty list stays empty', () => {
    expect(sanitizeClickerKeys(['f5', 'right', 'right', 'x', 3])).toEqual(['right', 'f5'])
    expect(sanitizeClickerKeys([])).toEqual([])
    expect(sanitizeClickerKeys(undefined)).toEqual([...DEFAULT_CLICKER_KEYS])
    expect(sanitizeClickerKeys('right')).toEqual([...DEFAULT_CLICKER_KEYS])
  })
})
