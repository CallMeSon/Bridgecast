import { describe, expect, it } from 'vitest'
import { parkAt } from './park'

describe('parkAt', () => {
  it('parks left of a single display at (0, 0)', () => {
    expect(parkAt([{ x: 0, y: 0 }], 1920)).toEqual({ x: -2120, y: 0 })
  })

  it('parks left of the leftmost display and aligns with the topmost display', () => {
    expect(
      parkAt(
        [
          { x: -1920, y: -200 },
          { x: 0, y: 0 }
        ],
        1280
      )
    ).toEqual({ x: -1920 - 1280 - 200, y: -200 })
  })

  it('handles an empty display list', () => {
    expect(parkAt([], 1920)).toEqual({ x: -2120, y: 0 })
  })
})
