import { describe, it, expect, afterAll } from 'vitest'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkCodeMap, classifyToken, extractRefs } from './check-code-map.mjs'

const cliScript = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-code-map.mjs')
const tmps = []

afterAll(() => {
  for (const d of tmps) fs.rmSync(d, { recursive: true, force: true })
})

const FILES = [
  'src/main/state.ts',
  'src/main/omt/output.ts',
  'src/renderer/src/App.tsx',
  'src/renderer/src/use-zoom.ts',
  'src/renderer/src/styles/app.css',
  'e2e/smoke.mjs',
  'docs/ipc.md',
  'DESIGN.md'
]

/** A temp repo holding FILES, a .gitignore and the given docs/code-map.md. */
function repo(codeMap, { gitignore = 'node_modules/\nout/\n*.log\n' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-'))
  tmps.push(dir)
  for (const f of FILES) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
    fs.writeFileSync(path.join(dir, f), '')
  }
  fs.writeFileSync(path.join(dir, '.gitignore'), gitignore)
  fs.writeFileSync(path.join(dir, 'docs', 'code-map.md'), codeMap)
  return dir
}
const refsOf = (dir) => checkCodeMap(dir).map((p) => `${p.line}: ${p.ref}`)

const GOOD = `# Code map

| Path     | What it is            |
| -------- | --------------------- |
| \`src/\`   | The app               |
| \`out/\`   | Build output (\`web:add\`, \`<userData>/web.log\`) |

## \`src/main/\` — main

| Module          | Responsibility                       |
| --------------- | ------------------------------------ |
| \`state.ts\`      | Wraps the reducer (\`settings.json\`)  |
| \`omt/output.ts\` | Sender, see \`src/main/state.ts\`      |

## \`src/renderer/\`

Short file names in this section are in \`src/renderer/src/\`.

| Group | Files |
| ----- | ----- |
| Shell | \`App.tsx\`, \`src/use-*.ts\` |

Styles: \`styles/app.css\`. See [DESIGN.md](../DESIGN.md) and [ipc.md](ipc.md#layers).

\`\`\`
missing-in-fence.ts
\`nope/missing.ts\`
\`\`\`

## \`e2e/\`

Scripts: \`smoke.mjs\`.
`

describe('check-code-map', () => {
  it('passes when every referenced path exists', () => {
    expect(checkCodeMap(repo(GOOD))).toEqual([])
  })

  it('reports a missing path with its line', () => {
    const dir = repo(GOOD.replace('`omt/output.ts` |', '`omt/gone.ts`   |'))
    expect(refsOf(dir)).toEqual(['13: omt/gone.ts'])
  })

  it('reports a missing bare file name in the first code cell of a based section', () => {
    const dir = repo(GOOD.replace('`state.ts`      |', '`missing.ts`    |'))
    expect(refsOf(dir)).toEqual(['12: missing.ts'])
  })

  it('reports a missing bare file name in prose of a based section', () => {
    expect(refsOf(repo(GOOD.replace('`smoke.mjs`', '`gone.mjs`')))).toEqual(['32: gone.mjs'])
  })

  it('ignores bare names in description cells and outside a based section', () => {
    const map = `# Map\n\nSee \`nowhere.ts\`.\n\n## \`src/main/\`\n\n| Module | Responsibility |\n| --- | --- |\n| \`state.ts\` | uses \`elsewhere.ps1\` |\n`
    expect(checkCodeMap(repo(map))).toEqual([])
  })

  it('reports a broken relative link', () => {
    expect(refsOf(repo(GOOD.replace('(ipc.md#layers)', '(gone.md)')))).toEqual(['23: gone.md'])
  })

  it('is case-sensitive on every OS', () => {
    expect(refsOf(repo(GOOD.replace('`state.ts`      |', '`State.ts`      |')))).toEqual([
      '12: State.ts'
    ])
  })

  it('fails a glob that matches nothing', () => {
    expect(refsOf(repo(GOOD.replace('src/use-*.ts', 'src/hook-*.ts')))).toEqual([
      '21: src/hook-*.ts'
    ])
  })

  it('accepts a folder only when the root .gitignore names it', () => {
    expect(refsOf(repo(GOOD, { gitignore: 'node_modules/\n' }))).toEqual(['6: out/'])
  })

  it('does not carry a section folder into the next section', () => {
    const map = `# Map\n\n## \`src/main/\`\n\n| M | R |\n| - | - |\n| \`state.ts\` | x |\n\n## \`e2e/\`\n\n| M | R |\n| - | - |\n| \`state.ts\` | x |\n`
    expect(refsOf(repo(map))).toEqual(['13: state.ts'])
  })

  it('classifies tokens', () => {
    expect(classifyToken('src/main/state.ts')).toBe('slash')
    expect(classifyToken('state.ts')).toBe('bare')
    expect(classifyToken('web:add')).toBeNull()
    expect(classifyToken('<userData>/web.log')).toBeNull()
    expect(classifyToken('renderer/.../stream*.ts')).toBeNull()
    expect(classifyToken('ppt-bridge')).toBeNull()
    expect(classifyToken('key-bridge.exe')).toBeNull()
  })

  it('skips fenced code blocks', () => {
    expect(extractRefs(GOOD).some((r) => r.ref.includes('missing'))).toBe(false)
  })

  it('CLI exits 0 when clean and 1 with the problem list', () => {
    const ok = spawnSync(process.execPath, [cliScript, '--root', repo(GOOD)], { encoding: 'utf8' })
    expect(ok.status).toBe(0)
    expect(ok.stdout).toMatch(/^code-map: \d+ paths ok/)
    const bad = spawnSync(
      process.execPath,
      [cliScript, '--root', repo(GOOD.replace('`smoke.mjs`', '`gone.mjs`'))],
      { encoding: 'utf8' }
    )
    expect(bad.status).toBe(1)
    expect(bad.stdout).toContain('docs/code-map.md:32: `gone.mjs` not found')
  })
})
