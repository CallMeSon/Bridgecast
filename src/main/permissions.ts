import { APP_HOST, APP_SCHEME } from './app-protocol'

/**
 * Media permissions. Chromium hides audio output labels (and refuses
 * `setSinkId`) without them, so the app's own pages get `media` and
 * `speaker-selection`; `display-capture` is what a `chromeMediaSource: 'tab'`
 * capture of a web deck page asks for. Nothing else is granted, and no other
 * origin gets anything (web deck pages have their own deny-by-default session).
 */
const ALLOWED = new Set(['media', 'speaker-selection', 'display-capture'])

/** The app's own pages: `app://bridgecast`, a `file:` page, or the dev server. */
export function isOwnOrigin(origin: string, devUrl: string | undefined): boolean {
  if (origin.startsWith('file:')) return true
  try {
    // An origin or a full page URL: the permission request handler passes the latter.
    const url = new URL(origin)
    if (url.pathname === '/popout.html') return false
    if (url.protocol === `${APP_SCHEME}:`) {
      // `URL.origin` is "null" for a custom scheme. `host` includes any port.
      return url.host === APP_HOST && !url.username && !url.password
    }
    return !!devUrl && url.origin === new URL(devUrl).origin
  } catch {
    return false
  }
}

export function permissionAllowed(
  permission: string,
  origin: string,
  devUrl: string | undefined
): boolean {
  return ALLOWED.has(permission) && isOwnOrigin(origin, devUrl)
}
