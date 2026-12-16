import { describe, expect, it } from 'vitest'
import { canvasChangedText, canvasToast, hideCanvasToast, showCanvasToast } from './canvas-toast'

describe('canvas toast', () => {
  it('says the real size that is now in force', () => {
    expect(canvasChangedText({ width: 1920, height: 1080 })).toBe('Canvas changed to 1920×1080')
    expect(canvasChangedText({ width: 3840, height: 1080 })).toBe('Canvas changed to 3840×1080')
  })

  it('shows again with a new id when the same size is picked twice, then hides', () => {
    showCanvasToast({ width: 1280, height: 720 })
    const first = canvasToast()
    expect(first?.text).toBe('Canvas changed to 1280×720')
    showCanvasToast({ width: 1280, height: 720 })
    expect(canvasToast()?.id).not.toBe(first?.id)
    hideCanvasToast()
    expect(canvasToast()).toBeNull()
  })
})
