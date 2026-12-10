import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { expect, it } from 'vitest'
import { isStale } from './build-helpers.mjs'

it('a helper is stale when its exe is missing or older than a source file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-helpers-'))
  const src = path.join(dir, 'A.cs')
  const exe = path.join(dir, 'bin', 'a.exe')
  fs.writeFileSync(src, '')
  expect(isStale(dir, exe)).toBe(true)
  fs.mkdirSync(path.dirname(exe))
  fs.writeFileSync(exe, '')
  fs.utimesSync(src, new Date(1000), new Date(1000))
  expect(isStale(dir, exe)).toBe(false)
  fs.utimesSync(src, new Date(), new Date(Date.now() + 60_000))
  expect(isStale(dir, exe)).toBe(true)
  fs.rmSync(dir, { recursive: true, force: true })
})
