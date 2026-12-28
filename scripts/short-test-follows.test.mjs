import { describe, expect, it } from 'vitest'
import { follows } from '../e2e/short-test/follows.mjs'

/** A white slide with one black line of "text" per given row. */
function slide(...rows) {
  const [width, height] = [960, 540]
  const data = new Uint8Array(width * height * 4).fill(255)
  for (const row of rows) {
    for (let y = row * 40; y < row * 40 + 12; y++)
      data.fill(0, y * width * 4, (y * width + 200) * 4)
  }
  return { width, height, data }
}

const slides = [
  { clicks: 1, image: slide(1, 3) },
  { clicks: 0, image: slide(5) },
  { clicks: 0, image: slide(7) }
]
const key = (step, index, click, image) => ({
  step,
  key: 'next',
  at: `slide ${index + 1}, click ${click}`,
  index,
  moving: false,
  image
})

describe('the short test judges the output by the slide the app names', () => {
  it('passes an output that follows', () => {
    const facts = [
      key(0, 0, 0, slide(1)),
      key(1, 0, 1, slide(1, 3)),
      key(2, 1, 0, slide(5)),
      key(3, 2, 0, slide(7))
    ]
    expect(follows(facts, slides)).toEqual([])
  })

  it('fails a picture that stands still at the first key, on a click and on a slide', () => {
    const stuck = [key(0, 0, 0, slide(1)), key(1, 0, 1, slide(1)), key(2, 1, 0, slide(1))]
    expect(follows(stuck, slides)).toEqual([
      '01-next (slide 1, click 1): the picture did not change',
      '02-next (slide 2, click 0): the picture did not change'
    ])
  })

  it("fails another slide's picture that is new", () => {
    const [line] = follows([key(0, 0, 0, slide(1)), key(1, 1, 0, slide(7))], slides)
    expect(line).toMatch(/^01-next \(slide 2, click 0\): not that slide's picture/)
  })

  // The Program monitor: smaller than the 480 pictures are compared at, with the app's ring on it.
  it('judges a small picture with a ring around it', () => {
    const shot = (row) => {
      const [width, height] = [400, 225]
      const data = new Uint8Array(width * height * 4).fill(255)
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const ring = x < 2 || y < 2 || x >= width - 2 || y >= height - 2
          const full = (y * 540) / height
          const ink = full >= row * 40 && full < row * 40 + 12 && (x * 960) / width < 200
          if (ring || ink) data.set([ring ? 240 : 0, ring ? 100 : 0, 0], (y * width + x) * 4)
        }
      }
      return { width, height, data }
    }
    const facts = [key(0, 1, 0, shot(5)), key(1, 2, 0, shot(7))]
    expect(follows(facts, slides, 0.02)).toEqual([])
    const [line] = follows([key(0, 2, 0, shot(5))], slides, 0.02)
    expect(line).toMatch(/not that slide's picture/)
  })

  // A show may draw a thing apart from the export (a 3D model), by more than two slides differ.
  it('knows a slide from one that looks alike, drawn a little apart from its export', () => {
    const alike = [
      { clicks: 0, image: slide(1, 5) },
      { clicks: 0, image: slide(1, 7) }
    ]
    const shown = (row) => {
      const image = slide(1, row)
      image.data.fill(0, 400 * image.width * 4, 414 * image.width * 4 + 240 * 4)
      return image
    }
    expect(follows([key(0, 0, 0, shown(5)), key(1, 1, 0, shown(7))], alike)).toEqual([])
    expect(follows([key(0, 0, 0, shown(5)), key(1, 1, 0, shown(5))], alike)).toEqual([
      '01-next (slide 2, click 0): the picture did not change'
    ])
    const [line] = follows([key(0, 1, 0, shown(5))], alike)
    expect(line).toMatch(/not that slide's picture/)
  })
})
