import { describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'

const SRC_ROOT = path.resolve(__dirname, '..', '..')
const UI_V2_DIR = path.join('renderer', 'src', 'components', 'ui-v2')

/**
 * Explicit allowlist of files outside `components/ui-v2` permitted to import
 * `react-aria-components`. Keep empty unless the owner approves an exception.
 */
const ALLOWED_IMPORTS: Record<string, string> = {}

function collectSourceFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full))
    } else if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    ) {
      results.push(full)
    }
  }
  return results
}

const IMPORT_RE =
  /(?:import|export)\s+[^'"]*['"]react-aria-components['"]|from\s+['"]react-aria-components['"]/

describe('ui-imports guard', () => {
  it('forbids importing react-aria-components outside components/ui-v2', () => {
    const violations: string[] = []
    for (const file of collectSourceFiles(SRC_ROOT)) {
      const rel = path.relative(SRC_ROOT, file).split(path.sep).join('/')
      if (rel.startsWith(UI_V2_DIR.split(path.sep).join('/') + '/')) continue
      if (rel in ALLOWED_IMPORTS) continue
      const text = fs.readFileSync(file, 'utf8')
      if (IMPORT_RE.test(text)) {
        violations.push(rel)
      }
    }
    expect(violations).toEqual([])
  })
})
