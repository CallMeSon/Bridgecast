// Decks panel view preference (list A, the default, or grid C).
// Pure parsing stays here; localStorage is reached through the guarded helpers.

export type DecksView = 'list' | 'grid'

export const DECKS_VIEW_KEY = 'decks-view'

export function parseDecksView(v: unknown): DecksView {
  return v === 'grid' ? 'grid' : 'list'
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage can be unavailable; the choice still applies for this session.
  }
}

export function loadDecksView(): DecksView {
  return parseDecksView(read(DECKS_VIEW_KEY))
}

export function saveDecksView(view: DecksView): void {
  write(DECKS_VIEW_KEY, view)
}
