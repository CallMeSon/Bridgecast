import * as path from 'path'
import { describe, expect, it } from 'vitest'
import { appMime, appUrl, resolveAppRequest, slideCorsOrigin } from './app-protocol'

const root = path.resolve('renderer-root')
const index = { file: path.join(root, 'index.html') }

describe('resolveAppRequest', () => {
  it('serves files under the root; an empty path is index.html', () => {
    for (const url of [
      'app://bridgecast/index.html',
      'app://bridgecast/',
      'app://bridgecast',
      'app://bridgecast/index.html?x=1#/output'
    ]) {
      expect(resolveAppRequest(url, root)).toEqual(index)
    }
    expect(resolveAppRequest('app://bridgecast/assets/a%20b.js', root)).toEqual({
      file: path.join(root, 'assets', 'a b.js')
    })
  })

  it('refuses traversal, backslashes and NUL with 403', () => {
    for (const p of [
      '/../secret.js',
      '/%2e%2e/secret.js',
      '/assets/..%2f..%2fx.js',
      '/a\\..\\b.js',
      '/a%5cb.js',
      '/a%00.js'
    ]) {
      expect(resolveAppRequest(`app://bridgecast${p}`, root), p).toEqual({ status: 403 })
    }
  })

  it('answers 400 for another host, scheme, userinfo, port or a bad escape', () => {
    for (const url of [
      'app://evil/index.html',
      'file://bridgecast/index.html',
      'app://user@bridgecast/index.html',
      'app://bridgecast:80/index.html',
      'app://bridgecast/%zz.js',
      'junk'
    ]) {
      expect(resolveAppRequest(url, root), url).toEqual({ status: 400 })
    }
  })

  it('serves whitelisted extensions only', () => {
    const ok = 'html js mjs css woff woff2 ttf png jpg jpeg svg ico json wasm map'.split(' ')
    for (const ext of ok) {
      expect(resolveAppRequest(`app://bridgecast/a.${ext}`, root)).toHaveProperty('file')
    }
    for (const p of ['/a.exe', '/a.ts', '/a', '/assets/', '/a.constructor']) {
      expect(resolveAppRequest(`app://bridgecast${p}`, root), p).toEqual({ status: 403 })
    }
  })
})

describe('appMime, appUrl, slideCorsOrigin', () => {
  it('maps extensions to content types', () => {
    expect(appMime('x.mjs')).toBe('text/javascript')
    expect(appMime('a.woff2')).toBe('font/woff2')
    expect(appMime('a.exe')).toBeNull()
  })

  it('builds app URLs with the hash as a fragment', () => {
    expect(appUrl('index.html', '/output?role=omt')).toBe(
      'app://bridgecast/index.html#/output?role=omt'
    )
    expect(appUrl('index.html', '')).toBe('app://bridgecast/index.html')
  })

  it('allows only the app origin, and the dev origin when there is one', () => {
    const dev = 'http://localhost:5173/'
    expect(slideCorsOrigin('app://bridgecast', undefined)).toBe('app://bridgecast')
    expect(slideCorsOrigin('http://localhost:5173', dev)).toBe('http://localhost:5173')
    expect(slideCorsOrigin('http://localhost:5173', undefined)).toBeNull()
    expect(slideCorsOrigin('https://evil', dev)).toBeNull()
    expect(slideCorsOrigin('null', dev)).toBeNull()
    expect(slideCorsOrigin(null, dev)).toBeNull()
  })
})
