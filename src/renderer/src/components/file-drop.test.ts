import { describe, expect, it } from 'vitest'
import { deckBox } from './file-drop'

describe('deckBox', () => {
  const panel = { left: 10, top: 20, width: 700, height: 500 }
  it('stops above a Key visual below the list', () => {
    const kv = { left: 10, top: 320, width: 700, height: 200 }
    expect(deckBox(panel, kv, false)).toEqual({ left: 14, top: 24, width: 692, height: 292 })
  })
  it('stops left of a Key visual column', () => {
    const kv = { left: 486, top: 20, width: 224, height: 500 }
    expect(deckBox(panel, kv, true)).toEqual({ left: 14, top: 24, width: 468, height: 492 })
  })
  it('never grows past a short panel that scrolls', () => {
    const kv = { left: 10, top: 900, width: 700, height: 56 }
    expect(deckBox(panel, kv, false).height).toBe(492)
  })
})
