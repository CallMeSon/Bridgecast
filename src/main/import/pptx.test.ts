import { describe, it, expect, vi, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  orderExportedFiles,
  importPptxPowerPoint as importPptx,
  parseExportManifest,
  friendlyError
} from './pptx'

describe('orderExportedFiles', () => {
  it('sorts numerically, not lexically', () => {
    expect(orderExportedFiles(['Slide10.PNG', 'Slide2.PNG', 'Slide1.PNG'])).toEqual([
      'Slide1.PNG',
      'Slide2.PNG',
      'Slide10.PNG'
    ])
  })
  it('ignores non-PNG names', () => {
    expect(orderExportedFiles(['Slide2.PNG', 'notes.txt', 'Slide1.png', 'Slide3.jpg'])).toEqual([
      'Slide1.png',
      'Slide2.PNG'
    ])
  })
})

describe('parseExportManifest', () => {
  it('reads a full manifest', () => {
    const m = parseExportManifest(
      JSON.stringify({
        width: 1920,
        height: 1080,
        notes: ['a', 'b'],
        clicks: [0, 3],
        hidden: [false, true],
        isStatic: false,
        pdf: 'C:\\t\\deck.pdf'
      }),
      2
    )
    expect(m).toMatchObject({
      width: 1920,
      height: 1080,
      clicks: [0, 3],
      hidden: [false, true],
      isStatic: false,
      pdf: 'C:\\t\\deck.pdf'
    })
  })
  it('pads short arrays with 0 and false', () => {
    const m = parseExportManifest(JSON.stringify({ clicks: [2], hidden: [true] }), 3)
    expect(m.clicks).toEqual([2, 0, 0])
    expect(m.hidden).toEqual([true, false, false])
  })
  it('turns non-numbers into 0 and non-booleans into false', () => {
    const m = parseExportManifest(
      JSON.stringify({ clicks: ['x', null, -1, 2.7, 4], hidden: ['yes', 1, true], isStatic: 'no' }),
      5
    )
    expect(m.clicks).toEqual([0, 0, 0, 2, 4])
    expect(m.hidden).toEqual([false, false, true, false, false])
    expect(m.isStatic).toBe(false)
    expect(m.pdf).toBe('')
  })
  it('survives a single value, garbage and a non-object', () => {
    expect(parseExportManifest(JSON.stringify({ clicks: 5, hidden: 'x' }), 2).clicks).toEqual([
      0, 0
    ])
    expect(parseExportManifest('null', 1).clicks).toEqual([0])
    expect(() => parseExportManifest('nope', 1)).toThrow(/could not be read/)
  })
})

describe('friendlyError', () => {
  it('maps PASSWORD to the password copy', () => {
    expect(friendlyError('PASSWORD: x')).toBe(
      'This presentation has a password. Remove it in PowerPoint, then import again.'
    )
  })
  it('names the real error of a failure it does not know', () => {
    expect(friendlyError('FAILED: line 71: Call was rejected.\r\n')).toBe(
      'PowerPoint import failed. Close the file in PowerPoint, then try again. (FAILED: line 71: Call was rejected.)'
    )
  })
})

describe.runIf(process.platform === 'win32')('the export script', () => {
  const dirs: string[] = []
  const tmp = (): string => {
    dirs.push(fs.mkdtempSync(path.join(os.tmpdir(), 'bc-export-')))
    return dirs.at(-1)!
  }
  afterEach(() => {
    vi.restoreAllMocks()
    Reflect.deleteProperty(process, 'resourcesPath')
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
  })
  /** An export script that fails with `error` as often as `times` says, then exports one slide. */
  function fakeScript(error: string, times: number): () => number {
    const dir = tmp()
    const runs = path.join(dir, 'runs.txt')
    fs.mkdirSync(path.join(dir, 'scripts'))
    fs.writeFileSync(
      path.join(dir, 'scripts', 'export-pptx.ps1'),
      `param($Path, $OutDir, $Width)
Add-Content -LiteralPath '${runs}' -Value 'run'
if (@(Get-Content -LiteralPath '${runs}').Count -le ${times}) { [Console]::Error.WriteLine('${error}'); exit 2 }
New-Item -ItemType Directory -Force (Join-Path $OutDir '_export') | Out-Null
Set-Content -LiteralPath (Join-Path $OutDir '_export\\Slide1.png') -Value 'x'
'{"width":16,"height":9}'
`
    )
    Object.defineProperty(process, 'resourcesPath', { configurable: true, value: dir })
    return () => fs.readFileSync(runs, 'utf8').trim().split(/\r?\n/).length
  }

  it('runs once more when PowerPoint was still closing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const runs = fakeScript('BUSY: The RPC server is unavailable. (0x800706BA)', 1)
    expect((await importPptx('deck.pptx', tmp(), 1920)).slides).toHaveLength(1)
    expect(runs()).toBe(2)
  }, 60_000)

  it('tries only once more, and not at all when trying again cannot help', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let runs = fakeScript('FAILED: line 71: no', 9)
    await expect(importPptx('deck.pptx', tmp(), 1920)).rejects.toThrow('(FAILED: line 71: no)')
    expect(runs()).toBe(2)
    runs = fakeScript('PASSWORD: x', 9)
    await expect(importPptx('deck.pptx', tmp(), 1920)).rejects.toThrow('has a password')
    expect(runs()).toBe(1)
  }, 60_000)

  it.runIf(process.env.CI)('says that a PC has no PowerPoint', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const file = path.resolve(__dirname, '../../../fixtures/sample-4x3.pptx')
    await expect(importPptx(file, tmp(), 1920)).rejects.toThrow('PowerPoint was not found')
  }, 60_000)
})

describe.runIf(process.platform === 'win32' && process.env.PPT_E2E === '1')(
  'importPptx (PowerPoint)',
  () => {
    const fx = (n: string): string => path.resolve(__dirname, '../../../fixtures', n)
    const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'ppt share e2e '))

    it('imports 4:3 deck with notes', async () => {
      const out = tmp()
      const r = await importPptx(fx('sample-4x3.pptx'), out, 1920)
      expect(r.name).toBe('sample-4x3')
      expect(r.slides).toHaveLength(3)
      expect(r.width).toBe(1920)
      expect(r.height / r.width).toBeCloseTo(0.75, 2)
      expect(r.slides[1].notes).toContain('Catatan slide 2')
      expect(r.slides[0].notes).toBe('')
      for (const s of r.slides) expect(fs.existsSync(s.pngPath)).toBe(true)
    }, 360000)

    it('keeps Slide10 after Slide9 for a 12-slide deck', async () => {
      const out = tmp()
      const r = await importPptx(fx('sample-12.pptx'), out, 1280)
      expect(r.slides).toHaveLength(12)
      expect(r.slides.map((s) => path.basename(s.pngPath))).toEqual(
        Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(3, '0') + '.png')
      )
      expect(r.slides[1].notes).toContain('slide 2')
      expect(r.slides[9].notes).toContain('slide 10')
      expect(r.slides[2].notes).toBe('')
    }, 360000)

    it('reports a missing file with a recovery step', async () => {
      await expect(importPptx(fx('nope.pptx'), tmp(), 1920)).rejects.toThrow(/not found/i)
    }, 60000)
  }
)

describe.runIf(process.platform === 'win32' && process.env.PPT_E2E === '1')(
  'importPptx when the same file is already open',
  () => {
    const ps = (script: string, ...args: string[]): string => {
      const f = path.join(os.tmpdir(), 'ppt-share-test-helper-' + process.pid + '.ps1')
      fs.writeFileSync(f, script)
      try {
        return execFileSync(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', f, ...args],
          { encoding: 'utf8' }
        ).trim()
      } finally {
        fs.rmSync(f, { force: true })
      }
    }
    const getApp =
      '$a=[Runtime.InteropServices.Marshal]::GetActiveObject("PowerPoint.Application");'
    const tempCopies = (): string[] =>
      fs.readdirSync(os.tmpdir()).filter((n) => /^ppt-share-[0-9a-f]{32}\.pptx$/.test(n))

    it('imports and leaves the already-open presentation open, no temp leftovers', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt share own '))
      const mine = path.join(dir, 'mine.pptx')
      fs.copyFileSync(path.resolve(__dirname, '../../../fixtures/sample-4x3.pptx'), mine)
      const leftoversBefore = tempCopies()
      const countOpen = `${getApp} $a.Presentations.Count`
      const namesOpen = `${getApp} ($a.Presentations | ForEach-Object { $_.FullName }) -join '|'`
      let opened = false
      try {
        const countBefore = Number(ps(countOpen)) // may throw if PowerPoint is not running; fine
        ps(
          `$p=New-Object -ComObject PowerPoint.Application; $null=$p.Presentations.Open($args[0],0,0,-1)`,
          mine
        )
        opened = true
        expect(Number(ps(countOpen))).toBe(countBefore + 1)
        const r = await importPptx(mine, path.join(dir, 'out'), 800)
        expect(r.slides).toHaveLength(3)
        expect(Number(ps(countOpen))).toBe(countBefore + 1)
        expect(ps(namesOpen).toLowerCase()).toContain(mine.toLowerCase())
        expect(tempCopies()).toEqual(leftoversBefore)
      } finally {
        if (opened) {
          // close only our own copy, matched by exact FullName
          ps(
            `${getApp} foreach($x in @($a.Presentations)){ if($x.FullName -ieq $args[0]){ $x.Saved=-1; $x.Close() } }`,
            mine
          )
        }
        fs.rmSync(dir, { recursive: true, force: true })
      }
    }, 360000)

    it('cleans the temp copy when the script fails', async () => {
      const before = tempCopies()
      const bad = path.join(os.tmpdir(), 'ppt share bad.pptx')
      fs.writeFileSync(bad, 'junk')
      try {
        await expect(
          importPptx(bad, fs.mkdtempSync(path.join(os.tmpdir(), 'ppt share o ')), 800)
        ).rejects.toThrow(/Could not open the file/)
      } finally {
        fs.rmSync(bad, { force: true })
      }
      expect(tempCopies()).toEqual(before)
    }, 120000)
  }
)
