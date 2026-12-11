import { describe, expect, it } from 'vitest'
import { kvLayout } from './kv-layout'

describe('kvLayout', () => {
  it('keeps the full drop zone in a tall panel', () => {
    expect(kvLayout(360, 818, 'list').kv).toBe('full')
    expect(kvLayout(360, 818, 'grid').kv).toBe('full')
  })
  it('turns the Key visual into one row when the panel is short', () => {
    expect(kvLayout(660, 368, 'list').kv).toBe('row')
    expect(kvLayout(660, 268, 'grid').kv).toBe('row')
    expect(kvLayout(300, 228, 'list').kv).toBe('row')
  })
  it('reserves a full row or card for the list', () => {
    expect(kvLayout(660, 368, 'list').listMin).toBe(52)
    // 2 columns of 314px: tile 177 + 50 text + 16 padding
    expect(kvLayout(660, 368, 'grid').listMin).toBe(243)
  })
})
