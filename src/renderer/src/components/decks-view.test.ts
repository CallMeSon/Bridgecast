import { describe, expect, it } from 'vitest'
import { parseDecksView } from './decks-view'

describe('parseDecksView', () => {
  it('defaults to the list view and accepts only grid', () => {
    expect(parseDecksView(null)).toBe('list')
    expect(parseDecksView(undefined)).toBe('list')
    expect(parseDecksView('')).toBe('list')
    expect(parseDecksView('list')).toBe('list')
    expect(parseDecksView('grid')).toBe('grid')
    expect(parseDecksView('cards')).toBe('list')
    expect(parseDecksView(1)).toBe('list')
  })
})
