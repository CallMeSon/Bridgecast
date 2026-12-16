import { describe, expect, it } from 'vitest'
import { kvLayout } from './kv-layout'

describe('kvLayout', () => {
  it('keeps the full drop zone in a tall panel', () => {
    expect(kvLayout(360, 818, 'list').kv).toBe('full')
    expect(kvLayout(360, 818, 'grid').kv).toBe('full')
  })
  it('turns the Key visual into one row when the panel is short', () => {
    expect(kvLayout(600, 368, 'list').kv).toBe('row')
    expect(kvLayout(600, 268, 'grid').kv).toBe('row')
    expect(kvLayout(300, 228, 'list').kv).toBe('row')
  })
  it('puts the Key visual beside the list in a wide panel', () => {
    expect(kvLayout(900, 820, 'list').kv).toBe('side')
    expect(kvLayout(1000, 240, 'grid').kv).toBe('side')
    expect(kvLayout(639, 820, 'list').kv).toBe('full')
    expect(kvLayout(1000, 180, 'list').kv).toBe('row')
  })
  it('reserves a full row or card for the list', () => {
    expect(kvLayout(600, 368, 'list').listMin).toBe(52)
    // 2 columns of 284px: tile 160 + 50 text + 16 padding
    expect(kvLayout(600, 368, 'grid').listMin).toBe(226)
  })
})
