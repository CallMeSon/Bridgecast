import { describe, expect, it } from 'vitest'
import { rebaselineAfterResize, type ResizeFacts } from './resize'

const facts: ResizeFacts = {
  hasBaseline: true,
  cleanBefore: true,
  hostChanged: true,
  touchedInWindow: false,
  sameShape: true
}

describe('rebaselineAfterResize', () => {
  it('takes the new proportions after a pure resize', () => {
    expect(rebaselineAfterResize(facts)).toBe(true)
  })

  it.each([
    ['no baseline', { hasBaseline: false }],
    ['already modified', { cleanBefore: false }],
    ['the host did not change size', { hostChanged: false }],
    ['the user acted in the window (sash drag, add, remove, move)', { touchedInWindow: true }],
    ['the structure differs (a panel closed)', { sameShape: false }]
  ])('keeps the baseline: %s', (_name, patch) => {
    expect(rebaselineAfterResize({ ...facts, ...patch })).toBe(false)
  })
})
