/** Short label on the deck row and grid card for a saved import warning. */
export function deckWarningLabel(message: string): string {
  return /\bfonts?\b/i.test(message) ? 'Check fonts' : 'Check deck'
}
