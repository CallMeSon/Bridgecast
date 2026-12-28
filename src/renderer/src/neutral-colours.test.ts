import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Owner rule: greys are the neutral Untitled palette, never the app's old slightly-blue ones.
const FILES = [
  'styles/tokens.css',
  'styles/app.css',
  'styles/output.css',
  'styles/dock.css',
  '../../main/index.ts',
  '../../main/popout-policy.ts',
  '../../../tauri/src-tauri/src/operator.rs',
  '../../../tauri/src-tauri/src/popout.rs'
]
/** Accents and status colours are meant to have a hue. */
const HUED = /^\s*--(accent|on-accent|on-tag|tag-)/

/** `#rrggbb`, `rgb(...)` and Rust's `Color(0x.., ..)`. */
const COLOUR = /#([0-9a-f]{6})\b|(?:rgba?|Color)\(\s*(0x[0-9a-f]+|\d+)[ ,]+(0x[0-9a-f]+|\d+)[ ,]+(0x[0-9a-f]+|\d+)/gi

/** Grey-ish literals whose blue channel stands above red and green. */
function bluish(css: string): string[] {
  const found: string[] = []
  for (const line of css.split('\n')) {
    if (HUED.test(line)) continue
    for (const m of line.matchAll(COLOUR)) {
      const [r, g, b] = m[1]
        ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16))
        : [m[2], m[3], m[4]].map(Number)
      if (b - Math.min(r, g) >= 3 && b > r && Math.max(r, g, b) - Math.min(r, g, b) <= 60)
        found.push(line.trim())
    }
  }
  return found
}

describe('neutral colours', () => {
  it('catches the old bluish panel', () => {
    expect(bluish('  --panel: #1c1d27;')).toHaveLength(1)
    expect(bluish('  --scrim: rgba(14, 15, 18, 0.45);')).toHaveLength(1)
    expect(bluish('Color(0x13, 0x14, 0x1b, 0xff)')).toHaveLength(1)
    expect(bluish('  --panel: #171717;')).toHaveLength(0)
  })

  it.each(FILES)('%s has no bluish grey', (file) => {
    expect(bluish(readFileSync(join(__dirname, file), 'utf8'))).toEqual([])
  })
})
