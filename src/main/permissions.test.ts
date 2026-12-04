import { describe, expect, it } from 'vitest'
import { isOwnOrigin, permissionAllowed } from './permissions'

const DEV = 'http://localhost:5173'

describe('isOwnOrigin', () => {
  it('refuses the pop-out page', () => {
    expect(permissionAllowed('media', 'app://bridgecast/popout.html', undefined)).toBe(false)
    expect(permissionAllowed('media', `${DEV}/popout.html`, DEV)).toBe(false)
  })

  it('accepts the dev server origin, and refuses file: pages', () => {
    expect(isOwnOrigin('file:///', undefined)).toBe(false)
    expect(isOwnOrigin('file:///C:/app/out/renderer/index.html', '')).toBe(false)
    expect(isOwnOrigin('http://localhost:5173', DEV)).toBe(true)
    expect(isOwnOrigin('http://localhost:5173/#/output', DEV)).toBe(true)
  })

  it('accepts full app page URLs (what the request handler passes) and no look-alikes', () => {
    expect(isOwnOrigin('app://bridgecast/index.html', undefined)).toBe(true)
    expect(isOwnOrigin('app://bridgecast/index.html#/output', DEV)).toBe(true)
    expect(permissionAllowed('media', 'app://bridgecast/index.html#/output', undefined)).toBe(true)
    for (const url of [
      'app://bridgecast.evil/index.html',
      'app://x@bridgecast/index.html',
      'app://:p@bridgecast/index.html',
      'app://bridgecast:80/index.html',
      'app://evil/app://bridgecast/',
      'https://bridgecast/index.html'
    ]) {
      expect(isOwnOrigin(url, DEV), url).toBe(false)
    }
  })

  it('accepts a full dev server page URL', () => {
    expect(isOwnOrigin(`${DEV}/index.html#/output`, `${DEV}/`)).toBe(true)
  })

  it('accepts the app origin and no other app: host', () => {
    expect(isOwnOrigin('app://bridgecast', undefined)).toBe(true)
    expect(isOwnOrigin('app://bridgecast/', undefined)).toBe(true)
    expect(isOwnOrigin('app://evil/', undefined)).toBe(false)
    expect(isOwnOrigin('app://bridgecast:1/', undefined)).toBe(false)
  })

  it('refuses other origins, other ports and everything when there is no dev server', () => {
    expect(isOwnOrigin('https://example.com', DEV)).toBe(false)
    expect(isOwnOrigin('http://localhost:9999', DEV)).toBe(false)
    expect(isOwnOrigin('http://localhost:5173', undefined)).toBe(false)
    expect(isOwnOrigin('http://localhost:5173', '')).toBe(false)
    expect(isOwnOrigin('slide://abc', DEV)).toBe(false)
    expect(isOwnOrigin('', DEV)).toBe(false)
    expect(isOwnOrigin('not a url', DEV)).toBe(false)
  })
})

describe('permissionAllowed', () => {
  it('allows media and speaker-selection for own origins only', () => {
    expect(permissionAllowed('media', 'app://bridgecast/index.html', undefined)).toBe(true)
    expect(permissionAllowed('speaker-selection', 'app://bridgecast/index.html', undefined)).toBe(
      true
    )
    expect(permissionAllowed('media', 'https://example.com', DEV)).toBe(false)
    expect(permissionAllowed('speaker-selection', 'https://example.com', DEV)).toBe(false)
  })

  it('allows display-capture (tab capture of a web deck page) for own origins only', () => {
    expect(permissionAllowed('display-capture', 'app://bridgecast/index.html', undefined)).toBe(
      true
    )
    expect(permissionAllowed('display-capture', 'http://localhost:5173/', DEV)).toBe(true)
    expect(permissionAllowed('display-capture', 'https://example.com', DEV)).toBe(false)
  })

  it('refuses every other permission, even for own origins', () => {
    for (const p of ['geolocation', 'notifications', 'clipboard-read', 'openExternal']) {
      expect(permissionAllowed(p, 'app://bridgecast/index.html', undefined)).toBe(false)
    }
  })
})
