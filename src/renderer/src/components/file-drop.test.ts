import { describe, expect, it } from 'vitest'
import { zoneBox } from './file-drop'

describe('zoneBox', () => {
  const panel = { left: 10, top: 20, width: 700, height: 500 }
  const below = { left: 10, top: 320, width: 700, height: 200 }
  const beside = { left: 486, top: 20, width: 224, height: 500 }
  it('decks: flush under the tab row, down to a Key visual below, square', () => {
    expect(zoneBox('decks', panel, below, false, '12px')).toEqual({
      left: 10,
      top: 20,
      width: 700,
      height: 300,
      borderRadius: '0px 0px 0px 0px'
    })
  })
  it('decks: rounded only in the panel corner beside a Key visual column', () => {
    expect(zoneBox('decks', panel, beside, true, '12px')).toEqual({
      left: 10,
      top: 20,
      width: 476,
      height: 500,
      borderRadius: '0px 0px 0px 12px'
    })
  })
  it('decks: a short panel that scrolls ends in both panel corners', () => {
    const kv = { left: 10, top: 900, width: 700, height: 56 }
    expect(zoneBox('decks', panel, kv, false, '12px')).toMatchObject({
      height: 500,
      borderRadius: '0px 0px 12px 12px'
    })
  })
  it('Key visual: its own block, rounded in the panel corners it touches', () => {
    expect(zoneBox('kv', panel, below, false, '12px')).toEqual({
      ...below,
      borderRadius: '0px 0px 12px 12px'
    })
    expect(zoneBox('kv', panel, beside, true, '12px')).toEqual({
      ...beside,
      borderRadius: '0px 0px 12px 0px'
    })
  })
  it('Square panel style has no radius', () => {
    expect(zoneBox('kv', panel, below, false, '0px').borderRadius).toBe('0px 0px 0px 0px')
  })
})
