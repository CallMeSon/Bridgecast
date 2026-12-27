export * from '../../src/shared/ipc'

// On Windows WebView2, Tauri serves custom URI schemes registered with
// `register_uri_scheme_protocol("slide", ...)` at `http://slide.localhost/...`.
const SLIDE_ORIGIN =
  typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)
    ? 'http://slide.localhost'
    : 'slide://localhost'

export const SLIDE_IN_PARTS = true
export const SHOW_DECODED_AT_ONCE = true

// Deck files come from the decks folder itself (`slide_folder.rs`), once this window has read the
// check file from it. A window that cannot keeps `slide://`.
const FOLDER = 'https://bridgecast-slides.example'
const DECK_ORIGIN =
  SLIDE_ORIGIN === 'http://slide.localhost'
    ? await fetch(`${FOLDER}/folder-check.txt`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(1000)
      }).then(
        (r) => (r.ok ? FOLDER : SLIDE_ORIGIN),
        () => SLIDE_ORIGIN
      )
    : SLIDE_ORIGIN

export function slideUrl(deckId: string, file: string): string {
  return `${DECK_ORIGIN}/${deckId}/${file}`
}

export function thumbUrl(deckId: string, file: string): string {
  return `${SLIDE_ORIGIN}/${deckId}/thumbs/${file.replace(/\.png$/i, '.jpg')}`
}

export function kvImageUrl(eventId: string, file: string): string {
  return `${SLIDE_ORIGIN}/kv/${eventId}/${file}`
}

export function kvThumbUrl(eventId: string, file: string): string {
  return `${SLIDE_ORIGIN}/kv/${eventId}/thumbs/${file}`
}
