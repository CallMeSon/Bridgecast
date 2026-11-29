import { describe, expect, it } from 'vitest'
import { chipView, keyNotes } from './clicker-view'
import { DEFAULT_CLICKER_KEYS, type ClickerStatus } from '../../../shared/clicker'

const s: ClickerStatus = {
  enabled: true,
  active: false,
  failed: [],
  wayland: false,
  onAir: true,
  keys: [...DEFAULT_CLICKER_KEYS],
  mode: 'shortcut',
  problem: null
}
const ON = 'Clicker keys work in other apps. Click to turn off.'

describe('chipView', () => {
  it('says off, free, ready or taken, with the exact titles', () => {
    expect(chipView({ ...s, enabled: false, onAir: false })).toEqual({
      state: 'off',
      label: 'Clicker off',
      title: 'Clicker works only while Bridgecast is focused. Click to turn on.'
    })
    expect(chipView({ ...s, onAir: false })).toEqual({
      state: 'free',
      label: 'Keys free',
      title: 'Nothing is on air, so clicker keys go to other apps. Click to turn the clicker off.'
    })
    expect(chipView(s)).toEqual({ state: 'ready', label: 'Clicker', title: ON })
    expect(chipView({ ...s, active: true })).toEqual({
      state: 'taken',
      label: 'Keys taken',
      title: ON
    })
  })
})

describe('keyNotes', () => {
  const typing = 'B and . cannot be typed in other apps while Bridgecast is in the background.'
  const none = 'No keys are selected, so nothing is taken.'
  const admin = 'An app running as administrator still gets these keys.'
  const problem = 'The key helper could not start. Some apps may still get these keys.'

  it('is empty for the default keys on the shortcut path with no failures', () => {
    expect(keyNotes(s)).toEqual([])
  })
  it('adds each line only under its condition', () => {
    expect(keyNotes({ ...s, keys: ['b'] })).toEqual([typing])
    expect(keyNotes({ ...s, keys: ['period'] })).toEqual([typing])
    expect(keyNotes({ ...s, keys: [] })).toEqual([none])
    expect(keyNotes({ ...s, mode: 'exclusive' })).toEqual([admin])
    expect(keyNotes({ ...s, problem })).toEqual([problem])
    expect(keyNotes({ ...s, failed: ['Right'] })[0]).toContain('Right could not be claimed')
  })
  it('says nothing while the clicker is off', () => {
    expect(keyNotes({ ...s, enabled: false, keys: [], mode: 'exclusive' })).toEqual([])
  })
})
