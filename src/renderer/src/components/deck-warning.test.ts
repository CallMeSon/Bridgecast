import { describe, expect, it } from 'vitest'
import { fontWarning } from '../../../shared/fonts'
import { deckWarningLabel } from './deck-warning'

describe('deckWarningLabel', () => {
  it('returns "Check fonts" for missing-font warnings', () => {
    const msg = fontWarning(['Calibri', 'Segoe UI'])!
    expect(deckWarningLabel(msg)).toBe('Check fonts')
  })

  it('returns a short generic label for non-font warnings', () => {
    expect(deckWarningLabel('Slide 3 had an unsupported effect.')).toBe('Check deck')
  })
})
