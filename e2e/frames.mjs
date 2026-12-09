// Helpers shared by the e2e suites: check() stops the run at the first failure like the
// suites always did, and frames are sampled from a window's own compositor
// (webContents.capturePage), never from the desktop.
import * as fs from 'node:fs'
import * as path from 'node:path'

export function check(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`)
  console.log(`ok - ${msg}`)
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export const lum = ([r, g, b]) => Math.max(r, g, b)
export const isBlack = (p) => lum(p) <= 8

/** Fraction of sampled pixels that are not black (0..1). */
export const notBlack = (px) => px.filter((p) => !isBlack(p)).length / px.length

/** A grid of `cols`×`rows` sample points inside a frameW×frameH picture. */
export function grid(cols, rows, frameW = 1920, frameH = 1080) {
  const pts = []
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      pts.push([((gx + 0.5) * frameW) / cols, ((gy + 0.5) * frameH) / rows])
    }
  }
  return pts
}

/**
 * Pixel reads of one window's own picture at `points`, given in frameW×frameH
 * coordinates and scaled to the captured size; `saveDir` also writes each saved
 * frame as a PNG.
 */
export function frameTools({ app, title, width = 1920, height = 1080, saveDir = null }) {
  let seq = 0

  /** Samples [r,g,b] at points of the window; `save` also writes it as PNG. */
  async function dumpFrame(points, save = false) {
    // Playwright occasionally reports "Resulting promise was garbage collected"
    // when a main-process GC hits during evaluate; retry that.
    for (let attempt = 1; ; attempt++) {
      try {
        return await dumpFrameOnce(points, save)
      } catch (e) {
        if (attempt >= 3 || !/garbage collected/.test(String(e))) throw e
      }
    }
  }

  async function dumpFrameOnce(points, save) {
    const f = await app.evaluate(
      async ({ BrowserWindow }, [t, pts, fw, fh, png]) => {
        const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && x.getTitle() === t)
        if (!w) return null
        const img = await w.webContents.capturePage()
        const { width, height } = img.getSize()
        if (!width || !height) return null
        const bmp = img.toBitmap() // BGRA
        const px = pts.map(([x, y]) => {
          const sx = Math.min(width - 1, Math.floor((x * width) / fw))
          const sy = Math.min(height - 1, Math.floor((y * height) / fh))
          const i = (sy * width + sx) * 4
          return [bmp[i + 2], bmp[i + 1], bmp[i]]
        })
        return { width, height, px, png: png ? img.toPNG().toString('base64') : null }
      },
      [title, points, width, height, save]
    )
    if (!f) return null
    let file = null
    if (f.png && saveDir) {
      file = path.join(saveDir, `output-${++seq}.png`)
      fs.writeFileSync(file, Buffer.from(f.png, 'base64'))
    }
    return { file, width: f.width, height: f.height, px: f.px }
  }

  /** Polls output frames until `pred(px)` holds; returns the frame. */
  async function waitFrame(points, pred, what, timeout = 5000) {
    const end = Date.now() + timeout
    let f = null
    while (Date.now() < end) {
      f = await dumpFrame(points)
      if (f && pred(f.px)) return f
      await sleep(150)
    }
    throw new Error(`ASSERT: ${what} (last frame: ${JSON.stringify(f?.px)})`)
  }

  return { dumpFrame, waitFrame }
}

/**
 * Runs in a renderer for `ms`: on every animation frame, records 1 if the topmost
 * visible slide layer has a decoded image, canvas or video frame, else 0. A 0 on
 * any frame is a black flash.
 */
export function layerRecorder(sel, ms) {
  return new Promise((resolve) => {
    const frames = []
    const end = performance.now() + ms
    const tick = () => {
      // The topmost visible layer covers the rest (it has a black background).
      const top = [...document.querySelectorAll(sel)]
        .filter((l) => Number(getComputedStyle(l).opacity) > 0)
        .pop()
      const img = top?.querySelector('img')
      const cv = top?.querySelector('canvas')
      const v = top?.querySelector('video')
      frames.push(
        (img && img.complete && img.naturalWidth > 0) ||
          (cv && cv.width > 0) ||
          (v && v.readyState >= 2)
          ? 1
          : 0
      )
      if (performance.now() < end) requestAnimationFrame(tick)
      else resolve(frames)
    }
    requestAnimationFrame(tick)
  })
}
export const recorderSrc = (sel, ms) => `(${layerRecorder.toString()})(${JSON.stringify(sel)}, ${ms})`
