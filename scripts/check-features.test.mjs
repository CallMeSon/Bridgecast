import { describe, it, expect, afterAll } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkFeatures, parseFeatures } from './check-features.mjs'

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'features')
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
const editFeatures = (fn) => (dir) =>
  fs.writeFileSync(
    featuresIn(dir),
    fn(fs.readFileSync(featuresIn(dir), 'utf8').replace(/\r\n/g, '\n'))
  )
const messages = (dir) => checkFeatures(dir).map((p) => `${p.id}: ${p.message}`)

afterAll(() => {
  for (const d of tmps) fs.rmSync(d, { recursive: true, force: true })
})

/** One replaced F-001 reference, for the e2e / manual cases. */
const withTests = (line) =>
  editFeatures((t) => t.replace('  - e2e/fake.mjs › "bar shows Prev and Next"', `  - ${line}`))

describe('check-features', () => {
  it('valid inventory passes', () => {
    expect(checkFeatures(fixture)).toEqual([])
  })

  it('CRLF file parses the same as LF', () => {
    const text = fs.readFileSync(featuresIn(fixture), 'utf8')
    expect(parseFeatures(text.replace(/\n/g, '\r\n'))).toEqual(parseFeatures(text))
    expect(parseFeatures(text).features.map((f) => f.id)).toEqual(['F-001', 'F-002', 'F-003'])
  })

  it('duplicate id is reported', () => {
    const dir = sandbox(editFeatures((t) => t.replace('### F-002 Clicker', '### F-001 Clicker')))
    const found = checkFeatures(dir).filter((p) => p.id === 'F-001')
    expect(found.some((p) => p.message.includes('duplicate'))).toBe(true)
  })

  it('missing field is reported', () => {
    const dir = sandbox(editFeatures((t) => t.replace('- Status: active\n', '')))
    expect(messages(dir).some((m) => m.startsWith('F-001') && m.includes('Status'))).toBe(true)
  })

  it('missing code path is reported', () => {
    const dir = sandbox(editFeatures((t) => t.replace('src/Bar.tsx', 'src/Missing.tsx')))
    expect(messages(dir).some((m) => m.includes('src/Missing.tsx'))).toBe(true)
  })

  it('renamed file with updated entry passes', () => {
    const dir = sandbox((d) => {
      fs.renameSync(path.join(d, 'src/Bar.tsx'), path.join(d, 'src/Renamed.tsx'))
      editFeatures((t) => t.replace('src/Bar.tsx', 'src/Renamed.tsx'))(d)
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
      editFeatures((t) =>
        t.replace(
          'Clicker saat Bridgecast di latar belakang (Windows)"',
          'Clicker saat Bridgecast di latar belakang"'
        )
      )
    )
    expect(messages(dir).some((m) => m.startsWith('F-002') && m.includes('Manual heading'))).toBe(
      true
    )
  })

  it('active feature without Tests fails', () => {
    const dir = sandbox(
      editFeatures((t) =>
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
      editFeatures((t) => t.replace(/- Manual: docs\/test-checklist\.md › "Clicker[^\n]*\n/, ''))
    )
    expect(messages(dir).some((m) => m.startsWith('F-002') && m.includes('Manual'))).toBe(true)
  })

  it('removed feature without approval line fails', () => {
    const dir = sandbox(editFeatures((t) => t.replace(/- Removed:[^\n]*\n?/, '')))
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
    const dir = sandbox(editFeatures((t) => t.replace('src/folder', 'src/folder/*.ts')))
    expect(messages(dir).some((m) => m.startsWith('F-001') && m.includes('glob'))).toBe(true)
  })
})
