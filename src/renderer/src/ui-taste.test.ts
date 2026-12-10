import { describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'

const RENDERER_SRC = __dirname

/**
 * Legacy Base UI files on `main` that predate the `DESIGN.md` `## Do not` rules.
 * New `.tsx` files must have zero violations; do not add new entries here.
 */
const LEGACY_ALLOWLIST: Record<string, string> = {
  'components/ui/alert.tsx': 'legacy Base UI component using var() arbitrary classes',
  'components/ui/badge.tsx': 'legacy Base UI component with arbitrary icon size',
  'components/ui/dropdown-menu.tsx':
    'legacy Base UI component with arbitrary min-w and inset shadow',
  'components/ui/popover.tsx': 'legacy Base UI component with fixed popover width',
  'components/ui/select.tsx': 'legacy Base UI component using var() arbitrary classes',
  'components/ui/slider.tsx': 'legacy Base UI component with 18px seek thumb',
  'components/ui/switch.tsx': 'legacy Base UI component with fixed track/thumb px dimensions',
  'components/ui/toast.tsx': 'legacy Base UI component using var() arbitrary shadow',
  'components/ui/toggle-group.tsx': 'legacy Base UI component with 3px padding and var() shadow',
  'components/ui/toggle.tsx': 'legacy Base UI component using var() arbitrary shadow',
  'components/ui/tooltip.tsx': 'legacy Base UI component using var() arbitrary shadow'
}

// Verbatim Untitled CLI output keeps its own class strings (owner rule: no look edits); ui-v2-guards.test.ts still checks wrappers.
const CLI_DIRS = ['application/', 'base/', 'foundations/', 'shared-assets/'].map(
  (d) => 'components/ui-v2/' + d
)

const ARBITRARY_UNIT_RE = /-\[\d+(?:\.\d+)?(?:px|rem)\]/
const GRADIENT_RE = /\bbg-gradient\b|linear-gradient\(/
const ARBITRARY_SHADOW_RE = /\bshadow-\[/

function collectTsxFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(full))
    } else if (entry.name.endsWith('.tsx')) {
      results.push(full)
    }
  }
  return results
}

describe('ui-taste guard', () => {
  it('forbids arbitrary px/rem Tailwind values, gradients, and shadow-[...] in new renderer .tsx files', () => {
    const violations: string[] = []
    for (const file of collectTsxFiles(RENDERER_SRC)) {
      const rel = path.relative(RENDERER_SRC, file).split(path.sep).join('/')
      if (rel in LEGACY_ALLOWLIST || CLI_DIRS.some((d) => rel.startsWith(d))) continue
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
      lines.forEach((line, idx) => {
        if (ARBITRARY_UNIT_RE.test(line)) {
          violations.push(`${rel}:${idx + 1} arbitrary px/rem value`)
        }
        if (GRADIENT_RE.test(line)) {
          violations.push(`${rel}:${idx + 1} gradient`)
        }
        if (ARBITRARY_SHADOW_RE.test(line)) {
          violations.push(`${rel}:${idx + 1} shadow-[...]`)
        }
      })
    }
    expect(violations).toEqual([])
  })
})
