import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { getBackend, TauriGapError } from '../e2e/driver/index.mjs'
import {
  decodePng,
  encodePng,
  encodeSolidPng,
  readPngPixels,
  samplePngBuffer
} from '../e2e/driver/png.mjs'

describe('e2e driver backend selection', () => {
  it('defaults to electron when neither CLI flag nor env is set', () => {
    expect(getBackend(['node', 'e2e/smoke.mjs'], {})).toBe('electron')
  })

  it('reads E2E_BACKEND from env and lets --backend CLI flag override it', () => {
    expect(getBackend(['node', 'e2e/smoke.mjs'], { E2E_BACKEND: 'tauri' })).toBe('tauri')
    expect(
      getBackend(['node', 'e2e/smoke.mjs', '--backend=electron'], { E2E_BACKEND: 'tauri' })
    ).toBe('electron')
    expect(getBackend(['node', 'e2e/smoke.mjs', '--backend=tauri'], {})).toBe('tauri')
  })

  it('rejects unknown backends loudly', () => {
    expect(() => getBackend(['node', 'e2e/smoke.mjs', '--backend=webkit'], {})).toThrow(
      /Unknown E2E backend/
    )
  })

  it('formats TauriGapError with feature and reason', () => {
    const err = new TauriGapError('F-010/HDMI', 'not yet ported')
    expect(err.name).toBe('TauriGapError')
    expect(err.message).toBe('TAURI_GAP [F-010/HDMI]: not yet ported')
  })
})

describe('e2e driver pure-Node PNG codec', () => {
  it('round-trips RGBA buffers and samples pixels accurately', () => {
    const w = 10
    const h = 6
    const rgba = Buffer.alloc(w * h * 4)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        rgba[i] = x * 20
        rgba[i + 1] = y * 40
        rgba[i + 2] = 180
        rgba[i + 3] = 255
      }
    }
    const png = encodePng(w, h, rgba, 4)
    const decoded = decodePng(png)
    expect(decoded.width).toBe(w)
    expect(decoded.height).toBe(h)

    const sampled = samplePngBuffer(
      png,
      [
        [0, 0],
        [50, 30],
        [90, 50]
      ],
      100,
      60
    )
    expect(sampled.px).toEqual([
      [0, 0, 180],
      [100, 120, 180],
      [180, 200, 180]
    ])
  })

  it('encodes solid RGB PNGs and reads pixels from disk', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-png-test-'))
    try {
      const file = path.join(dir, 'kv.png')
      fs.writeFileSync(file, encodeSolidPng(16, 9, [220, 40, 160]))
      expect(
        readPngPixels(file, [
          [0, 0],
          [8, 4],
          [15, 8]
        ])
      ).toEqual([
        [220, 40, 160],
        [220, 40, 160],
        [220, 40, 160]
      ])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('decodes real fixture PNGs on disk (filtered scanlines)', () => {
    const fixture = path.resolve('fixtures/video-deck/page-1.png')
    const px = readPngPixels(fixture, [[10, 10]])
    expect(px).toHaveLength(1)
    expect(px[0]).toHaveLength(3)
    expect(px[0].every((v) => v >= 0 && v <= 255)).toBe(true)
  })
})
