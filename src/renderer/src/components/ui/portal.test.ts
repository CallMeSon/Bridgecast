import { describe, expect, it } from 'vitest'
import { leftWindow } from './portal'

describe('leftWindow', () => {
  const a = {} as Element
  const b = {} as Element
  it('is true only when a panel goes from one window body to another', () => {
    expect(leftWindow(a, b)).toBe(true)
    expect(leftWindow(a, a)).toBe(false)
    expect(leftWindow(null, b)).toBe(false)
    expect(leftWindow(a, null)).toBe(false)
  })
})
