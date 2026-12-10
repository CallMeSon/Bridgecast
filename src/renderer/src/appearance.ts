// Pure theme, brand scale, and accent logic. No DOM, no storage: theme.ts layers those on top.

import {
  TEXT_CONTRAST_MIN,
  UI_CONTRAST_MIN,
  contrast,
  mixHex,
  parseHex,
  reachContrast
} from './contrast'

export { contrast, parseHex }

export type ThemePref = 'system' | 'light' | 'dark'
export type Theme = 'light' | 'dark'
export type AccentId = 'orange' | 'violet' | 'blue' | 'rose' | 'sand' | 'custom'
export type PanelStyle = 'rounded' | 'square'
export type Density = 'standard' | 'compact'

/** Window inner width (px) at and above which density is `standard`; below is `compact`. */
export const DENSITY_BREAKPOINT = 1280

export const ACCENT_IDS: readonly AccentId[] = [
  'orange',
  'violet',
  'blue',
  'rose',
  'sand',
  'custom'
]

/** Fixed logo dot colour (`SIGNAL` in DESIGN.md). Never follows the accent preset. */
export const SIGNAL_HEX = '#f26f1c'

/** Panel surface per theme for legacy theme; equals `--panel` in tokens.css. */
export const PANEL: Record<Theme, string> = { light: '#ffffff', dark: '#1c1d27' }

/** Untitled UI panel (`--bc-card` / `bg-primary_alt`) and page (`--bc-page` / `bg-secondary_alt`) surfaces. */
export const UNTITLED_PANEL: Record<Theme, string> = { light: '#ffffff', dark: PANEL.dark }
export const UNTITLED_PAGE: Record<Theme, string> = { light: '#fafafa', dark: '#13141b' }

export interface AccentTokens {
  /** Rings and tints. */
  accent: string
  /** Surface behind text or a knob; often equal to `accent`. */
  fill: string
  /** Accent as text on the panel. */
  ink: string
  /** Text on `fill`. */
  on: string
}

export const BRAND_STEPS = [25, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const
export type BrandStep = (typeof BRAND_STEPS)[number]
export type BrandScale = Record<BrandStep, string>

export function parseThemePref(v: unknown): ThemePref {
  return v === 'light' || v === 'dark' || v === 'system' ? v : 'system'
}

export function parseAccent(v: unknown): AccentId {
  return typeof v === 'string' && (ACCENT_IDS as readonly string[]).includes(v)
    ? (v as AccentId)
    : 'orange'
}

export function resolveTheme(pref: ThemePref, systemDark: boolean): Theme {
  return pref === 'system' ? (systemDark ? 'dark' : 'light') : pref
}

export function parsePanelStyle(v: unknown): PanelStyle {
  return v === 'square' ? 'square' : 'rounded'
}

export function densityFor(width: number): Density {
  return width >= DENSITY_BREAKPOINT ? 'standard' : 'compact'
}

const same = (accent: string, ink: string, on: string): AccentTokens => ({
  accent,
  fill: accent,
  ink,
  on
})

export const DEFAULT_ACCENT_HEX = '#2160d4'

export const ACCENTS: Record<AccentId, Record<Theme, AccentTokens>> = {
  orange: {
    light: { accent: '#e5600e', fill: '#f58236', ink: '#9a4208', on: '#1a0a00' },
    dark: same('#f26f1c', '#ff9d5e', '#1a0a00')
  },
  violet: {
    light: { accent: '#9a3fd0', fill: '#9333c8', ink: '#8226b5', on: '#ffffff' },
    dark: same('#a99cff', '#b9aeff', '#16112f')
  },
  blue: {
    light: { accent: '#0a83a8', fill: '#087595', ink: '#086a87', on: '#ffffff' },
    dark: same('#82b2ff', '#98c0ff', '#08193a')
  },
  rose: {
    light: { accent: '#c22a8f', fill: '#b92487', ink: '#a31c76', on: '#ffffff' },
    dark: same('#e3a3d2', '#ebb6dd', '#2b0f25')
  },
  sand: {
    light: { accent: '#b87503', fill: '#f5b027', ink: '#7d4e00', on: '#1f1300' },
    dark: same('#dcc283', '#e5cf9d', '#241a07')
  },
  // Placeholder until a hex is stored; see deriveAccent.
  custom: {
    light: same(DEFAULT_ACCENT_HEX, '#1c55bd', '#ffffff'),
    dark: same('#82b2ff', '#98c0ff', '#08193a')
  }
}

/** Untitled UI 12-step brand scales per preset (DESIGN.md + Untitled UI palettes). */
export const BRAND_SCALES: Record<Exclude<AccentId, 'custom'>, BrandScale> = {
  orange: {
    25: '#fefaf5',
    50: '#fef6ee',
    100: '#fdead7',
    200: '#f9dbaf',
    300: '#f7b27a',
    400: '#f38744',
    500: '#ef6820',
    600: '#e04f16',
    700: '#b93815',
    800: '#932f19',
    900: '#772917',
    950: '#511c10'
  },
  violet: {
    25: '#fbfaff',
    50: '#f5f3ff',
    100: '#ede9fe',
    200: '#ddd6fe',
    300: '#c4b5fd',
    400: '#a78bfa',
    500: '#8b5cf6',
    600: '#7c3aed',
    700: '#6d28d9',
    800: '#5b21b6',
    900: '#4c1d95',
    950: '#2e1065'
  },
  blue: {
    25: '#f5faff',
    50: '#eff6ff',
    100: '#dbeafe',
    200: '#bfdbfe',
    300: '#93c5fd',
    400: '#60a5fa',
    500: '#3b82f6',
    600: '#2563eb',
    700: '#1d4ed8',
    800: '#1e40af',
    900: '#1e3a8a',
    950: '#172554'
  },
  rose: {
    25: '#fff5f6',
    50: '#fff1f2',
    100: '#ffe4e6',
    200: '#fecdd3',
    300: '#fda4af',
    400: '#fb7185',
    500: '#f43f5e',
    600: '#e11d48',
    700: '#be123c',
    800: '#9f1239',
    900: '#881337',
    950: '#4c0519'
  },
  sand: {
    25: '#fffcf5',
    50: '#fffbeb',
    100: '#fef3c7',
    200: '#fde68a',
    300: '#fcd34d',
    400: '#fbbf24',
    500: '#f59e0b',
    600: '#d97706',
    700: '#b45309',
    800: '#92400e',
    900: '#78350f',
    950: '#451a03'
  }
}

export interface BrandSemanticSteps {
  bgBrandSolid: BrandStep
  bgBrandSolidHover: BrandStep
  focusRing: BrandStep
  borderBrand: BrandStep
  textBrandSecondary: BrandStep | null
  textBrandTertiary: BrandStep | null
  fgBrandPrimary: BrandStep
  utilityBrand500: BrandStep
}

function firstPassingStep(
  scale: BrandScale,
  candidates: readonly BrandStep[],
  bg: string,
  min: number,
  fallback: BrandStep
): BrandStep {
  return candidates.find((step) => contrast(scale[step], bg) >= min) ?? fallback
}

const DARK_STEPS_FROM_500: readonly BrandStep[] = [500, 400, 300, 200, 100, 50, 25]
const DARK_STEPS_FROM_400: readonly BrandStep[] = [400, 300, 200, 100, 50, 25]
const LIGHT_STEPS_FROM_600: readonly BrandStep[] = [600, 700, 800, 900, 950]
const LIGHT_STEPS_FROM_500: readonly BrandStep[] = [500, 600, 700, 800, 900, 950]
const LIGHT_STEPS_FROM_700: readonly BrandStep[] = [700, 800, 900, 950]

/**
 * Picks the lowest passing step in `scale` for each semantic brand token so WCAG contrast rules
 * (`>= 4.5:1` for text, `>= 3:1` for focus rings, borders and icons) hold without altering the
 * scale values themselves.
 */
export function resolveBrandSemantics(scale: BrandScale, theme: Theme): BrandSemanticSteps {
  const panel = UNTITLED_PANEL[theme]
  const bgBrandSolid = firstPassingStep(
    scale,
    LIGHT_STEPS_FROM_600,
    '#ffffff',
    TEXT_CONTRAST_MIN,
    950
  )
  const solidIdx = BRAND_STEPS.indexOf(bgBrandSolid)
  const darkerSteps = BRAND_STEPS.slice(solidIdx + 1) as readonly BrandStep[]
  const bgBrandSolidHover = firstPassingStep(
    scale,
    darkerSteps.length ? darkerSteps : [bgBrandSolid],
    '#ffffff',
    TEXT_CONTRAST_MIN,
    bgBrandSolid
  )

  if (theme === 'light') {
    const focusRing = firstPassingStep(scale, LIGHT_STEPS_FROM_500, panel, UI_CONTRAST_MIN, 950)
    return {
      bgBrandSolid,
      bgBrandSolidHover,
      focusRing,
      borderBrand: focusRing,
      textBrandSecondary: firstPassingStep(
        scale,
        LIGHT_STEPS_FROM_700,
        panel,
        TEXT_CONTRAST_MIN,
        950
      ),
      textBrandTertiary: firstPassingStep(
        scale,
        LIGHT_STEPS_FROM_600,
        panel,
        TEXT_CONTRAST_MIN,
        950
      ),
      fgBrandPrimary: firstPassingStep(scale, LIGHT_STEPS_FROM_600, panel, UI_CONTRAST_MIN, 950),
      utilityBrand500: firstPassingStep(
        scale,
        LIGHT_STEPS_FROM_500,
        scale[50],
        UI_CONTRAST_MIN,
        950
      )
    }
  }

  return {
    bgBrandSolid,
    bgBrandSolidHover,
    focusRing: firstPassingStep(scale, DARK_STEPS_FROM_500, panel, UI_CONTRAST_MIN, 25),
    borderBrand: firstPassingStep(scale, DARK_STEPS_FROM_400, panel, UI_CONTRAST_MIN, 25),
    textBrandSecondary: null,
    textBrandTertiary: null,
    fgBrandPrimary: firstPassingStep(scale, DARK_STEPS_FROM_500, panel, UI_CONTRAST_MIN, 25),
    utilityBrand500: firstPassingStep(scale, DARK_STEPS_FROM_500, scale[950], UI_CONTRAST_MIN, 25)
  }
}

/** Derives a 12-step Untitled UI brand scale (`25..950`) from an arbitrary custom `#rrggbb` hex. */
export function deriveBrandScale(hex: string): BrandScale {
  const base = parseHex(hex) ?? DEFAULT_ACCENT_HEX
  return {
    25: mixHex(base, '#ffffff', 0.96),
    50: mixHex(base, '#ffffff', 0.92),
    100: mixHex(base, '#ffffff', 0.84),
    200: mixHex(base, '#ffffff', 0.68),
    300: mixHex(base, '#ffffff', 0.5),
    400: mixHex(base, '#ffffff', 0.25),
    500: mixHex(base, '#ffffff', 0.1),
    600: base,
    700: mixHex(base, '#000000', 0.18),
    800: mixHex(base, '#000000', 0.34),
    900: mixHex(base, '#000000', 0.48),
    950: mixHex(base, '#000000', 0.66)
  }
}

/**
 * Tokens for a user chosen colour that still meet the contrast rules: the ring is the colour
 * pushed to 3:1 on the panel, the fill keeps 4.5:1 against its text, the ink reaches 4.5:1.
 */
export function deriveAccent(hex: string, theme: Theme): AccentTokens {
  const panel = PANEL[theme]
  const away = theme === 'light' ? '#000000' : '#ffffff'
  const accent = reachContrast(hex, away, panel, 3)
  const ink = reachContrast(hex, away, panel, 4.5)
  const on = contrast('#ffffff', hex) >= contrast('#000000', hex) ? '#ffffff' : '#000000'
  const fill = reachContrast(hex, on === '#ffffff' ? '#000000' : '#ffffff', on, 4.5)
  return { accent, fill, ink, on }
}
