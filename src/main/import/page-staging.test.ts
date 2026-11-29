import { afterEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { PageStaging } from './page-staging'

const dirs: string[] = []
const mk = (): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-test-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  vi.useRealTimers()
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})
const png = (s: string): Uint8Array => new TextEncoder().encode(s)

describe('PageStaging', () => {
  it('writes each page to its own file in order and hands them over once', async () => {
    const s = new PageStaging(mk)
    const id = await s.add(null, png('a'))
    expect(await s.add(id, png('b'))).toBe(id)
    const t = s.take(id)
    expect(t.pages.map((p) => path.basename(p))).toEqual(['001.png', '002.png'])
    expect(fs.readFileSync(t.pages[1], 'utf8')).toBe('b')
    expect(() => s.take(id)).toThrow(/import/)
    fs.rmSync(t.dir, { recursive: true, force: true })
  })

  it('refuses an unknown batch and a page that is not bytes', async () => {
    const s = new PageStaging(mk)
    await expect(s.add('nope', png('a'))).rejects.toThrow(/import/)
    await expect(s.add(null, 'x' as unknown as Uint8Array)).rejects.toThrow(/import/)
  })

  it('removes a batch nobody finishes', async () => {
    vi.useFakeTimers()
    const s = new PageStaging(mk, 1000)
    const id = await s.add(null, png('a'))
    const dir = s.take(id).dir
    // A taken batch is the caller's to remove; a new one left alone goes away by itself.
    fs.rmSync(dir, { recursive: true, force: true })
    const id2 = await s.add(null, png('a'))
    vi.advanceTimersByTime(1000)
    expect(() => s.take(id2)).toThrow(/import/)
    expect(dirs.some((d) => fs.existsSync(path.join(d, '001.png')))).toBe(false)
  })
})
