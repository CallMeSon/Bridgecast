import { describe, expect, it } from 'vitest'
import { releasesFocus } from './blur-on-mouse-up'

const host = (inside: boolean): { closest: () => unknown } => ({
  closest: () => (inside ? {} : null)
})

describe('releasesFocus', () => {
  it('releases on the console', () => {
    expect(releasesFocus(host(false))).toBe(true)
  })
  it('keeps focus inside a dialog or a no-shortcuts panel', () => {
    expect(releasesFocus(host(true))).toBe(false)
  })
  it('asks for dialogs and no-shortcuts panels', () => {
    let asked = ''
    releasesFocus({ closest: (s) => ((asked = s), null) })
    for (const s of ['dialog', '[role=alertdialog]', '[data-no-shortcuts]'])
      expect(asked).toContain(s)
  })
})
