import * as path from 'path'
import { isInside } from './slide-protocol'

/** The renderer's own origin: all app windows load `out/renderer` over it, not `file://`. */
export const APP_SCHEME = 'app'
export const APP_HOST = 'bridgecast'
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`

const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  json: 'application/json',
  wasm: 'application/wasm',
  map: 'application/json'
}

/** Content type of a servable renderer file; null when the extension is not whitelisted. */
export function appMime(file: string): string | null {
  const ext = path.extname(file).slice(1).toLowerCase()
  return Object.prototype.hasOwnProperty.call(MIME, ext) ? MIME[ext] : null
}

export function appUrl(file: string, hash?: string): string {
  return `${APP_ORIGIN}/${file}${hash ? `#${hash}` : ''}`
}

/** `app://bridgecast/<path>` to a file under `root`, or the HTTP status that refuses it. */
export function resolveAppRequest(
  url: string,
  root: string
): { file: string } | { status: 400 | 403 | 404 } {
  // Parsed by hand: `new URL` folds `..` away before it could be refused.
  const m = /^app:\/\/([^/?#]*)([^?#]*)/.exec(url)
  if (!m || m[1] !== APP_HOST) return { status: 400 }
  let decoded: string
  try {
    decoded = decodeURIComponent(m[2])
  } catch {
    return { status: 400 }
  }
  const segments = decoded.split('/').filter((s) => s !== '')
  if (segments.some((s) => s === '..' || s.includes('\\') || s.includes('\0'))) {
    return { status: 403 }
  }
  const file = path.join(root, ...(segments.length ? segments : ['index.html']))
  if (!isInside(root, file) || !appMime(file)) return { status: 403 }
  return { file }
}

/**
 * The `access-control-allow-origin` of a slide file: the app's own origin (or the dev server),
 * never `*`, so no web page can read deck files.
 */
export function slideCorsOrigin(origin: string | null, devUrl: string | undefined): string | null {
  if (origin === APP_ORIGIN) return origin
  if (!origin || !devUrl) return null
  try {
    return new URL(devUrl).origin === origin ? origin : null
  } catch {
    return null
  }
}
