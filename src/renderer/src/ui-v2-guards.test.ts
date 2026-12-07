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

// Legacy files deferred from deletion until Phase 6 cleanup.
const LEGACY_MONO_ALLOWLIST = new Set([
  'src/renderer/src/components/ui/input.tsx', // removed in Phase 6
  'src/renderer/src/components/ui/kbd.tsx', // removed in Phase 6
  'src/renderer/src/styles/app.css', // removed in Phase 6
  'src/renderer/src/styles/tokens.css' // removed in Phase 6
])

// Legacy files deferred from icon migration/deletion until Phase 3/4/6.
const LEGACY_ICON_ALLOWLIST = new Set([
  'src/renderer/src/PrepareView.tsx', // removed in Phase 6
  'src/renderer/src/components/ActionError.tsx', // removed in Phase 6
  'src/renderer/src/components/AddWebDialog.tsx', // removed in Phase 6
  'src/renderer/src/components/AppearanceSection.tsx', // removed in Phase 6
  'src/renderer/src/components/AudioMixer.tsx', // removed in Phase 6
  'src/renderer/src/components/CanvasPicker.tsx', // removed in Phase 6
  'src/renderer/src/components/CaptureWarning.tsx', // removed in Phase 6
  'src/renderer/src/components/ClickerChip.tsx', // removed in Phase 6
  'src/renderer/src/components/DropOverlay.tsx', // removed in Phase 6
  'src/renderer/src/components/EventCanvasDialog.tsx', // removed in Phase 6
  'src/renderer/src/components/EventTabs.tsx', // removed in Phase 6
  'src/renderer/src/components/GettingStarted.tsx', // removed in Phase 6
  'src/renderer/src/components/Header.tsx', // removed in Phase 6
  'src/renderer/src/components/HoldWarning.tsx', // removed in Phase 6
  'src/renderer/src/components/Home.tsx', // removed in Phase 6
  'src/renderer/src/components/LayoutDialog.tsx', // removed in Phase 6
  'src/renderer/src/components/Library.tsx', // removed in Phase 6
  'src/renderer/src/components/LiveDeckSound.tsx', // removed in Phase 6
  'src/renderer/src/components/MediaBar.tsx', // removed in Phase 6
  'src/renderer/src/components/NativeNotices.tsx', // removed in Phase 6
  'src/renderer/src/components/NdiSection.tsx', // removed in Phase 6
  'src/renderer/src/components/NetworkSection.tsx', // removed in Phase 6
  'src/renderer/src/components/NewEventDialog.tsx', // removed in Phase 6
  'src/renderer/src/components/OmtSection.tsx', // removed in Phase 6
  'src/renderer/src/components/OrphanDecksWarning.tsx', // removed in Phase 6
  'src/renderer/src/components/OutputMenu.tsx', // removed in Phase 6
  'src/renderer/src/components/Program.tsx', // removed in Phase 6
  'src/renderer/src/components/SectionRow.tsx', // removed in Phase 6
  'src/renderer/src/components/SettingsDialog.tsx', // removed in Phase 6
  'src/renderer/src/components/Slide.tsx', // removed in Phase 6
  'src/renderer/src/components/StatusTag.tsx', // removed in Phase 6
  'src/renderer/src/components/TransportBar.tsx', // removed in Phase 6
  'src/renderer/src/components/UpdateBanner.tsx', // removed in Phase 6
  'src/renderer/src/components/ViewMenu.tsx', // removed in Phase 6
  'src/renderer/src/components/ZoomControls.tsx', // removed in Phase 6
  'src/renderer/src/components/ui/dropdown-menu.tsx', // removed in Phase 6
  'src/renderer/src/components/ui/select.tsx', // removed in Phase 6
  'src/renderer/src/dock/HeaderActions.tsx' // removed in Phase 6
])

// Legacy stylesheets in src/renderer/src/styles/ removed in Phase 6.
const LEGACY_STYLE_ALLOWLIST = new Set([
  'src/renderer/src/styles/app.css', // removed in Phase 6
  'src/renderer/src/styles/dock.css', // removed in Phase 6
  'src/renderer/src/styles/output.css', // removed in Phase 6
  'src/renderer/src/styles/tokens.css' // removed in Phase 6
])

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

  it('(b) forbids imports of lucide-react or @untitledui/icons in src/ outside legacy allowlist', () => {
    const iconImportPattern =
      /(?:from\s+['"](?:lucide-react|@untitledui\/icons)|import\s*\(\s*['"](?:lucide-react|@untitledui\/icons)|require\s*\(\s*['"](?:lucide-react|@untitledui\/icons))/
    const files = walkFiles(SRC_ROOT, ['.ts', '.tsx']).filter((f) => !isTestFile(f))
    const violations: string[] = []
    for (const f of files) {
      const rel = relPath(f)
      if (LEGACY_ICON_ALLOWLIST.has(rel)) continue
      const content = stripComments(readFileSync(f, 'utf8'))
      if (iconImportPattern.test(content)) violations.push(rel)
    }
    expect(violations).toEqual([])
  })

  it('(c) forbids raw colour literals in new UI v2 files outside the theme file', () => {
    // Matches #rgb / #rgba / #rrggbb / #rrggbbaa and rgb()/rgba()/hsl()/hsla()/oklch()/oklab()
    const colorLiteralPattern =
      /(?:^|[^\w&])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\b(?:rgb|rgba|hsl|hsla|oklch|oklab)\s*\(/
    const scopedFiles = [
      ...walkFiles(resolve(RENDERER_DIR, 'styles'), ['.css']),
      ...walkFiles(resolve(RENDERER_DIR, 'components/ui-v2'), ['.css', '.ts', '.tsx']),
      resolve(RENDERER_DIR, 'components/icons.ts')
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
