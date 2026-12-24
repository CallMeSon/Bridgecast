// Helpers shared by the e2e suites: check() stops the run at the first failure like the
// suites always did, and frames are sampled from a window's own compositor
// (webContents.capturePage), never from the desktop.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { samplePngBuffer } from './driver/png.mjs'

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
    if (typeof app.sampleWindowPixels === 'function') {
      const f = await app.sampleWindowPixels(title, points, width, height, { savePng: save })
      if (!f) return null
      let file = null
      if (f.png && saveDir) {
        file = path.join(saveDir, `output-${++seq}.png`)
        fs.writeFileSync(file, f.png)
      }
      return { file, width: f.width, height: f.height, px: f.px }
    }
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

  /**
   * The values at `points` of the pictures shown while `action` runs and `ms` after it. The
   * Tauri driver records each composited picture: its screenshot waits for the page, 260 to
   * 310 ms around a take on GitHub, longer than a whole 250 ms fade.
   */
  async function framesDuring(action, points, ms) {
    if (typeof app.castWindow === 'function') {
      const stop = await app.castWindow(title)
      await action()
      await sleep(ms)
      return (await stop()).map((png) => samplePngBuffer(png, points, width, height).px)
    }
    let until = Infinity
    const done = action().finally(() => (until = Date.now() + ms))
    const out = []
    while (Date.now() < until) {
      const f = await dumpFrame(points)
      if (f) out.push(f.px)
    }
    await done
    return out
  }

  return { dumpFrame, waitFrame, framesDuring }
}

/**
 * True when `cv` has a non-zero size and at least one non-transparent drawn pixel.
 * An empty <canvas> defaults to 300x150 with all-zero RGBA, so width > 0 alone is not enough.
 * When `scratch` is supplied, the canvas is scaled down onto it to avoid reading back full-HD
 * pixel buffers or touching `cv`'s own rendering context.
 */
export function canvasHasContent(cv, scratch = null) {
  if (!cv || !(cv.width > 0) || !(cv.height > 0)) return false
  try {
    if (scratch) {
      const sw = Math.min(cv.width, 32)
      const sh = Math.min(cv.height, 18)
      if (scratch.width !== sw) scratch.width = sw
      if (scratch.height !== sh) scratch.height = sh
      const sctx = scratch.getContext('2d', { willReadFrequently: true })
      if (sctx) {
        sctx.clearRect(0, 0, sw, sh)
        sctx.drawImage(cv, 0, 0, sw, sh)
        const d = sctx.getImageData(0, 0, sw, sh).data
        for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true
        return false
      }
    }
    const ctx = cv.getContext?.('2d', { willReadFrequently: true }) ?? cv.getContext?.('2d')
    if (!ctx) return false
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true
    return false
  } catch {
    return false
  }
}

/**
 * Inspects all layer elements in one animation frame. The topmost visible layer (opacity > 0)
 * decides whether the frame has a picture; when it does not, every layer's kind, state, loaded
 * media and missing media are recorded for diagnostics.
 */
export function inspectLayerSnapshot(elements, opacityOf, hasCanvas) {
  const describe = (el, index, opacity, top) => {
    const attr = (name) => el.getAttribute?.(name) ?? null
    const has = (q) => Boolean(el.querySelector?.(q))
    const all = (q) => [...(el.querySelectorAll?.(q) ?? [])]
    const dataKind = attr('data-kind')
    const kind = has('.pdf-box')
      ? 'pdf'
      : dataKind === 'stream' || has('.stream-layer')
        ? 'stream'
        : dataKind === 'video' || has('video')
          ? 'video'
          : has('img')
            ? 'image'
            : 'black'
    const state = attr('data-state')
    const fit = attr('data-fit')
    const loaded = []
    const missing = []
    let hasPicture = false

    for (const img of all('img')) {
      const src = img.getAttribute?.('src') || img.src || '(no src)'
      if (img.complete && img.naturalWidth > 0) {
        hasPicture = true
        loaded.push(`img ${img.naturalWidth}x${img.naturalHeight} (${src})`)
      } else if (!img.complete) {
        missing.push(`img loading (${src})`)
      } else {
        missing.push(`img broken 0x0 (${src})`)
      }
    }

    for (const cv of all('canvas')) {
      const isTile = Boolean(cv.classList?.contains('pdf-tile'))
      if (isTile && !cv.hasAttribute?.('data-zoom-tile')) continue
      const isStill = Boolean(cv.classList?.contains('stream-still'))
      if (isStill && !cv.hasAttribute?.('data-shown')) continue
      const tag = isTile ? 'pdf-tile canvas' : isStill ? 'stream-still canvas' : 'canvas'
      if (!(cv.width > 0) || !(cv.height > 0)) {
        missing.push(`${tag} ${cv.width}x${cv.height} (zero size)`)
      } else if (hasCanvas(cv)) {
        hasPicture = true
        loaded.push(`${tag} ${cv.width}x${cv.height} drawn`)
      } else {
        missing.push(`${tag} ${cv.width}x${cv.height} empty (nothing drawn)`)
      }
    }

    for (const v of all('video')) {
      if (v.hasAttribute?.('data-incoming')) continue
      const src = v.currentSrc || v.getAttribute?.('src') || v.src || '(stream)'
      if (v.readyState >= 2) {
        hasPicture = true
        loaded.push(`video readyState=${v.readyState} ${v.videoWidth}x${v.videoHeight} (${src})`)
      } else {
        const err = v.error ? ` error=${v.error.code}` : ''
        missing.push(`video readyState=${v.readyState}${err} (${src})`)
      }
    }

    if (loaded.length === 0 && missing.length === 0) missing.push('no media element')
    return { index, kind, dataKind, state, fit, opacity, top, hasPicture, loaded, missing }
  }

  const opacities = elements.map((el) => Number(opacityOf(el)))
  let topIndex = -1
  for (let i = opacities.length - 1; i >= 0; i--) {
    if (opacities[i] > 0) {
      topIndex = i
      break
    }
  }
  if (topIndex === -1) {
    const layers = elements.map((el, i) => describe(el, i, opacities[i], false))
    return {
      ok: false,
      reason: elements.length ? 'no visible layer (all opacity 0)' : 'no layer elements',
      layers
    }
  }
  const topInfo = describe(elements[topIndex], topIndex, opacities[topIndex], true)
  if (topInfo.hasPicture) return { ok: true }
  const layers = elements.map((el, i) =>
    i === topIndex ? topInfo : describe(el, i, opacities[i], false)
  )
  return {
    ok: false,
    reason: topInfo.missing.join('; ') || 'top visible layer has no picture',
    layers
  }
}

/**
 * Runs in a renderer for `ms`: on every animation frame, records 1 if the topmost
 * visible slide layer has a decoded image, drawn canvas or video frame, else 0. A 0 on
 * any frame is a black flash.
 */
export function layerRecorder(
  sel,
  ms,
  hasCanvasFn = canvasHasContent,
  inspectFn = inspectLayerSnapshot
) {
  return new Promise((resolve) => {
    const frames = []
    const scratch = document.createElement('canvas')
    const end = performance.now() + ms
    const tick = () => {
      const els = [...document.querySelectorAll(sel)]
      const snap = inspectFn(
        els,
        (l) => getComputedStyle(l).opacity,
        (cv) => hasCanvasFn(cv, scratch)
      )
      frames.push(snap.ok ? 1 : 0)
      if (performance.now() < end) requestAnimationFrame(tick)
      else resolve(frames)
    }
    requestAnimationFrame(tick)
  })
}
export const recorderSrc = (sel, ms) =>
  `((hasCanvas, inspect) => (${layerRecorder.toString()})(${JSON.stringify(sel)}, ${ms}, hasCanvas, inspect))(${canvasHasContent.toString()}, ${inspectLayerSnapshot.toString()})`

/**
 * Runs in a renderer for `ms` and records detailed evidence for every frame judged black:
 * window name, timestamp, reason, and each layer's kind, state, loaded and missing media.
 */
export function layerEvidenceRecorder(
  sel,
  ms,
  windowName,
  hasCanvasFn = canvasHasContent,
  inspectFn = inspectLayerSnapshot
) {
  return new Promise((resolve) => {
    let total = 0
    const blackFrames = []
    const scratch = document.createElement('canvas')
    const start = performance.now()
    const end = start + ms
    const tick = () => {
      const now = performance.now()
      const els = [...document.querySelectorAll(sel)]
      const snap = inspectFn(
        els,
        (l) => getComputedStyle(l).opacity,
        (cv) => hasCanvasFn(cv, scratch)
      )
      if (!snap.ok) {
        blackFrames.push({
          window: windowName,
          frame: total,
          t: Math.round(now - start),
          reason: snap.reason,
          layers: snap.layers
        })
      }
      total++
      if (now < end) requestAnimationFrame(tick)
      else {
        resolve({
          window: windowName,
          total,
          min: total === 0 ? Infinity : blackFrames.length === 0 ? 1 : 0,
          blackFrames
        })
      }
    }
    requestAnimationFrame(tick)
  })
}

export const evidenceRecorderSrc = (sel, ms, windowName) =>
  `((hasCanvas, inspect) => (${layerEvidenceRecorder.toString()})(${JSON.stringify(sel)}, ${ms}, ${JSON.stringify(windowName)}, hasCanvas, inspect))(${canvasHasContent.toString()}, ${inspectLayerSnapshot.toString()})`

/** Formats black-frame evidence and optional screenshot paths for test failure output. */
export function formatBlackFrameEvidence(reports, screenshots = []) {
  const lines = []
  for (const r of reports) {
    if (r.total <= 10) {
      lines.push(`${r.window}: too few frames recorded (${r.total}, need > 10)`)
    }
    for (const bf of r.blackFrames ?? []) {
      lines.push(`[${bf.window}] t=${bf.t}ms frame=#${bf.frame}: ${bf.reason}`)
      if (!bf.layers?.length) {
        lines.push('  (no layer elements)')
      } else {
        for (const l of bf.layers) {
          const role = l.top ? ' [top]' : ''
          const fit = l.fit ? ` fit=${l.fit}` : ''
          const loaded = l.loaded.length ? ` loaded=[${l.loaded.join(', ')}]` : ''
          const missing = l.missing.length ? ` missing=[${l.missing.join(', ')}]` : ''
          lines.push(
            `  layer#${l.index}${role} kind=${l.kind} state=${l.state ?? 'none'} opacity=${l.opacity}${fit}${loaded}${missing}`
          )
        }
      }
    }
  }
  for (const s of screenshots) lines.push(`screenshot: ${s}`)
  return lines.join('\n')
}
