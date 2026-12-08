import { describe, expect, it } from 'vitest'
import {
  clampViewportRect,
  clampZoomLevel,
  formatZoomLabel,
  viewportRectFromZoom,
  viewportRectToPercentStyle
} from './program-zoom'

describe('program-zoom math', () => {
  describe('formatZoomLabel', () => {
    it('formats multiplier labels with multiplication sign and trimmed .0', () => {
      expect(formatZoomLabel(1)).toBe('1\u00D7')
      expect(formatZoomLabel(2)).toBe('2\u00D7')
      expect(formatZoomLabel(1.5)).toBe('1.5\u00D7')
      expect(formatZoomLabel(2.04)).toBe('2\u00D7')
      expect(formatZoomLabel(1.25)).toBe('1.3\u00D7')
    })

    it('formats percent labels rounded to whole percentages', () => {
      expect(formatZoomLabel(1, 'percent')).toBe('100%')
      expect(formatZoomLabel(2, 'percent')).toBe('200%')
      expect(formatZoomLabel(1.5, 'percent')).toBe('150%')
      expect(formatZoomLabel(1.333, 'percent')).toBe('133%')
    })

    it('falls back to 1x / 100% for invalid or non-positive values', () => {
      expect(formatZoomLabel(0)).toBe('1\u00D7')
      expect(formatZoomLabel(-2)).toBe('1\u00D7')
      expect(formatZoomLabel(Number.NaN)).toBe('1\u00D7')
      expect(formatZoomLabel(Number.POSITIVE_INFINITY, 'percent')).toBe('100%')
    })
  })

  describe('clampZoomLevel', () => {
    it('clamps values within bounds', () => {
      expect(clampZoomLevel(0.5)).toBe(1)
      expect(clampZoomLevel(2.5)).toBe(2.5)
      expect(clampZoomLevel(10)).toBe(4)
      expect(clampZoomLevel(Number.NaN)).toBe(1)
    })

    it('respects custom min and max bounds', () => {
      expect(clampZoomLevel(0.25, 0.5, 8)).toBe(0.5)
      expect(clampZoomLevel(6, 0.5, 8)).toBe(6)
      expect(clampZoomLevel(12, 0.5, 8)).toBe(8)
    })
  })

  describe('clampViewportRect', () => {
    it('keeps valid rectangles unchanged', () => {
      expect(clampViewportRect({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 })).toEqual({
        x: 0.25,
        y: 0.25,
        width: 0.5,
        height: 0.5
      })
    })

    it('clamps negative offsets and right/bottom overflow', () => {
      expect(clampViewportRect({ x: -0.2, y: 0.8, width: 0.5, height: 0.5 })).toEqual({
        x: 0,
        y: 0.5,
        width: 0.5,
        height: 0.5
      })
    })

    it('clamps oversized width and height to [0, 1]', () => {
      expect(clampViewportRect({ x: 0.3, y: 0.4, width: 1.5, height: 2 })).toEqual({
        x: 0,
        y: 0,
        width: 1,
        height: 1
      })
    })

    it('handles non-finite numbers safely', () => {
      expect(
        clampViewportRect({
          x: Number.NaN,
          y: Number.POSITIVE_INFINITY,
          width: Number.NaN,
          height: -1
        })
      ).toEqual({
        x: 0,
        y: 0,
        width: 0,
        height: 0
      })
    })
  })

  describe('viewportRectFromZoom', () => {
    it('centers the viewport at 2x zoom', () => {
      expect(viewportRectFromZoom(2)).toEqual({
        x: 0.25,
        y: 0.25,
        width: 0.5,
        height: 0.5
      })
    })

    it('clamps off-center pan coordinates to the slide edges', () => {
      expect(viewportRectFromZoom(2, 0.95, 0.05)).toEqual({
        x: 0.5,
        y: 0,
        width: 0.5,
        height: 0.5
      })
    })
  })

  describe('viewportRectToPercentStyle', () => {
    it('converts clamped normalized rect into percentage strings', () => {
      expect(viewportRectToPercentStyle({ x: 0.4, y: 0.3333, width: 0.5, height: 0.5 })).toEqual({
        left: '40%',
        top: '33.3%',
        width: '50%',
        height: '50%'
      })
    })
  })
})
