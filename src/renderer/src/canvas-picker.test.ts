import { describe, expect, it } from 'vitest'
import { customProposal } from './canvas-picker'

describe('customProposal', () => {
  const hd = { width: 1920, height: 1080 }

  it('waits for both fields', () => {
    expect(customProposal('', '', hd)).toEqual({ kind: 'empty' })
    expect(customProposal('2000', '', hd)).toEqual({ kind: 'empty' })
    expect(customProposal('', '1000', null)).toEqual({ kind: 'empty' })
  })

  it('proposes a new size, rounding odd sides down', () => {
    expect(customProposal('2000', '1000', hd)).toEqual({
      kind: 'change',
      canvas: { width: 2000, height: 1000 },
      rounded: false
    })
    expect(customProposal('2001', '1001', hd)).toEqual({
      kind: 'change',
      canvas: { width: 2000, height: 1000 },
      rounded: true
    })
    // No event override yet: choosing the size in force by default is still a change.
    expect(customProposal('1920', '1080', null).kind).toBe('change')
  })

  it('proposes nothing when the size is already in force', () => {
    expect(customProposal('1920', '1080', hd)).toEqual({ kind: 'same', canvas: hd, rounded: false })
    expect(customProposal('1921', '1081', hd)).toEqual({ kind: 'same', canvas: hd, rounded: true })
  })

  it('names a too-large size at once and a too-small one only when the typing is over', () => {
    expect(customProposal('10', '10', hd)).toEqual({ kind: 'invalid', now: false })
    // "144" is on the way to 1440.
    expect(customProposal('2560', '144', hd)).toEqual({ kind: 'invalid', now: false })
    expect(customProposal('7680', '4320', hd)).toEqual({ kind: 'invalid', now: true })
    expect(customProposal('9000', '', hd)).toEqual({ kind: 'invalid', now: true })
  })
})
