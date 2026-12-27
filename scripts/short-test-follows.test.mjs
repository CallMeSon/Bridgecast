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
})
