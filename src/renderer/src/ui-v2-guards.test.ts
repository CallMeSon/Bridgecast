import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const RENDERER_DIR = dirname(fileURLToPath(import.meta.url))
const RENDERER_ROOT = resolve(RENDERER_DIR, '..')
const SRC_ROOT = resolve(RENDERER_DIR, '../..')
const REPO_ROOT = resolve(SRC_ROOT, '..')

function walkFiles(dir: string, exts: readonly string[]): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, exts))
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full)
    }
  }
  return out
}

function relPath(abs: string): string {
  return relative(REPO_ROOT, abs).replace(/\\/g, '/')
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function isTestFile(path: string): boolean {
  return path.endsWith('.test.ts') || path.endsWith('.test.tsx')
}

function uiV2Files(exts: readonly string[]): string[] {
  return [
    ...walkFiles(resolve(RENDERER_DIR, 'components/ui-v2'), exts),
    ...walkFiles(resolve(RENDERER_DIR, 'components/icons'), exts),
    ...walkFiles(resolve(RENDERER_DIR, 'gallery'), exts)
  ].filter((f) => !isTestFile(f))
}

// Legacy files deferred from deletion until Phase 6 cleanup.
const LEGACY_MONO_ALLOWLIST = new Set([
  'src/renderer/src/components/ui/input.tsx', // removed in Phase 6
  'src/renderer/src/components/ui/kbd.tsx', // removed in Phase 6
  'src/renderer/src/styles/app.css', // removed in Phase 6
  'src/renderer/src/styles/tokens.css' // removed in Phase 6
])

// Legacy stylesheets in src/renderer/src/styles/ removed in Phase 6.
const LEGACY_STYLE_ALLOWLIST = new Set([
  'src/renderer/src/styles/app.css', // removed in Phase 6
  'src/renderer/src/styles/dock.css', // removed in Phase 6
  'src/renderer/src/styles/output.css', // removed in Phase 6
  'src/renderer/src/styles/tokens.css' // removed in Phase 6
])

// First-pass hand-ported UI v2 and gallery files that still import @phosphor-icons/react.
// Every entry is replaced in Phase 2.1/2.2 when components are re-added via the Untitled CLI.
const UI_V2_PHOSPHOR_ALLOWLIST = new Set([
  'src/renderer/src/components/ui-v2/badge.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/button-group.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/button.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/dropdown.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/featured-icon.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/input.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/modal.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/notification.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/number-input.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/search-input.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/select.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/tabs.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/gallery/FeedbackSections.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/gallery/FormSections.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/gallery/Gallery.tsx' // replaced in Phase 2.1/2.2
])

// First-pass hand-ported UI v2 and gallery files that still contain arbitrary Tailwind values.
// Every entry is replaced in Phase 2.1/2.2 when components are re-added via the Untitled CLI.
const UI_V2_TASTE_ALLOWLIST = new Set([
  'src/renderer/src/components/ui-v2/badge.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/button-group.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/button.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/checkbox.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/dropdown.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/empty-state.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/featured-icon.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/input.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/modal.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/notification.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/number-input.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/progress-bar.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/radio-group.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/search-input.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/select.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/slider.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/tabs.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/components/ui-v2/tooltip.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/gallery/FeedbackSections.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/gallery/FormSections.tsx', // replaced in Phase 2.1/2.2
  'src/renderer/src/gallery/Gallery.tsx' // replaced in Phase 2.1/2.2
])

// Explicit exceptions for `react-aria-components` imports outside `components/ui-v2/**`.
// Every entry must document why it exists and when it is removed.
const RAC_IMPORT_EXCEPTIONS: Readonly<Record<string, string>> = {
  'src/renderer/src/gallery/FormSections.tsx':
    'First-pass gallery renders an inline static ListBox specimen for Select; replaced in Phase 2.1/2.2.'
}

const THEME_FILE = 'src/renderer/src/styles/untitled-theme.css'

describe('UI v2 guardrails', () => {
  it('(a) forbids monospace fonts anywhere in src/renderer outside legacy Phase 6 allowlist', () => {
    const monoPattern =
      /\b(?:monospace|ui-monospace|font-mono)\b|--font-mono\b|Cascadia Mono|Roboto Mono|SFMono-Regular|Courier New|\bConsolas\b/i
    const files = walkFiles(RENDERER_ROOT, ['.css', '.ts', '.tsx', '.html']).filter(
      (f) => !isTestFile(f)
    )
    const violations: string[] = []
    for (const f of files) {
      const rel = relPath(f)
      if (LEGACY_MONO_ALLOWLIST.has(rel)) continue
      const content = stripComments(readFileSync(f, 'utf8'))
      if (monoPattern.test(content)) violations.push(rel)
    }
    expect(violations).toEqual([])
  })

  it('(b) forbids @phosphor-icons/react and lucide-react in ui-v2 code outside Phase 2.1/2.2 allowlist', () => {
    const bannedIconImport =
      /(?:from\s+['"](?:@phosphor-icons\/react|lucide-react)|import\s*\(\s*['"](?:@phosphor-icons\/react|lucide-react)|require\s*\(\s*['"](?:@phosphor-icons\/react|lucide-react))/
    const files = uiV2Files(['.ts', '.tsx'])
    const violations: string[] = []
    for (const f of files) {
      const rel = relPath(f)
      if (UI_V2_PHOSPHOR_ALLOWLIST.has(rel)) continue
      const content = stripComments(readFileSync(f, 'utf8'))
      if (bannedIconImport.test(content)) violations.push(rel)
    }
    expect(violations).toEqual([])
  })

  it('(c) restricts react-aria-components imports to components/ui-v2/** outside explicit exceptions', () => {
    const racImport =
      /(?:from\s+['"]react-aria-components|import\s*\(\s*['"]react-aria-components|require\s*\(\s*['"]react-aria-components)/
    const files = walkFiles(SRC_ROOT, ['.ts', '.tsx']).filter((f) => !isTestFile(f))
    const violations: string[] = []
    for (const f of files) {
      const rel = relPath(f)
      if (rel.startsWith('src/renderer/src/components/ui-v2/')) continue
      if (rel in RAC_IMPORT_EXCEPTIONS) continue
      const content = stripComments(readFileSync(f, 'utf8'))
      if (racImport.test(content)) violations.push(rel)
    }
    expect(violations).toEqual([])
  })

  it('(d) forbids arbitrary Tailwind values, gradients, and shadow-[ in ui-v2 code outside Phase 2.1/2.2 allowlist', () => {
    const arbitraryValuePattern =
      /(?:^|[\s"'`:])(?:[a-z0-9-]+-)\[\s*-?\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|dvh|dvw|ch|ex|cm|mm|in|pt|pc|ms|s|deg|rad|turn|fr)?(?:\b|[\s_)\]])/i
    const gradientPattern = /\bbg-gradient(?:-[a-z0-9]+)*\b|\bbg-linear(?:-[a-z0-9]+)*\b|\blinear-gradient\s*\(/i
    const arbitraryShadowPattern = /\bshadow-\[/
    const files = uiV2Files(['.ts', '.tsx', '.css'])
    const violations: string[] = []
    for (const f of files) {
      const rel = relPath(f)
      if (UI_V2_TASTE_ALLOWLIST.has(rel)) continue
      const content = stripComments(readFileSync(f, 'utf8'))
      const reasons: string[] = []
      if (arbitraryValuePattern.test(content)) reasons.push('arbitrary Tailwind value')
      if (gradientPattern.test(content)) reasons.push('gradient')
      if (arbitraryShadowPattern.test(content)) reasons.push('arbitrary shadow-[')
      if (reasons.length > 0) violations.push(`${rel} (${reasons.join(', ')})`)
    }
    expect(violations).toEqual([])
  })

  it('(e) forbids raw colour literals in new UI v2 files outside the theme file', () => {
    // Matches #rgb / #rgba / #rrggbb / #rrggbbaa and rgb()/rgba()/hsl()/hsla()/oklch()/oklab()
    const colorLiteralPattern =
      /(?:^|[^\w&])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\b(?:rgb|rgba|hsl|hsla|oklch|oklab)\s*\(/
    const scopedFiles = [
      ...walkFiles(resolve(RENDERER_DIR, 'styles'), ['.css']),
      ...uiV2Files(['.css', '.ts', '.tsx'])
    ].filter((f) => existsSync(f) && !isTestFile(f))

    const violations: string[] = []
    for (const f of scopedFiles) {
      const rel = relPath(f)
      if (rel === THEME_FILE || LEGACY_STYLE_ALLOWLIST.has(rel)) continue
      const content = stripComments(readFileSync(f, 'utf8'))
      if (colorLiteralPattern.test(content)) violations.push(rel)
    }
    expect(violations).toEqual([])
  })
})
