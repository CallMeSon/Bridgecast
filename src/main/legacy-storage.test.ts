import { describe, expect, it } from 'vitest'
import { LEGACY_KEYS, pickLegacyKeys } from './legacy-storage'

const KEYS = [
  'theme',
  'accent',
  'accent-custom',
  'reduce-motion',
  'app-tour',
  'home-view',
  'home-guide',
  'prepare-view',
  'panel-layout',
  'panel-tab',
  'panel-open'
]

describe('pickLegacyKeys', () => {
  it('keeps exactly the whitelisted keys with string values', () => {
    expect([...LEGACY_KEYS]).toEqual(KEYS)
    const all = Object.fromEntries(KEYS.map((k) => [k, `v-${k}`]))
    expect(pickLegacyKeys({ ...all, other: 'x' })).toEqual(all)
    expect(pickLegacyKeys({ theme: 1, accent: null, 'panel-tab': 'info' })).toEqual({
      'panel-tab': 'info'
    })
  })
})
