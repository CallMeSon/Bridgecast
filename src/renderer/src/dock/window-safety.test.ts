import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// A panel can live in a pop-out window: its code must reach its own window (the element's
// ownerDocument / defaultView), never the global one. A line that really is main-window only
// says so with `// main-window-only: <reason>`.
const components = join(__dirname, '..', 'components')
const FILES = [
  ...[
    'Library',
    'Strip',
    'DeckSettings',
    'DeckSound',
    'DeckWarning',
    'LiveDeckSound',
    'Controls',
    'UpNext',
    'DeckPanel',
    'NotesPanel',
    'AudioMixer',
    'MixerFader',
    'ZoneMeter',
    'VolumeNumber',
    'VolumeSlider',
    'AddWebDialog',
    'LayoutDialog',
    'ViewMenu',
    'EventCanvasDialog',
    'CanvasPicker',
    'Segmented',
    'Switch',
    'SectionRow',
    'StatusTag',
    'Slide',
    'SlideLayers',
    'ZoomControls'
  ].map((n) => `${n}.tsx`),
  join('..', 'dock', 'panel-components.tsx')
]

const RULES: [string, RegExp][] = [
  // Any bare `document` (a property, a call argument, an assignment): the element's
  // ownerDocument is the right one in a pop-out.
  ['global document', /(?<![.\w'"])document\b(?!\w)/],
  [
    'getComputedStyle, matchMedia, getSelection',
    /(?<![.\w])(getComputedStyle|matchMedia|getSelection)\(/
  ],
  ['bare requestAnimationFrame', /(?<![.\w])(request|cancel)AnimationFrame\(/],
  ['bare addEventListener', /(?<![.\w])(addEventListener|removeEventListener)\(/],
  ['bare innerWidth/innerHeight', /(?<![.\w])inner(Width|Height)\b/],
  ['global window', /\bwindow\.(?!api\b|devicePixelRatio\b)\w+/]
]

describe('panel code reaches its own window', () => {
  it('has no global document or window access', () => {
    const offenders: string[] = []
    for (const f of FILES) {
      const path = join(components, f)
      if (!existsSync(path)) {
        offenders.push(`${f}: listed file does not exist`)
        continue
      }
      readFileSync(path, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (/^\s*(\/\/|\*|\/\*)/.test(line)) return
          if (/\/\/ main-window-only:\s*\S/.test(line)) return
          if (line.includes('// main-window-only:')) {
            offenders.push(`${f}:${i + 1} main-window-only needs a reason: ${line.trim()}`)
            return
          }
          for (const [name, re] of RULES) {
            if (re.test(line)) offenders.push(`${f}:${i + 1} ${name}: ${line.trim()}`)
          }
        })
    }
    expect(offenders).toEqual([])
  })
})
