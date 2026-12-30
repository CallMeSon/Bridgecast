// Same legacy build and bundled worker as the importer (see ../import/pdf.ts).
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { SLIDE_IN_PARTS } from '../../../shared/ipc'
import type { DeckFit } from '../../../shared/canvas'
import type { Zoom } from '../../../shared/zoom'
import { pdfRenderSize, pdfZoomPlan } from '../pdf-render'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

/** Rendered pages kept per document (current, next and a step back). */
const KEEP_PAGES = 4

/** pdf.js pages that keep their decoded images (the current one and the one rendered ahead). */
const KEEP_DECODED = 2

export interface PdfEntry {
  url: string
  refs: number
  /** Stops the read when the last layer goes away. */
  stop: AbortController
  task: Promise<pdfjs.PDFDocumentLoadingTask>
  doc: Promise<pdfjs.PDFDocumentProxy>
  /** Rendered pages by `page:width x height`, oldest first. */
  pages: Map<string, PageJob>
  renders: Set<pdfjs.RenderTask>
  /** Pages last drawn and not cleaned up, oldest first (see `keepDecoded`). */
  decoded: pdfjs.PDFPageProxy[]
  closed: boolean
}

/** One page render; layers waiting on it count as users, a render ahead does not. */
interface PageJob {
  canvas: Promise<HTMLCanvasElement>
  users: number
  render: pdfjs.RenderTask | null
  done: boolean
  dropped: boolean
}

const entries = new Map<string, PdfEntry>()

/**
 * Gives pdf.js the file in the 2 MB answers of the Tauri slide handler: what the page on air needs at
 * once, the rest in the background.
 */
async function readInParts(url: string, signal: AbortSignal): Promise<pdfjs.PDFDataRangeTransport> {
  const PART = 2 * 1024 * 1024
  const ask = async (init: RequestInit): Promise<Response> => {
    const res = await fetch(url, { ...init, signal })
    if (!res.ok) throw new Error(`The PDF could not be read (${res.status})`)
    return res
  }
  // Every ask has an end: the mapped decks folder answers an open one with the whole file.
  const get = (from: number, end = Infinity): Promise<Response> =>
    ask({ headers: { Range: `bytes=${from}-${Math.min(end, from + PART - 1)}` } })
  const read = async (from: number, end?: number): Promise<Uint8Array> =>
    new Uint8Array(await (await get(from, end)).arrayBuffer())
  const head = await get(0)
  const first = new Uint8Array(await head.arrayBuffer())
  // The mapped folder does not show the page Content-Range, so there the size takes a HEAD.
  const total = Number(
    head.headers.get('Content-Range')?.split('/')[1] ??
      (await ask({ method: 'HEAD' })).headers.get('Content-Length')
  )
  const source = new pdfjs.PDFDataRangeTransport(total, first)
  const readNeeded = async (begin: number, end: number): Promise<void> => {
    const part = new Uint8Array(end - begin)
    for (let at = 0; at < part.length;) {
      const bytes = await read(begin + at, end - 1)
      part.set(bytes, at)
      at += bytes.length
    }
    source.onDataRange(begin, part)
  }
  const readRest = async (at: number): Promise<void> => {
    while (at < total) {
      const bytes = await read(at)
      at += bytes.length
      source.onDataProgressiveRead(bytes)
    }
    source.onDataProgressiveDone()
  }
  // A page that misses a part stays on its PNG; the others are drawn.
  const lost = (e: unknown): void => {
    if (!signal.aborted) console.error(`[pdf] a part of ${url} could not be read:`, e)
  }
  source.requestDataRange = (begin, end) => void readNeeded(begin, end).catch(lost)
  void readRest(first.length).catch(lost)
  return source
}

/** One loaded document per URL (deck); every `acquirePdf` needs a matching `releasePdf`. */
export function acquirePdf(url: string): PdfEntry {
  let e = entries.get(url)
  if (!e) {
    const stop = new AbortController()
    const open = (
      source: { url: string } | { range: pdfjs.PDFDataRangeTransport }
    ): pdfjs.PDFDocumentLoadingTask =>
      // pdf.js draws on software canvases unless asked: an image-heavy page takes about 5x longer.
      pdfjs.getDocument({ ...source, enableHWA: true })
    const task = SLIDE_IN_PARTS
      ? readInParts(url, stop.signal).then((range) => open({ range }))
      : Promise.resolve(open({ url }))
    e = {
      url,
      refs: 0,
      stop,
      task,
      doc: task.then((t) => t.promise),
      pages: new Map(),
      renders: new Set(),
      decoded: [],
      closed: false
    }
    // A failed load surfaces through renderPdfPage; do not leave it unhandled here.
    e.doc.catch(() => undefined)
    entries.set(url, e)
  }
  e.refs++
  return e
}

/** Drops a reference; the last one cancels renders and destroys the document, worker and canvases. */
export function releasePdf(e: PdfEntry): void {
  if (--e.refs > 0) return
  e.closed = true
  entries.delete(e.url)
  e.renders.forEach((r) => r.cancel())
  e.renders.clear()
  for (const p of e.pages.values()) void p.canvas.then(freePdfCanvas, () => undefined)
  e.pages.clear()
  e.stop.abort()
  void e.task.then((t) => t.destroy()).catch(() => undefined)
}

/**
 * `cleanup()` drops a page's decoded images, so a zoom redraw would decode them again (seconds
 * on an image-heavy page). The last pages drawn keep them; older ones give the memory back.
 */
function keepDecoded(e: PdfEntry, p: pdfjs.PDFPageProxy): void {
  e.decoded = [...e.decoded.filter((x) => x !== p), p]
  while (e.decoded.length > KEEP_DECODED) e.decoded.shift()!.cleanup()
}

export function freePdfCanvas(c: HTMLCanvasElement): void {
  c.width = 0
  c.height = 0
}

/**
 * The page drawn for a stage of `stage` CSS pixels (cached: asking again, e.g. for the
 * page that was rendered ahead, returns the same canvas). Rejects when pdf.js cannot
 * load or draw it.
 */
export function renderPdfPage(
  e: PdfEntry,
  page: number,
  stage: { width: number; height: number },
  fit: DeckFit,
  dpr: number,
  ahead = false
): Promise<HTMLCanvasElement> {
  const key = pageKey(page, stage, fit, dpr)
  // Someone wants this page now: a render ahead of any other page is in its way.
  if (!ahead) dropAhead(e, key)
  const hit = e.pages.get(key)
  if (hit) {
    if (!ahead) hit.users++
    return hit.canvas
  }
  const job: PageJob = {
    canvas: null!,
    users: ahead ? 0 : 1,
    render: null,
    done: false,
    dropped: false
  }
  const draw = async (): Promise<HTMLCanvasElement> => {
    const doc = await e.doc
    if (page < 1 || page > doc.numPages) throw new Error(`page ${page} of ${doc.numPages}`)
    const p = await doc.getPage(page)
    if (job.dropped) throw new Error('render given up')
    const base = p.getViewport({ scale: 1 })
    const size = pdfRenderSize(stage, base, fit, dpr)
    const viewport = p.getViewport({ scale: size.scale })
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no 2d canvas')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, size.width, size.height)
    // Rounding (and Stretch) make the viewport differ slightly from the canvas.
    const transform: number[] = [
      size.width / viewport.width,
      0,
      0,
      size.height / viewport.height,
      0,
      0
    ]
    const render = p.render({ canvasContext: ctx, canvas, viewport, transform })
    job.render = render
    e.renders.add(render)
    try {
      await render.promise
    } finally {
      job.render = null
      e.renders.delete(render)
      keepDecoded(e, p)
    }
    return canvas
  }
  const made = draw()
  job.canvas = made
  e.pages.set(key, job)
  made.then(
    () => (job.done = true),
    () => {
      if (e.pages.get(key) === job) e.pages.delete(key)
    }
  )
  while (e.pages.size > KEEP_PAGES) {
    const [oldest] = e.pages.keys()
    const old = e.pages.get(oldest)
    e.pages.delete(oldest)
    // The oldest page may be on screen in a layer: it keeps its own copy, so free this one.
    void old?.canvas.then(freePdfCanvas, () => undefined)
  }
  return made
}

/** True when the page is drawn and can go on screen at once. */
export function pdfPageDrawn(
  e: PdfEntry,
  page: number,
  stage: { width: number; height: number },
  fit: DeckFit,
  dpr: number
): boolean {
  return e.pages.get(pageKey(page, stage, fit, dpr))?.done === true
}

/** Cancels unfinished renders nobody is waiting on, except `keep`. */
function dropAhead(e: PdfEntry, keep: string): void {
  for (const [key, job] of e.pages) {
    if (key === keep || job.done || job.users > 0) continue
    job.dropped = true
    job.render?.cancel()
    e.pages.delete(key)
  }
}

/**
 * A layer no longer wants a page it asked for (it went away, or its size changed): the last
 * waiting layer cancels a render still running, so a resize does not finish every superseded size.
 */
export function dropPdfPage(
  e: PdfEntry,
  page: number,
  stage: { width: number; height: number },
  fit: DeckFit,
  dpr: number
): void {
  const key = pageKey(page, stage, fit, dpr)
  const job = e.pages.get(key)
  if (!job || job.done) return
  job.users = Math.max(0, job.users - 1)
  if (job.users > 0) return
  job.dropped = true
  job.render?.cancel()
  e.pages.delete(key)
}

function pageKey(
  page: number,
  stage: { width: number; height: number },
  fit: DeckFit,
  dpr: number
): string {
  return `${page}:${Math.round(stage.width)}x${Math.round(stage.height)}:${fit}:${dpr}`
}

export interface PdfZoomTile {
  canvas: HTMLCanvasElement
  rect: { x: number; y: number; w: number; h: number }
}

export interface PdfZoomTileJob {
  promise: Promise<PdfZoomTile>
  cancel: () => void
}

/**
 * Renders only the visible zoomed region of `page` onto a fresh offscreen canvas sized to
 * 1x stage pixels (`pdfZoomPlan`). Does not enter `e.pages`, so 1x page-ahead caching stays
 * intact. Caller copies and frees `canvas` (`freePdfCanvas`); cancellation stops pdf.js and
 * frees the offscreen canvas immediately.
 */
export function renderPdfZoomTile(
  e: PdfEntry,
  page: number,
  stage: { width: number; height: number },
  fit: DeckFit,
  dpr: number,
  zoom: Zoom
): PdfZoomTileJob {
  let cancelled = false
  let activeRender: pdfjs.RenderTask | null = null

  const draw = async (): Promise<PdfZoomTile> => {
    const doc = await e.doc
    if (cancelled || e.closed) throw new Error('zoom render cancelled')
    if (page < 1 || page > doc.numPages) throw new Error(`page ${page} of ${doc.numPages}`)
    const p = await doc.getPage(page)
    if (cancelled || e.closed) throw new Error('zoom render cancelled')
    const base = p.getViewport({ scale: 1 })
    const plan = pdfZoomPlan(stage, base, fit, dpr, zoom)
    const canvas = document.createElement('canvas')
    canvas.width = plan.width
    canvas.height = plan.height
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      freePdfCanvas(canvas)
      throw new Error('no 2d canvas')
    }
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, plan.width, plan.height)

    const { paper } = plan
    const visible =
      paper.x + paper.width > 0 &&
      paper.x < plan.width &&
      paper.y + paper.height > 0 &&
      paper.y < plan.height
    if (!visible) {
      return { canvas, rect: plan.rect }
    }

    ctx.save()
    ctx.beginPath()
    ctx.rect(paper.x, paper.y, paper.width, paper.height)
    ctx.clip()
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(paper.x, paper.y, paper.width, paper.height)

    const viewport = p.getViewport({ scale: plan.viewportScale })
    const render = p.render({
      canvasContext: ctx,
      canvas,
      viewport,
      transform: plan.transform,
      background: 'rgba(0,0,0,0)'
    })
    activeRender = render
    e.renders.add(render)
    try {
      await render.promise
      if (cancelled || e.closed) {
        freePdfCanvas(canvas)
        throw new Error('zoom render cancelled')
      }
      return { canvas, rect: plan.rect }
    } catch (err) {
      freePdfCanvas(canvas)
      throw err
    } finally {
      ctx.restore()
      activeRender = null
      e.renders.delete(render)
      keepDecoded(e, p)
    }
  }

  return {
    promise: draw(),
    cancel: () => {
      cancelled = true
      activeRender?.cancel()
    }
  }
}
