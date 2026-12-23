import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ACCENTS,
  ACCENT_IDS,
  BRAND_SCALES,
  BRAND_STEPS,
  DEFAULT_ACCENT_HEX,
  DENSITY_BREAKPOINT,
  PANEL,
  SIGNAL_HEX,
  contrast,
  densityFor,
  deriveAccent,
  parseAccent,
  parseHex,
  parsePanelStyle,
  parseThemePref,
  resolveBrandSemantics,
  resolveTheme,
  type AccentId,
  type AccentTokens,
  type Theme
} from './appearance'

const THEMES: Theme[] = ['light', 'dark']
const PRESET_IDS: readonly Exclude<AccentId, 'custom'>[] = [
  'orange',
  'violet',
  'blue',
  'rose',
  'sand'
]

const PINNED_DARK: Record<AccentId, AccentTokens> = {
  orange: { accent: '#f26f1c', fill: '#f26f1c', ink: '#ff9d5e', on: '#1a0a00' },
  violet: { accent: '#a99cff', fill: '#a99cff', ink: '#b9aeff', on: '#16112f' },
  blue: { accent: '#82b2ff', fill: '#82b2ff', ink: '#98c0ff', on: '#08193a' },
  rose: { accent: '#e3a3d2', fill: '#e3a3d2', ink: '#ebb6dd', on: '#2b0f25' },
  sand: { accent: '#dcc283', fill: '#dcc283', ink: '#e5cf9d', on: '#241a07' },
  custom: { accent: '#82b2ff', fill: '#82b2ff', ink: '#98c0ff', on: '#08193a' }
}

function readCss(rel: string): string {
  const dir = dirname(fileURLToPath(import.meta.url))
  return readFileSync(resolve(dir, rel), 'utf8')
}

function cssBlock(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const startRe = new RegExp(`${escaped}\\s*\\{`, 'g')
  const vars: Record<string, string> = {}
  for (const m of css.matchAll(startRe)) {
    let depth = 1
    let i = (m.index ?? 0) + m[0].length
    const start = i
    while (i < css.length && depth > 0) {
      if (css[i] === '{') depth++
      else if (css[i] === '}') depth--
      i++
    }
    const body = css.slice(start, i - 1).replace(/\/\*[\s\S]*?\*\//g, '')
    for (const line of body.split(';')) {
      const prop = /^\s*(--[\w-]+)\s*:\s*(.+?)\s*$/s.exec(line)
      if (prop) vars[prop[1]] = prop[2].replace(/\s+/g, ' ').trim()
    }
  }
  return vars
}

describe('appearance parsing', () => {
  it('falls back for unknown values', () => {
    expect(parseThemePref('banana')).toBe('system')
    expect(parseThemePref(null)).toBe('system')
    expect(parseThemePref('dark')).toBe('dark')
    expect(parseAccent(undefined)).toBe('orange')
    expect(parseAccent('chartreuse')).toBe('orange')
    expect(parseAccent('rose')).toBe('rose')
    expect(parseAccent('custom')).toBe('custom')
  })

  it('resolves system against the OS', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme('dark', false)).toBe('dark')
  })

  it('lists six accents in order', () => {
    expect(ACCENT_IDS).toEqual(['orange', 'violet', 'blue', 'rose', 'sand', 'custom'])
  })

  it('parses hex', () => {
    expect(parseHex('#ABC')).toBe('#aabbcc')
    expect(parseHex('#12ab34')).toBe('#12ab34')
    expect(parseHex('red')).toBeNull()
    expect(parseHex(5)).toBeNull()
  })

  it('parses panel style with rounded as default', () => {
    expect(parsePanelStyle('rounded')).toBe('rounded')
    expect(parsePanelStyle('square')).toBe('square')
    expect(parsePanelStyle(null)).toBe('rounded')
    expect(parsePanelStyle(undefined)).toBe('rounded')
    expect(parsePanelStyle('flat')).toBe('rounded')
    expect(parsePanelStyle(42)).toBe('rounded')
  })

  it('computes density at the 1280 px breakpoint', () => {
    expect(DENSITY_BREAKPOINT).toBe(1280)
    expect(densityFor(1024)).toBe('compact')
    expect(densityFor(1279)).toBe('compact')
    expect(densityFor(1280)).toBe('standard')
    expect(densityFor(1440)).toBe('standard')
    expect(densityFor(1920)).toBe('standard')
  })
})

describe('contrast', () => {
  it('matches the WCAG extremes', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrast('#ffffff', '#ffffff')).toBeCloseTo(1, 5)
  })
})

describe('accent presets', () => {
  for (const id of ACCENT_IDS) {
    for (const theme of THEMES) {
      it(`${id} ${theme} passes AA`, () => {
        const t = ACCENTS[id][theme]
        expect(contrast(t.ink, PANEL[theme])).toBeGreaterThanOrEqual(4.5)
        expect(contrast(t.on, t.fill)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(t.accent, PANEL[theme])).toBeGreaterThanOrEqual(3)
      })
    }
  }

  it('keeps dark values pinned and unchanged', () => {
    expect(PANEL.dark).toBe('#171717')
    for (const id of ACCENT_IDS) {
      expect(ACCENTS[id].dark).toEqual(PINNED_DARK[id])
    }
  })

  it('separates custom default from blue', () => {
    expect(DEFAULT_ACCENT_HEX).toBe('#2160d4')
    expect(ACCENTS.custom).not.toBe(ACCENTS.blue)
    expect(ACCENTS.custom.light).toEqual({
      accent: '#2160d4',
      fill: '#2160d4',
      ink: '#1c55bd',
      on: '#ffffff'
    })
    expect(ACCENTS.blue.light).toEqual({
      accent: '#0a83a8',
      fill: '#087595',
      ink: '#086a87',
      on: '#ffffff'
    })
  })

  it('matches tokens.css across all presets and themes', () => {
    const css = readCss('styles/tokens.css')
    const rootVars = cssBlock(css, ':root')
    expect(rootVars['--accent-fill']).toBe('var(--accent)')
    expect(rootVars['--accent-edge']).toBe('var(--accent-fill)')

    for (const theme of THEMES) {
      const themeVars = cssBlock(css, `:root[data-theme='${theme}']`)
      expect(themeVars['--panel']).toBeUndefined() // one neutral block for both themes
      if (theme === 'light') expect(themeVars['--accent-edge']).toBe('var(--accent)')
      else expect(themeVars['--accent-edge']).toBeUndefined()

      for (const id of PRESET_IDS) {
        const vars = cssBlock(css, `:root[data-theme='${theme}'][data-accent='${id}']`)
        const expected = ACCENTS[id][theme]
        expect(vars['--accent']).toBe(expected.accent)
        expect(vars['--accent-fill'] ?? vars['--accent']).toBe(expected.fill)
        expect(vars['--accent-ink']).toBe(expected.ink)
        expect(vars['--on-accent']).toBe(expected.on)
      }
    }
  })

  it('matches untitled-theme.css brand scales and semantic remaps for all presets', () => {
    const css = readCss('styles/untitled-theme.css')
    const themeVars = cssBlock(css, '@theme static')
    const darkVars = cssBlock(css, ":root[data-theme='dark']")

    expect(themeVars['--bc-signal']).toBe(SIGNAL_HEX)
    expect(darkVars['--bc-signal']).toBeUndefined()

    // Default @theme holds the orange scale
    for (const step of BRAND_STEPS) {
      expect(themeVars[`--color-brand-${step}`]).toBe(BRAND_SCALES.orange[step])
    }

    const orangeLight = resolveBrandSemantics(BRAND_SCALES.orange, 'light')
    expect(themeVars['--color-bg-brand-solid']).toBe(
      `var(--color-brand-${orangeLight.bgBrandSolid})`
    )
    expect(themeVars['--color-bg-brand-solid_hover']).toBe(
      `var(--color-brand-${orangeLight.bgBrandSolidHover})`
    )
    expect(themeVars['--color-focus-ring']).toBe(`var(--color-brand-${orangeLight.focusRing})`)
    expect(themeVars['--color-utility-brand-500']).toBe(
      `var(--color-brand-${orangeLight.utilityBrand500})`
    )

    for (const id of ['violet', 'blue', 'rose', 'sand'] as const) {
      const accentVars = cssBlock(css, `:root[data-accent='${id}']`)
      const lightVars = cssBlock(css, `:root[data-theme='light'][data-accent='${id}']`)
      expect(accentVars['--bc-signal']).toBeUndefined()
      expect(lightVars['--bc-signal']).toBeUndefined()

      for (const step of BRAND_STEPS) {
        expect(accentVars[`--color-brand-${step}`]).toBe(BRAND_SCALES[id][step])
      }

      const semLight = resolveBrandSemantics(BRAND_SCALES[id], 'light')
      expect(accentVars['--color-bg-brand-solid']).toBe(
        `var(--color-brand-${semLight.bgBrandSolid})`
      )
      expect(accentVars['--color-bg-brand-solid_hover']).toBe(
        `var(--color-brand-${semLight.bgBrandSolidHover})`
      )
      expect(lightVars['--color-focus-ring'] ?? themeVars['--color-focus-ring']).toBe(
        `var(--color-brand-${semLight.focusRing})`
      )
      expect(lightVars['--color-utility-brand-500']).toBe(
        `var(--color-brand-${semLight.utilityBrand500})`
      )
    }
  })

  it('derived custom colours pass AA, including extremes', () => {
    for (const hex of [
      '#ff0000',
      '#00ff00',
      '#ffff00',
      '#000000',
      '#ffffff',
      '#808080',
      '#f26f1c'
    ]) {
      for (const theme of THEMES) {
        const t = deriveAccent(hex, theme)
        expect(contrast(t.ink, PANEL[theme])).toBeGreaterThanOrEqual(4.5)
        expect(contrast(t.on, t.fill)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(t.accent, PANEL[theme])).toBeGreaterThanOrEqual(3)
      }
    }
  })
})
