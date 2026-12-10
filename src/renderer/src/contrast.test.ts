import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  ACCENT_IDS,
  BRAND_SCALES,
  UNTITLED_PAGE,
  UNTITLED_PANEL,
  deriveBrandScale,
  resolveBrandSemantics,
  type AccentId,
  type Theme
} from './appearance'
import {
  TEXT_CONTRAST_MIN,
  UI_CONTRAST_MIN,
  contrast,
  luminance,
  meetsTextContrast,
  meetsUiContrast,
  mixHex,
  parseHex,
  reachContrast
} from './contrast'

const THEMES: readonly Theme[] = ['light', 'dark']
const PRESET_IDS: readonly Exclude<AccentId, 'custom'>[] = [
  'orange',
  'violet',
  'blue',
  'rose',
  'sand'
]

// Untitled UI neutral and error scales (from untitled-theme.css / DESIGN.md).
const NEUTRAL = {
  50: '#fafafa',
  300: '#d4d4d4',
  400: '#a3a3a3',
  500: '#737373',
  600: '#525252',
  700: '#404040',
  900: '#171717'
} as const

const RED = {
  400: '#f87171',
  500: '#ef4444',
  600: '#dc2626'
} as const

// Token values are read from the stylesheet itself so these pairs cannot drift from it.
const read = (file: string): string => readFileSync(new URL(file, import.meta.url), 'utf8')
// The dark surfaces are aliases of tokens.css neutrals, so both sheets are read.
const THEME_CSS = read('./styles/tokens.css') + read('./styles/untitled-theme.css')

interface CssBlock {
  selectors: string[]
  declarations: Map<string, string>
}

/** Splits a stylesheet into blocks (nested ones included), keeping each block's own declarations. */
function parseCssBlocks(css: string): CssBlock[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const blocks: CssBlock[] = []
  const stack: CssBlock[] = []
  let header = ''
  for (const ch of source) {
    if (ch === '{') {
      const block: CssBlock = {
        selectors: header
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        declarations: new Map()
      }
      blocks.push(block)
      stack.push(block)
      header = ''
    } else if (ch === '}') {
      stack.pop()
      header = ''
    } else if (ch === ';') {
      const match = /^(--[\w-]+)\s*:\s*([\s\S]+)$/.exec(header.trim())
      if (match) stack[stack.length - 1]?.declarations.set(match[1], match[2].trim())
      header = ''
    } else {
      header += ch
    }
  }
  return blocks
}

/**
 * Declarations that apply in `theme`: the root `@theme` block plus that theme's override blocks,
 * later blocks winning. Accent-specific blocks are skipped (the default accent is orange).
 */
function themeTokens(theme: Theme): Map<string, string> {
  const tokens = new Map<string, string>()
  for (const block of parseCssBlocks(THEME_CSS)) {
    const applies = block.selectors.some(
      (s) =>
        s.startsWith('@theme') ||
        (s.includes(`[data-theme='${theme}']`) &&
          !s.includes('[data-accent') &&
          !s.includes('[data-trigger'))
    )
    if (!applies) continue
    for (const [name, value] of block.declarations) tokens.set(name, value)
  }
  return tokens
}

/** Follows `var(--token)` chains; throws when a token is missing or circular. */
function tokenValue(tokens: Map<string, string>, name: string): string {
  const seen = new Set<string>()
  let current = name
  while (!seen.has(current)) {
    seen.add(current)
    const raw = tokens.get(current)
    if (raw === undefined) throw new Error(`missing ${current} in untitled-theme.css`)
    const alias = /^var\(\s*(--[\w-]+)\s*\)$/.exec(raw.trim())
    if (!alias) return raw.trim()
    current = alias[1]
  }
  throw new Error(`circular token ${name} in untitled-theme.css`)
}

describe('contrast math', () => {
  it('computes WCAG extremes and mid-grey luminance', () => {
    expect(luminance('#000000')).toBe(0)
    expect(luminance('#ffffff')).toBe(1)
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrast('#ffffff', '#ffffff')).toBeCloseTo(1, 5)
    expect(contrast('#737373', '#ffffff')).toBeGreaterThan(4.5)
  })

  it('parses short and long hex strings', () => {
    expect(parseHex('#ABC')).toBe('#aabbcc')
    expect(parseHex('  #12AB34  ')).toBe('#12ab34')
    expect(parseHex('#12345')).toBeNull()
    expect(parseHex('rgb(0,0,0)')).toBeNull()
    expect(parseHex(null)).toBeNull()
  })

  it('mixes hex colours and reaches target contrast', () => {
    expect(mixHex('#000000', '#ffffff', 0)).toBe('#000000')
    expect(mixHex('#000000', '#ffffff', 1)).toBe('#ffffff')
    const reached = reachContrast('#f59e0b', '#000000', '#ffffff', TEXT_CONTRAST_MIN)
    expect(meetsTextContrast(reached, '#ffffff')).toBe(true)
    expect(meetsUiContrast('#ef6820', '#ffffff')).toBe(true)
  })
})

describe('Untitled UI preset contrast', () => {
  for (const id of PRESET_IDS) {
    for (const theme of THEMES) {
      describe(`${id} (${theme})`, () => {
        const scale = BRAND_SCALES[id]
        const sem = resolveBrandSemantics(scale, theme)
        const panel = UNTITLED_PANEL[theme]
        const page = UNTITLED_PAGE[theme]

        it('passes >= 4.5:1 for bg-brand-solid and hover against white text', () => {
          expect(contrast('#ffffff', scale[sem.bgBrandSolid])).toBeGreaterThanOrEqual(
            TEXT_CONTRAST_MIN
          )
          expect(contrast('#ffffff', scale[sem.bgBrandSolidHover])).toBeGreaterThanOrEqual(
            TEXT_CONTRAST_MIN
          )
        })

        it('passes >= 4.5:1 for brand text on panel and page', () => {
          const textSecondary =
            sem.textBrandSecondary !== null ? scale[sem.textBrandSecondary] : NEUTRAL[300]
          const textTertiary =
            sem.textBrandTertiary !== null ? scale[sem.textBrandTertiary] : NEUTRAL[400]
          expect(contrast(textSecondary, panel)).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN)
          expect(contrast(textSecondary, page)).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN)
          expect(contrast(textTertiary, panel)).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN)
        })

        it('passes >= 3:1 for focus ring, brand border, and brand fg on panel and page', () => {
          expect(contrast(scale[sem.focusRing], panel)).toBeGreaterThanOrEqual(UI_CONTRAST_MIN)
          expect(contrast(scale[sem.focusRing], page)).toBeGreaterThanOrEqual(UI_CONTRAST_MIN)
          expect(contrast(scale[sem.borderBrand], panel)).toBeGreaterThanOrEqual(UI_CONTRAST_MIN)
          expect(contrast(scale[sem.fgBrandPrimary], panel)).toBeGreaterThanOrEqual(UI_CONTRAST_MIN)
        })

        it('passes badge contrast on utility-brand-50', () => {
          const badgeBg = theme === 'light' ? scale[50] : scale[950]
          const badgeText = theme === 'light' ? scale[700] : scale[300]
          const badgeIcon = scale[sem.utilityBrand500]
          expect(contrast(badgeText, badgeBg)).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN)
          expect(contrast(badgeIcon, badgeBg)).toBeGreaterThanOrEqual(UI_CONTRAST_MIN)
        })
      })
    }
  }

  it('pins expected lowest passing steps for orange and sand remaps', () => {
    // Orange: brand-600 (#e04f16) is 3.96:1 vs #fff, so bg-brand-solid remaps to brand-700.
    expect(resolveBrandSemantics(BRAND_SCALES.orange, 'light').bgBrandSolid).toBe(700)
    expect(resolveBrandSemantics(BRAND_SCALES.orange, 'light').focusRing).toBe(500)
    expect(resolveBrandSemantics(BRAND_SCALES.orange, 'dark').bgBrandSolid).toBe(700)
    expect(resolveBrandSemantics(BRAND_SCALES.orange, 'dark').focusRing).toBe(500)

    // Sand: brand-600 (#d97706) is 3.19:1 vs #fff and brand-500 (#f59e0b) is 2.15:1 vs #fff.
    expect(resolveBrandSemantics(BRAND_SCALES.sand, 'light').bgBrandSolid).toBe(700)
    expect(resolveBrandSemantics(BRAND_SCALES.sand, 'light').focusRing).toBe(600)
    expect(resolveBrandSemantics(BRAND_SCALES.sand, 'dark').bgBrandSolid).toBe(700)
    expect(resolveBrandSemantics(BRAND_SCALES.sand, 'dark').focusRing).toBe(500)

    // Violet, blue, rose: brand-600 >= 4.5:1 vs #fff and brand-500 >= 3:1 vs #fff.
    for (const id of ['violet', 'blue', 'rose'] as const) {
      expect(resolveBrandSemantics(BRAND_SCALES[id], 'light').bgBrandSolid).toBe(600)
      expect(resolveBrandSemantics(BRAND_SCALES[id], 'light').focusRing).toBe(500)
    }
  })

  it('covers all ACCENT_IDS (presets + derived custom extremes)', () => {
    expect(ACCENT_IDS).toContain('custom')
    for (const hex of [
      '#ff0000',
      '#00ff00',
      '#ffff00',
      '#000000',
      '#ffffff',
      '#808080',
      '#f26f1c'
    ]) {
      const scale = deriveBrandScale(hex)
      for (const theme of THEMES) {
        const sem = resolveBrandSemantics(scale, theme)
        const panel = UNTITLED_PANEL[theme]
        expect(contrast('#ffffff', scale[sem.bgBrandSolid])).toBeGreaterThanOrEqual(
          TEXT_CONTRAST_MIN
        )
        expect(contrast(scale[sem.focusRing], panel)).toBeGreaterThanOrEqual(UI_CONTRAST_MIN)
      }
    }
  })

  it('passes neutral and error semantic pairs in light and dark', () => {
    expect(contrast(NEUTRAL[900], UNTITLED_PANEL.light)).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN)
    expect(contrast(NEUTRAL[700], UNTITLED_PANEL.light)).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN)
    expect(contrast(NEUTRAL[600], UNTITLED_PANEL.light)).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN)
    expect(contrast(RED[600], UNTITLED_PANEL.light)).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN)
    expect(contrast('#ffffff', RED[600])).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN)
    expect(contrast(RED[500], UNTITLED_PANEL.light)).toBeGreaterThanOrEqual(UI_CONTRAST_MIN)

    expect(contrast(NEUTRAL[50], UNTITLED_PANEL.dark)).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN)
    expect(contrast(NEUTRAL[300], UNTITLED_PANEL.dark)).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN)
    expect(contrast(NEUTRAL[400], UNTITLED_PANEL.dark)).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN)
    expect(contrast(RED[400], UNTITLED_PANEL.dark)).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN)
    expect(contrast(RED[400], UNTITLED_PANEL.dark)).toBeGreaterThanOrEqual(UI_CONTRAST_MIN)
  })

  it('passes >= 3:1 for border-control (neutral-500) on panel and page in light and dark', () => {
    const borderControl = NEUTRAL[500]
    expect(contrast(borderControl, UNTITLED_PANEL.light)).toBeGreaterThanOrEqual(UI_CONTRAST_MIN)
    expect(contrast(borderControl, UNTITLED_PAGE.light)).toBeGreaterThanOrEqual(UI_CONTRAST_MIN)
    expect(contrast(borderControl, UNTITLED_PANEL.dark)).toBeGreaterThanOrEqual(UI_CONTRAST_MIN)
    expect(contrast(borderControl, UNTITLED_PAGE.dark)).toBeGreaterThanOrEqual(UI_CONTRAST_MIN)
    // Confirm the immediately lighter/darker neutral steps fall below 3:1
    expect(contrast(NEUTRAL[400], UNTITLED_PANEL.light)).toBeLessThan(UI_CONTRAST_MIN)
    expect(contrast(NEUTRAL[600], UNTITLED_PANEL.dark)).toBeLessThan(UI_CONTRAST_MIN)
  })
})

describe('untitled-theme.css token pairs', () => {
  it('passes >= 3:1 for the toggle off edge against panel and page in both themes', () => {
    for (const theme of THEMES) {
      const tokens = themeTokens(theme)
      const edge = tokenValue(tokens, '--color-border-control')
      expect(contrast(edge, tokenValue(tokens, '--bc-card'))).toBeGreaterThanOrEqual(
        UI_CONTRAST_MIN
      )
      expect(contrast(edge, tokenValue(tokens, '--bc-page'))).toBeGreaterThanOrEqual(
        UI_CONTRAST_MIN
      )
    }
  })

  it('passes >= 3:1 for border-primary against panel and page in both themes', () => {
    for (const theme of THEMES) {
      const tokens = themeTokens(theme)
      // The parser must resolve each theme's own surfaces, not a neighbour's.
      expect(tokenValue(tokens, '--bc-card')).toBe(UNTITLED_PANEL[theme])
      expect(tokenValue(tokens, '--bc-page')).toBe(UNTITLED_PAGE[theme])
      const border = tokenValue(tokens, '--color-border-primary')
      expect(contrast(border, tokenValue(tokens, '--bc-card'))).toBeGreaterThanOrEqual(
        UI_CONTRAST_MIN
      )
      expect(contrast(border, tokenValue(tokens, '--bc-page'))).toBeGreaterThanOrEqual(
        UI_CONTRAST_MIN
      )
    }
  })

  it('passes >= 4.5:1 for white text on bg-error-solid and its hover in both themes', () => {
    for (const theme of THEMES) {
      const tokens = themeTokens(theme)
      expect(
        contrast('#ffffff', tokenValue(tokens, '--color-bg-error-solid'))
      ).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN)
      expect(
        contrast('#ffffff', tokenValue(tokens, '--color-bg-error-solid_hover'))
      ).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN)
    }
  })
})
