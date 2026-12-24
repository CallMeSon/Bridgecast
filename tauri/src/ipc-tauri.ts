export * from '../../src/shared/ipc'

// On Windows WebView2, Tauri serves custom URI schemes registered with
// `register_uri_scheme_protocol("slide", ...)` at `http://slide.localhost/...`.
const SLIDE_ORIGIN =
  // Probe only (C).
  import.meta.env.VITE_PROBE === 'c'
    ? 'http://127.0.0.1:47613'
    : typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)
    ? 'http://slide.localhost'
    : 'slide://localhost'

export const SLIDE_IN_PARTS = true

export function slideUrl(deckId: string, file: string): string {
  return `${SLIDE_ORIGIN}/${deckId}/${file}`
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
