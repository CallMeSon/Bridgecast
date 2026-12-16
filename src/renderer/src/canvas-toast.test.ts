import { describe, expect, it } from 'vitest'
import {
  canvasChangedText,
  canvasToast,
  eventOwnsCanvas,
  hideCanvasToast,
  showCanvasToast
} from './canvas-toast'

describe('eventOwnsCanvas', () => {
  const shown = { deckId: 'd1', index: 0, file: '001.png' }

  it('is true for the viewed event at STANDBY, even when another event was last on air', () => {
    expect(
      eventOwnsCanvas(
        { shown: null, kv: false, black: false, kvUrl: null, airEvent: 'other' },
        'viewed'
      )
    ).toBe(true)
    expect(
      eventOwnsCanvas(
        { shown: null, kv: false, black: false, kvUrl: 'slide://kv/a/k.png', airEvent: 'other' },
        'viewed'
      )
    ).toBe(true)
    expect(
      eventOwnsCanvas(
        { shown: null, kv: false, black: true, kvUrl: 'slide://kv/a/k.png', airEvent: 'other' },
        'viewed'
      )
    ).toBe(true)
  })

  it('is true while the viewed event itself is on air', () => {
    expect(
      eventOwnsCanvas({ shown, kv: false, black: false, kvUrl: null, airEvent: 'a' }, 'a')
    ).toBe(true)
    expect(
      eventOwnsCanvas(
        { shown: null, kv: true, black: false, kvUrl: 'slide://kv/a/k.png', airEvent: 'a' },
        'a'
      )
    ).toBe(true)
  })

  it('is false when another event has a slide (even under Black) or pressed KV on air', () => {
    expect(
      eventOwnsCanvas({ shown, kv: false, black: false, kvUrl: null, airEvent: 'a' }, 'b')
    ).toBe(false)
    expect(
      eventOwnsCanvas({ shown, kv: false, black: true, kvUrl: null, airEvent: 'a' }, 'b')
    ).toBe(false)
    expect(
      eventOwnsCanvas(
        { shown: null, kv: true, black: false, kvUrl: 'slide://kv/a/k.png', airEvent: 'a' },
        'b'
      )
    ).toBe(false)
  })
})

describe('canvas toast', () => {
  it('says the real size that is now in force, or names the event when another is on air', () => {
    expect(canvasChangedText({ width: 1920, height: 1080 })).toBe('Canvas changed to 1920×1080')
    expect(canvasChangedText({ width: 3840, height: 1080 })).toBe('Canvas changed to 3840×1080')
    expect(canvasChangedText({ width: 3840, height: 2160 }, 'Event B')).toBe(
      'Canvas for Event B set to 3840×2160'
    )
  })

  it('shows again with a new id when the same size is picked twice, then hides', () => {
    showCanvasToast({ width: 1280, height: 720 })
    const first = canvasToast()
    expect(first?.text).toBe('Canvas changed to 1280×720')
    showCanvasToast({ width: 1280, height: 720 })
    expect(canvasToast()?.id).not.toBe(first?.id)
    showCanvasToast({ width: 3840, height: 2160 }, 'Gala')
    expect(canvasToast()?.text).toBe('Canvas for Gala set to 3840×2160')
    hideCanvasToast()
    expect(canvasToast()).toBeNull()
  })
})
