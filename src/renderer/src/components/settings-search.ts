import type { SettingsPart } from './settings-parts'

/**
 * The parts with only the rows that match: every word of the query stands in the part's name, the
 * row's name or its text. A card or part with no such row is left out.
 */
export function searchSettings(parts: readonly SettingsPart[], query: string): SettingsPart[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return parts.flatMap((part) => {
    const cards = part.cards.flatMap((card) => {
      const rows = card.rows.filter((row) => {
        const text = `${part.title} ${row.title} ${row.description ?? ''}`.toLowerCase()
        return words.every((w) => text.includes(w))
      })
      return rows.length ? [{ ...card, rows }] : []
    })
    return cards.length ? [{ ...part, cards }] : []
  })
}
