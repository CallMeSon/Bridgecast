import { describe, expect, it } from 'vitest'
import { positionParts, soundFits } from './transport'

describe('positionParts', () => {
  it('pads to two digits', () => {
    expect(positionParts(2, 12)).toEqual(['03', '12'])
    expect(positionParts(0, 3)).toEqual(['01', '03'])
  })
  it('widens to three digits for 100+ slides', () => {
    expect(positionParts(4, 120)).toEqual(['005', '120'])
  })
})

describe('soundFits', () => {
  it('fits only when the whole group stays on the row', () => {
    expect(soundFits(0, 450, 300, false)).toBe(true)
    expect(soundFits(788, 450, 300, false)).toBe(true)
    expect(soundFits(787, 450, 300, false)).toBe(false)
    expect(soundFits(770, 450, 300, true)).toBe(true)
  })
})
