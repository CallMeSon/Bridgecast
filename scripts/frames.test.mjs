import { describe, expect, it } from 'vitest'
import {
  canvasHasContent,
  evidenceRecorderSrc,
  formatBlackFrameEvidence,
  inspectLayerSnapshot,
  recorderSrc
} from '../e2e/frames.mjs'

function makeCanvas(width, height, data, { classes = [], attrs = {} } = {}) {
  const buf = data ?? new Uint8ClampedArray(Math.max(0, width * height * 4))
  return {
    width,
    height,
    classList: { contains: (c) => classes.includes(c) },
    hasAttribute: (k) => k in attrs,
    getAttribute: (k) => attrs[k] ?? null,
    getContext: () => ({
      getImageData: () => ({ data: buf })
    })
  }
}

function makeScratch() {
  let buf = new Uint8ClampedArray(0)
  return {
    width: 0,
    height: 0,
    getContext() {
      return {
        clearRect: () => {
          buf = new Uint8ClampedArray(this.width * this.height * 4)
        },
        drawImage: (src) => {
          const srcData = src.getContext('2d').getImageData(0, 0, src.width, src.height).data
          buf = new Uint8ClampedArray(this.width * this.height * 4)
          // Copy non-zero alpha presence so downscale mirrors real 2D drawImage.
          for (let i = 3; i < srcData.length; i += 4) {
            if (srcData[i] > 0) {
              buf[3] = srcData[i]
              break
            }
          }
        },
        getImageData: () => ({ data: buf })
      }
    }
  }
}

function makeLayer({
  attrs = {},
  opacity = 1,
  pdfBox = false,
  streamLayer = false,
  imgs = [],
  canvases = [],
  videos = []
} = {}) {
  return {
    opacity,
    getAttribute: (k) => attrs[k] ?? null,
    querySelector: (q) => {
      if (q === '.pdf-box') return pdfBox ? {} : null
      if (q === '.stream-layer') return streamLayer ? {} : null
      if (q === 'video') return videos[0] ?? null
      if (q === 'img') return imgs[0] ?? null
      return null
    },
    querySelectorAll: (q) => {
      if (q === 'img') return imgs
      if (q === 'canvas') return canvases
      if (q === 'video') return videos
      return []
    }
  }
}

describe('canvasHasContent', () => {
  it('rejects a zero-size canvas', () => {
    expect(canvasHasContent(makeCanvas(0, 0))).toBe(false)
    expect(canvasHasContent(makeCanvas(300, 0))).toBe(false)
  })

  it('rejects a sized canvas with nothing drawn on it', () => {
    expect(canvasHasContent(makeCanvas(300, 150))).toBe(false)
    expect(canvasHasContent(makeCanvas(1920, 1080), makeScratch())).toBe(false)
  })

  it('accepts a canvas with drawn pixels (direct and via scratch)', () => {
    const px = new Uint8ClampedArray(4 * 4 * 4)
    px[3] = 255
    expect(canvasHasContent(makeCanvas(4, 4, px))).toBe(true)
    expect(canvasHasContent(makeCanvas(4, 4, px), makeScratch())).toBe(true)
  })
})

describe('inspectLayerSnapshot', () => {
  it('flags an empty canvas on a visible PDF layer as black', () => {
    const emptyCv = makeCanvas(300, 150)
    const layer = makeLayer({
      attrs: { 'data-state': 'shown', 'data-fit': 'fit' },
      pdfBox: true,
      canvases: [emptyCv]
    })
    const snap = inspectLayerSnapshot(
      [layer],
      (l) => l.opacity,
      (cv) => canvasHasContent(cv)
    )
    expect(snap.ok).toBe(false)
    expect(snap.reason).toContain('canvas 300x150 empty (nothing drawn)')
    expect(snap.layers).toHaveLength(1)
    expect(snap.layers[0]).toMatchObject({
      index: 0,
      kind: 'pdf',
      state: 'shown',
      top: true
    })
  })

  it('accepts a drawn canvas on a visible PDF layer', () => {
    const px = new Uint8ClampedArray(4 * 4 * 4)
    px[0] = 255
    px[1] = 255
    px[2] = 255
    px[3] = 255
    const drawnCv = makeCanvas(4, 4, px)
    const layer = makeLayer({
      attrs: { 'data-state': 'shown' },
      pdfBox: true,
      canvases: [drawnCv]
    })
    const snap = inspectLayerSnapshot(
      [layer],
      (l) => l.opacity,
      (cv) => canvasHasContent(cv)
    )
    expect(snap.ok).toBe(true)
  })

  it('flags a broken or still-loading image and records all stacked layers', () => {
    const prev = makeLayer({
      attrs: { 'data-state': 'shown', 'data-fit': 'fit' },
      opacity: 1,
      imgs: [
        {
          src: 'slide://d/001.png',
          getAttribute: () => 'slide://d/001.png',
          complete: true,
          naturalWidth: 1920,
          naturalHeight: 1080
        }
      ]
    })
    const broken = makeLayer({
      attrs: { 'data-state': 'shown', 'data-fit': 'fit' },
      opacity: 1,
      imgs: [
        {
          src: 'slide://d/002.png',
          getAttribute: () => 'slide://d/002.png',
          complete: true,
          naturalWidth: 0,
          naturalHeight: 0
        }
      ]
    })
    const pending = makeLayer({
      attrs: { 'data-state': 'pending', 'data-fit': 'fit' },
      opacity: 0,
      imgs: [
        {
          src: 'slide://d/003.png',
          getAttribute: () => 'slide://d/003.png',
          complete: false,
          naturalWidth: 0,
          naturalHeight: 0
        }
      ]
    })
    const snap = inspectLayerSnapshot([prev, broken, pending], (l) => l.opacity, canvasHasContent)
    expect(snap.ok).toBe(false)
    expect(snap.reason).toContain('img broken 0x0 (slide://d/002.png)')
    expect(snap.layers).toHaveLength(3)
    expect(snap.layers[0]).toMatchObject({
      top: false,
      kind: 'image',
      loaded: ['img 1920x1080 (slide://d/001.png)']
    })
    expect(snap.layers[1]).toMatchObject({
      top: true,
      kind: 'image',
      missing: ['img broken 0x0 (slide://d/002.png)']
    })
    expect(snap.layers[2]).toMatchObject({
      top: false,
      state: 'pending',
      opacity: 0,
      missing: ['img loading (slide://d/003.png)']
    })
  })

  it('ignores hidden stream-still canvases and catches an unready stream', () => {
    const hiddenStill = makeCanvas(300, 150, null, { classes: ['stream-still'] })
    const unreadyVideo = {
      readyState: 0,
      videoWidth: 0,
      videoHeight: 0,
      hasAttribute: () => false,
      getAttribute: () => null
    }
    const layer = makeLayer({
      attrs: { 'data-kind': 'stream', 'data-state': 'shown' },
      streamLayer: true,
      canvases: [hiddenStill],
      videos: [unreadyVideo]
    })
    const snap = inspectLayerSnapshot([layer], (l) => l.opacity, canvasHasContent)
    expect(snap.ok).toBe(false)
    expect(snap.reason).toContain('video readyState=0')
  })

  it('reports when no visible layer exists', () => {
    const pending = makeLayer({ attrs: { 'data-state': 'pending' }, opacity: 0 })
    const snap = inspectLayerSnapshot([pending], (l) => l.opacity, canvasHasContent)
    expect(snap.ok).toBe(false)
    expect(snap.reason).toContain('no visible layer')
    expect(snap.layers).toHaveLength(1)
  })
})

describe('formatBlackFrameEvidence and script serialization', () => {
  it('formats window, timestamp, layer kind/state/media, and screenshots', () => {
    const text = formatBlackFrameEvidence(
      [
        {
          window: 'Program',
          total: 59,
          min: 0,
          blackFrames: [
            {
              window: 'Program',
              frame: 14,
              t: 233,
              reason: 'img broken 0x0 (slide://d/002.png)',
              layers: [
                {
                  index: 0,
                  kind: 'image',
                  state: 'shown',
                  fit: 'fit',
                  opacity: 1,
                  top: true,
                  loaded: [],
                  missing: ['img broken 0x0 (slide://d/002.png)']
                }
              ]
            }
          ]
        }
      ],
      ['Program=/tmp/prog.png']
    )
    expect(text).toContain('[Program] t=233ms frame=#14')
    expect(text).toContain('layer#0 [top] kind=image state=shown opacity=1 fit=fit')
    expect(text).toContain('missing=[img broken 0x0 (slide://d/002.png)]')
    expect(text).toContain('screenshot: Program=/tmp/prog.png')
  })

  it('serializes valid browser scripts for both recorders', () => {
    expect(() => new Function(`return ${recorderSrc('.output-layer', 500)}`)).not.toThrow()
    expect(
      () => new Function(`return ${evidenceRecorderSrc('.output-layer', 500, 'HDMI')}`)
    ).not.toThrow()
  })
})
