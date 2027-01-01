import { describe, expect, it } from 'vitest'
import { settingsStep } from './settings-keys'

const press = (key: string): string | undefined =>
  settingsStep({ key, target: null } as KeyboardEvent)?.type

describe('settingsStep', () => {
  it('passes on Next, Previous and Black only', () => {
    expect(['PageDown', 'PageUp', ' ', 'ArrowRight', 'b', '.'].map(press)).toEqual([
      'next',
      'prev',
      'next',
      'next',
      'toggleBlack',
      'toggleBlack'
    ])
    expect(['f', 'k', 'n', 'd', 'Escape'].map(press)).toEqual(Array(5).fill(undefined))
  })
})
