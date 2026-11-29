import { describe, expect, it } from 'vitest'
import { BOOST_HINT, boosted } from './volume'

describe('volume boost', () => {
  it('is boosted only above 100', () => {
    expect(boosted(100)).toBe(false)
    expect(boosted(101)).toBe(true)
  })
  it('has the exact hint copy', () => {
    expect(BOOST_HINT).toBe('Above 100% boosts the sound and can distort loud parts.')
  })
})
