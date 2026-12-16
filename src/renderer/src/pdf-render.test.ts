import { describe, expect, it } from 'vitest'
import { MAX_PDF_PIXELS, MAX_PDF_SIDE, pdfRenderSize, pdfZoomPlan } from './pdf-render'

const stage = { width: 1920, height: 1080 }
const page = { width: 960, height: 720 } // 4:3 PDF page in points

describe('pdfRenderSize', () => {
  it('contain renders the whole page inside the stage, at device pixels', () => {
    // scale = min(1920/960, 1080/720) * 2 = 3
    expect(pdfRenderSize(stage, page, 'fit', 2)).toEqual({ width: 2880, height: 2160, scale: 3 })
  })
  it('cover renders the page large enough to fill the stage', () => {
    // scale = max(2, 1.5) * 2 = 4
    expect(pdfRenderSize(stage, page, 'fill', 2)).toEqual({ width: 3840, height: 2880, scale: 4 })
  })
  it('stretch renders exactly the stage in device pixels', () => {
    expect(pdfRenderSize(stage, page, 'stretch', 2)).toEqual({
      width: 3840,
      height: 2160,
      scale: 4
    })
  })
  it('dpr 1 matches the stage', () => {
    expect(pdfRenderSize(stage, { width: 1920, height: 1080 }, 'fit', 1)).toEqual({
      width: 1920,
      height: 1080,
      scale: 1
    })
  })
  it('never returns a zero size', () => {
    const r = pdfRenderSize({ width: 0, height: 0 }, page, 'fit', 2)
    expect(r.width).toBeGreaterThanOrEqual(1)
    expect(r.height).toBeGreaterThanOrEqual(1)
  })

  describe('pixel caps', () => {
    const area = (r: { width: number; height: number }): number => r.width * r.height
    it('normal sizes are unchanged', () => {
      expect(pdfRenderSize(stage, page, 'fit', 2).width).toBe(2880)
    })
    it('3840x1080 at dpr 2 (16.6 MP) is clamped to the area cap, aspect kept', () => {
      const r = pdfRenderSize(
        { width: 3840, height: 1080 },
        { width: 3840, height: 1080 },
        'fit',
        2
      )
      expect(area(r)).toBeLessThanOrEqual(MAX_PDF_PIXELS * 1.001)
      expect(r.width / r.height).toBeCloseTo(3840 / 1080, 2)
      expect(r.scale).toBeLessThan(2)
    })
    it('3840x2160 at dpr 2 is clamped', () => {
      const r = pdfRenderSize(
        { width: 3840, height: 2160 },
        { width: 1920, height: 1080 },
        'fit',
        2
      )
      expect(area(r)).toBeLessThanOrEqual(MAX_PDF_PIXELS * 1.001)
      expect(r.width / r.height).toBeCloseTo(16 / 9, 2)
    })
    it('an extreme width is clamped to the side cap', () => {
      const r = pdfRenderSize({ width: 7680, height: 100 }, { width: 7680, height: 100 }, 'fit', 2)
      expect(r.width).toBe(MAX_PDF_SIDE)
      expect(r.height).toBe(Math.round(200 * (MAX_PDF_SIDE / 15360)))
    })
    it('cover that exceeds the stage is clamped too', () => {
      const r = pdfRenderSize(
        { width: 3840, height: 2160 },
        { width: 100, height: 1000 },
        'fill',
        2
      )
      expect(Math.max(r.width, r.height)).toBeLessThanOrEqual(MAX_PDF_SIDE)
      expect(area(r)).toBeLessThanOrEqual(MAX_PDF_PIXELS * 1.001)
      expect(r.width / r.height).toBeCloseTo(0.1, 2)
    })
    it('stretch is clamped', () => {
      const r = pdfRenderSize({ width: 3840, height: 2160 }, page, 'stretch', 2)
      expect(area(r)).toBeLessThanOrEqual(MAX_PDF_PIXELS * 1.001)
    })
  })
})

describe('pdfZoomPlan (issue #96)', () => {
  const project = (
    plan: ReturnType<typeof pdfZoomPlan>,
    px: number,
    py: number
  ): { x: number; y: number } => {
    const [a, , , d, tx, ty] = plan.transform
    return {
      x: px * plan.viewportScale * a + tx,
      y: py * plan.viewportScale * d + ty
    }
  }

  it('at 4x on 1920x1080 and 3840x2160 keeps tile canvas at 1x stage pixels (never 16x)', () => {
    const z4 = { scale: 4, cx: 0.5, cy: 0.5 }
    const hd = pdfZoomPlan(
      { width: 1920, height: 1080 },
      { width: 1920, height: 1080 },
      'fit',
      1,
      z4
    )
    expect(hd.width).toBe(1920)
    expect(hd.height).toBe(1080)
    expect(hd.viewportScale).toBeCloseTo(4, 6)
    expect(hd.rect).toEqual({ x: 0.375, y: 0.375, w: 0.25, h: 0.25 })
    expect(project(hd, 960, 540)).toEqual({ x: 960, y: 540 })

    const uhd = pdfZoomPlan(
      { width: 3840, height: 2160 },
      { width: 1920, height: 1080 },
      'fit',
      1,
      z4
    )
    expect(uhd.width).toBe(3840)
    expect(uhd.height).toBe(2160)
    expect(uhd.viewportScale).toBeCloseTo(8, 6)
    expect(project(uhd, 960, 540)).toEqual({ x: 1920, y: 1080 })
  })

  it('clamps 4K at dpr 2 to MAX_PDF_PIXELS while keeping exact center alignment', () => {
    const z4 = { scale: 4, cx: 0.5, cy: 0.5 }
    const p = pdfZoomPlan(
      { width: 3840, height: 2160 },
      { width: 1920, height: 1080 },
      'fit',
      2,
      z4
    )
    expect(p.width * p.height).toBeLessThanOrEqual(MAX_PDF_PIXELS * 1.001)
    expect(project(p, 960, 540).x).toBeCloseTo(p.width / 2, 3)
    expect(project(p, 960, 540).y).toBeCloseTo(p.height / 2, 3)
  })

  it('custom canvas 2520x1080 with 16:9 slide matches Fit, Fill and Stretch exactly', () => {
    const wide = { width: 2520, height: 1080 }
    const slide16x9 = { width: 1920, height: 1080 }

    // Fit at 2x panned to left edge: 300px CSS pillarbox becomes 600px in the 2x tile.
    const fitPlan = pdfZoomPlan(wide, slide16x9, 'fit', 1, { scale: 2, cx: 0.25, cy: 0.5 })
    expect(fitPlan.width).toBe(2520)
    expect(fitPlan.height).toBe(1080)
    expect(fitPlan.paper.x).toBeCloseTo(600, 4)
    expect(fitPlan.paper.y).toBeCloseTo(-540, 4)
    expect(fitPlan.paper.width).toBeCloseTo(3840, 4)
    expect(fitPlan.paper.height).toBeCloseTo(2160, 4)
    expect(project(fitPlan, 0, 540).x).toBeCloseTo(600, 4)
    expect(project(fitPlan, 0, 540).y).toBeCloseTo(540, 4)

    // Fill at 2x center: scaled by 2520/1920 = 1.3125, center stays exact.
    const fillPlan = pdfZoomPlan(wide, slide16x9, 'fill', 1, { scale: 2, cx: 0.5, cy: 0.5 })
    expect(fillPlan.viewportScale).toBeCloseTo((2520 / 1920) * 2, 5)
    expect(fillPlan.transform[0]).toBeCloseTo(1, 6)
    expect(fillPlan.transform[3]).toBeCloseTo(1, 6)
    expect(project(fillPlan, 960, 540).x).toBeCloseTo(1260, 4)
    expect(project(fillPlan, 960, 540).y).toBeCloseTo(540, 4)

    // Stretch at 4x center: non-uniform X/Y scale maps page corners and center exactly.
    const stretchPlan = pdfZoomPlan(wide, slide16x9, 'stretch', 1, { scale: 4, cx: 0.5, cy: 0.5 })
    expect(project(stretchPlan, 960, 540).x).toBeCloseTo(1260, 4)
    expect(project(stretchPlan, 960, 540).y).toBeCloseTo(540, 4)
    // A point 1/8 right and 1/8 down from center (the edge of the 4x view) hits the tile corner.
    expect(project(stretchPlan, 960 + 240, 540 + 135).x).toBeCloseTo(2520, 4)
    expect(project(stretchPlan, 960 + 240, 540 + 135).y).toBeCloseTo(1080, 4)
  })

  it('4:3 page on 16:9 canvas in Fill maps center and cropped top/bottom accurately', () => {
    const fillPlan = pdfZoomPlan(stage, page, 'fill', 1, { scale: 2, cx: 0.5, cy: 0.5 })
    expect(fillPlan.viewportScale).toBeCloseTo(4, 5)
    expect(project(fillPlan, 480, 360).x).toBeCloseTo(960, 4)
    expect(project(fillPlan, 480, 360).y).toBeCloseTo(540, 4)
    expect(fillPlan.paper.y).toBeCloseTo(-900, 4)
  })

  it('never returns zero dimensions', () => {
    const p = pdfZoomPlan({ width: 0, height: 0 }, page, 'fit', 1, { scale: 2, cx: 0.5, cy: 0.5 })
    expect(p.width).toBeGreaterThanOrEqual(1)
    expect(p.height).toBeGreaterThanOrEqual(1)
  })
})
