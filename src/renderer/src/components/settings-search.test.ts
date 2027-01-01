import { describe, expect, it } from 'vitest'
import { PARTS, type SettingsCard, type SettingsPart } from './settings-parts'
import { searchSettings } from './settings-search'

const part = (id: string, cards: SettingsCard[]): SettingsPart => ({
  ...PARTS.find((p) => p.id === id)!,
  cards
})
const row = (title: string, description?: string): SettingsCard['rows'][number] => ({
  id: title,
  title,
  description,
  control: null
})
const parts = [
  part('appearance', [{ rows: [row('Theme', 'Auto follows Windows.'), row('Accent')] }]),
  part('sound', [{ rows: [row('Audio device'), row('Monitor device')], note: 'note' }])
]
const found = (query: string): string[] =>
  searchSettings(parts, query).flatMap((p) =>
    p.cards.flatMap((c) => c.rows.map((r) => `${p.id}/${r.title}`))
  )

describe('searchSettings', () => {
  it('finds a row by its name and by its text, in any case', () => {
    expect(found('ACC')).toEqual(['appearance/Accent'])
    expect(found('follows windows')).toEqual(['appearance/Theme'])
  })
  it('finds every row of a part by the part’s name', () => {
    expect(found('sound')).toEqual(['sound/Audio device', 'sound/Monitor device'])
  })
  it('wants every word', () => {
    expect(found('sound monitor')).toEqual(['sound/Monitor device'])
    expect(found('theme monitor')).toEqual([])
  })
  it('keeps the card’s note and leaves empty parts out', () => {
    const [sound, ...rest] = searchSettings(parts, 'monitor')
    expect(rest).toEqual([])
    expect(sound.cards[0].note).toBe('note')
  })
  it('finds nothing', () => {
    expect(found('zebra')).toEqual([])
  })
})
