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
