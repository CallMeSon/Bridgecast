import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { canSelfUpdate } from './platform'

const base = { packaged: true, platform: 'win32' as const, env: {}, packageType: null }

describe('canSelfUpdate for a Beta build', () => {
  it('a packaged Windows Bridgecast updates', () => {
    expect(canSelfUpdate({ ...base, appName: 'Bridgecast' })).toBe(true)
  })

  it('without a name it still updates', () => {
    expect(canSelfUpdate(base)).toBe(true)
  })

  it('Bridgecast Beta never updates', () => {
    expect(canSelfUpdate({ ...base, appName: 'Bridgecast Beta' })).toBe(false)
  })

  it('the beta package name also counts', () => {
    expect(canSelfUpdate({ ...base, appName: 'bridgecast-beta' })).toBe(false)
  })

  it('a name that only contains the letters does not', () => {
    expect(canSelfUpdate({ ...base, appName: 'Betamax Bridgecast' })).toBe(true)
  })
})

describe('Windows Beta packaging', () => {
  // win.executableName names the exe and the NSIS install folder; without its own value the
  // Beta installs into %LOCALAPPDATA%\Programs\Bridgecast, over the installed app.
  it('overrides every name that would collide with Bridgecast', () => {
    const yml = readFileSync('.github/workflows/windows-beta.yml', 'utf8')
    expect(yml).toContain('-c.appId=com.bridgecast.app.beta')
    expect(yml).toContain('-c.productName="Bridgecast Beta"')
    expect(yml).toContain('-c.win.executableName="Bridgecast Beta"')
  })
})
