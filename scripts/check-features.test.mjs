import { describe, it, expect, afterAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkFeatures, parseFeatures } from './check-features.mjs'

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'features')
const cliScript = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-features.mjs')
const tmps = []

/** Copies the fixture repo to a temp dir, then lets the test edit it. */
function sandbox(edit) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'features-'))
  tmps.push(dir)
  fs.cpSync(fixture, dir, { recursive: true })
  edit?.(dir)
  return dir
}
const featuresIn = (dir) => path.join(dir, 'FEATURES.md')
const areaIn = (dir, area = 'show-control.md') => path.join(dir, 'docs', 'features', area)
const editFile = (filePath, fn) =>
  fs.writeFileSync(filePath, fn(fs.readFileSync(filePath, 'utf8').replace(/\r\n?/g, '\n')))
const editIndex = (fn) => (dir) => editFile(featuresIn(dir), fn)
const editArea =
  (fn, area = 'show-control.md') =>
  (dir) =>
    editFile(areaIn(dir, area), fn)
const messages = (dir) => checkFeatures(dir).map((p) => `${p.id}: ${p.message}`)

afterAll(() => {
  for (const d of tmps) fs.rmSync(d, { recursive: true, force: true })
})

/** One replaced F-001 reference, for the e2e / manual cases. */
const withTests = (line) =>
  editArea((t) => t.replace('  - e2e/fake.mjs › "bar shows Prev and Next"', `  - ${line}`))

/** Replaces F-001 Behavior with Acceptance lines in show-control.md. */
const withAcceptance = (lines, { optIn = false } = {}) =>
  editArea((t) => {
    const body = lines.map((l) => `  - ${l}`).join('\n')
    const out = t.replace(
      /- Behavior:\n {2}- Prev and Next are always visible\.\n {2}- Disabled with no deck\./,
      `- Acceptance:\n${body}`
    )
    return optIn ? `<!-- acceptance: required -->\n\n${out}` : out
  })

describe('check-features', () => {
  it('valid inventory passes', () => {
    expect(checkFeatures(fixture)).toEqual([])
  })

  it('CRLF file parses the same as LF', () => {
    const text = fs.readFileSync(areaIn(fixture), 'utf8').replace(/\r\n?/g, '\n')
    expect(parseFeatures(text.replace(/\n/g, '\r\n'))).toEqual(parseFeatures(text))
    expect(parseFeatures(text).features.map((f) => f.id)).toEqual(['F-001', 'F-003'])
  })

  it('duplicate id is reported', () => {
    const dir = sandbox(editArea((t) => t.replace('### F-003 Old thing', '### F-001 Old thing')))
    const found = checkFeatures(dir).filter((p) => p.id === 'F-001')
    expect(found.some((p) => p.message.includes('duplicate'))).toBe(true)
  })

  it('missing field is reported', () => {
    const dir = sandbox(editArea((t) => t.replace('- Status: active\n', '')))
    expect(messages(dir).some((m) => m.startsWith('F-001') && m.includes('Status'))).toBe(true)
  })

  it('missing code path is reported', () => {
    const dir = sandbox(editArea((t) => t.replace('src/Bar.tsx', 'src/Missing.tsx')))
    expect(messages(dir).some((m) => m.includes('src/Missing.tsx'))).toBe(true)
  })

  it('renamed file with updated entry passes', () => {
    const dir = sandbox((d) => {
      fs.renameSync(path.join(d, 'src/Bar.tsx'), path.join(d, 'src/Renamed.tsx'))
      editArea((t) => t.replace('src/Bar.tsx', 'src/Renamed.tsx'))(d)
    })
    expect(checkFeatures(dir)).toEqual([])
  })

  it('stale path after rename fails', () => {
    const dir = sandbox((d) =>
      fs.renameSync(path.join(d, 'src/Bar.tsx'), path.join(d, 'src/Renamed.tsx'))
    )
    expect(messages(dir).some((m) => m.startsWith('F-001') && m.includes('src/Bar.tsx'))).toBe(true)
  })

  it('e2e reference matches a literal check message', () => {
    const refs = [
      '"bar shows Prev and Next"',
      `"it's on air"`,
      `"it's escaped"`,
      '"uses a ` tick"',
      '"Prev › Next stay visible"',
      '"slide "',
      '" is live"'
    ]
    for (const r of refs) {
      expect(checkFeatures(sandbox(withTests(`e2e/fake.mjs › ${r}`)))).toEqual([])
    }
  })

  it('e2e reference with no matching check fails', () => {
    const dir = sandbox(withTests('e2e/fake.mjs › "nothing says this"'))
    expect(
      messages(dir).some((m) => m.startsWith('F-001') && m.includes('nothing says this'))
    ).toBe(true)
  })

  it('manual heading must match a ## line exactly', () => {
    expect(checkFeatures(fixture)).toEqual([]) // F-002 names the "(Windows)" heading
    const dir = sandbox(
      editArea(
        (t) =>
          t.replace(
            'Clicker saat Bridgecast di latar belakang (Windows)"',
            'Clicker saat Bridgecast di latar belakang"'
          ),
        'clicker.md'
      )
    )
    expect(messages(dir).some((m) => m.startsWith('F-002') && m.includes('Manual heading'))).toBe(
      true
    )
  })

  it('active feature without Tests fails', () => {
    const dir = sandbox(
      editArea((t) =>
        t.replace(
          /- Tests:\n {2}- src\/bar\.test\.ts\n {2}- e2e\/fake\.mjs › "bar shows Prev and Next"\n/,
          ''
        )
      )
    )
    expect(messages(dir).some((m) => m.startsWith('F-001') && m.includes('Tests'))).toBe(true)
  })

  it('windows-only feature without Manual fails', () => {
    const dir = sandbox(
      editArea(
        (t) => t.replace(/- Manual: docs\/test-checklist\.md › "Clicker[^\n]*\n/, ''),
        'clicker.md'
      )
    )
    expect(messages(dir).some((m) => m.startsWith('F-002') && m.includes('Manual'))).toBe(true)
  })

  it('removed feature without approval line fails', () => {
    const dir = sandbox(editArea((t) => t.replace(/- Removed:[^\n]*\n?/, '')))
    expect(messages(dir).some((m) => m.startsWith('F-003') && m.includes('Removed'))).toBe(true)
  })

  it('removed feature with "Removed: <date>, approved by owner (...)" passes', () => {
    expect(checkFeatures(fixture).filter((p) => p.id === 'F-003')).toEqual([])
  })

  it('folder path in Code passes', () => {
    expect(fs.statSync(path.join(fixture, 'src/folder')).isDirectory()).toBe(true)
    expect(checkFeatures(fixture)).toEqual([])
  })

  it('glob in Code fails', () => {
    const dir = sandbox(editArea((t) => t.replace('src/folder', 'src/folder/*.ts')))
    expect(messages(dir).some((m) => m.startsWith('F-001') && m.includes('glob'))).toBe(true)
  })

  // Task 1 new tests
  it('index lists a missing area file', () => {
    const dir = sandbox(
      editIndex((t) => t.replace('docs/features/clicker.md', 'docs/features/missing.md'))
    )
    expect(messages(dir).some((m) => m.includes('missing.md'))).toBe(true)
  })

  it('entry in area file not in index', () => {
    const dir = sandbox(
      editIndex((t) =>
        t.replace('| F-002 | Clicker | windows-only | docs/features/clicker.md |\n', '')
      )
    )
    // Add F-002's area file via F-004 or keep clicker.md referenced by another row so clicker.md is still read
    const dir2 = sandbox((d) => {
      editArea(
        (t) =>
          t +
          '\n### F-099 Extra\n- Status: active\n- Area: extra\n- Behavior: Extra.\n- Code: src/Bar.tsx\n- Tests: src/bar.test.ts\n',
        'clicker.md'
      )(d)
    })
    expect(messages(dir).length).toBeGreaterThan(0)
    expect(messages(dir2).some((m) => m.startsWith('F-099') && m.includes('index'))).toBe(true)
  })

  it('duplicate AC id', () => {
    const dir = sandbox(
      withAcceptance([
        'AC-001.1 Given a, when b, then c. [none]',
        'AC-001.1 Given d, when e, then f. [none]'
      ])
    )
    expect(messages(dir).some((m) => m.includes('AC-001.1') && m.includes('duplicate'))).toBe(true)
  })

  it('malformed AC id', () => {
    const dir = sandbox(withAcceptance(['AC-1.1 Given a, when b, then c. [none]']))
    expect(messages(dir).some((m) => m.startsWith('F-001') && m.includes('malformed'))).toBe(true)
  })

  it('AC without tag', () => {
    const dir = sandbox(withAcceptance(['AC-001.1 Given a, when b, then c.']))
    expect(messages(dir).some((m) => m.startsWith('F-001') && m.includes('tag'))).toBe(true)
  })

  it('auto tag on suite not in test:e2e:all fails and suggests auto-blocked', () => {
    const dir = sandbox(
      withAcceptance([
        'AC-001.1 Given a, when b, then c. [auto: e2e/blocked.mjs › "blocked suite check"]'
      ])
    )
    expect(messages(dir).some((m) => m.startsWith('F-001') && m.includes('auto-blocked'))).toBe(
      true
    )
  })

  it('auto tag check message missing', () => {
    const dir = sandbox(
      withAcceptance(['AC-001.1 Given a, when b, then c. [auto: e2e/fake.mjs › "does not exist"]'])
    )
    expect(messages(dir).some((m) => m.startsWith('F-001') && m.includes('does not exist'))).toBe(
      true
    )
  })

  it('opted-in area entry with Behavior fails', () => {
    const dir = sandbox(editArea((t) => `<!-- acceptance: required -->\n\n${t}`, 'clicker.md'))
    expect(messages(dir).some((m) => m.startsWith('F-002') && m.includes('Behavior'))).toBe(true)
  })

  it('opted-in area entry without Acceptance fails', () => {
    const dir = sandbox(
      editArea(
        (t) => `<!-- acceptance: required -->\n\n${t.replace(/- Behavior:[^\n]*\n/, '')}`,
        'clicker.md'
      )
    )
    expect(messages(dir).some((m) => m.startsWith('F-002') && m.includes('Acceptance'))).toBe(true)
  })

  it('not opted-in area allows Behavior', () => {
    expect(checkFeatures(fixture)).toEqual([])
  })

  it('F-000 accepted with AC-000.n', () => {
    const dir = sandbox((d) => {
      editIndex(
        (t) => `${t}| F-000 | Never on screen | active | docs/features/never-on-screen.md |\n`
      )(d)
      fs.writeFileSync(
        areaIn(d, 'never-on-screen.md'),
        [
          '<!-- acceptance: required -->',
          '',
          '### F-000 Never on screen',
          '- Status: active',
          '- Area: output / global',
          '- Acceptance:',
          '  - AC-000.1 Given output, never desktop. [auto: e2e/fake.mjs › "bar shows Prev and Next"]',
          '- Code: src/Bar.tsx',
          '- Tests: src/bar.test.ts',
          ''
        ].join('\n')
      )
    })
    expect(checkFeatures(dir)).toEqual([])
  })

  it('prints [none] count per area', () => {
    const dir = sandbox(
      withAcceptance([
        'AC-001.1 Given a, when b, then c. [none]',
        'AC-001.2 Given d, when e, then f. [auto: e2e/fake.mjs › "bar shows Prev and Next"]'
      ])
    )
    const out = execFileSync(process.execPath, [cliScript, '--root', dir], { encoding: 'utf8' })
    expect(out).toContain('acceptance: show-control 2 AC, 1 [none]')
    expect(out).toContain('acceptance: clicker 0 AC, 0 [none]')
  })
})
