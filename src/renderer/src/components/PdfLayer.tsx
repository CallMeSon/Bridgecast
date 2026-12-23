import { useEffect, useRef, useState } from 'react'
import type { DeckFit } from '../../../shared/canvas'
import type { Zoom } from '../../../shared/zoom'
import { decodeLayerImage, showPdfPage, showPdfZoomTile } from './pdf-page'
import {
  acquirePdf,
  dropPdfPage,
  freePdfCanvas,
  releasePdf,
  renderPdfPage,
  renderPdfZoomTile,
  type PdfEntry
} from './pdf-doc'

/** A resize redraws once it settles for this long; CSS scales the drawn page meanwhile. */
const RESIZE_SETTLE_MS = 150

interface Props {
  url: string
  /** 1-based page of the document. */
  page: number
  /** The slide's PNG, shown instead when pdf.js cannot draw the page. */
  poster: string
  fit: DeckFit
  /** Active zoom on this surface (absent or 1x on unzoomed outputs like OMT/NDI). */
  zoom?: Zoom
  /** The page is drawn (or the poster has decoded): the layer can go on screen. */
  onReady: () => void
  /** Both the PDF draw and its poster fallback failed: keep the previous picture. */
  onError?: (why: unknown) => void
}

/**
 * One page of a deck's source.pdf, vector-drawn into a canvas sized for this layer's box
 * at the device pixel ratio. The document is loaded once per deck and shared by the
 * layers (and released with the last one). After drawing, the next page is rendered
 * ahead into the document's cache, so the next layer is ready at once. While zoomed, a
 * second tile canvas overlays only the visible region at native stage resolution once
 * movement settles; the 1x base canvas stays underneath so a slow or failed redraw never
 * flashes or goes black. A page that cannot be drawn shows the PNG poster and logs the
 * error; the other pages stay vector. A page that is only slow shows the poster until drawn.
 */
export function PdfLayer({
  url,
  page,
  poster,
  fit,
  zoom,
  onReady,
  onError
}: Props): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const tileCanvas = useRef<HTMLCanvasElement>(null)
  const posterRef = useRef<HTMLImageElement>(null)
  const drawn = useRef(false)
  const [failed, setFailed] = useState(false)
  // Still drawing after PDF_PENDING_MS: the poster stands in until the page arrives.
  const [slow, setSlow] = useState(false)
  const showPoster = failed || slow
  const [posterReady, setPosterReady] = useState(false)
  const ready = useRef(onReady)
  const errorCb = useRef(onError)
  useEffect(() => {
    ready.current = onReady
    errorCb.current = onError
  })
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const measure = (): void => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (w > 0 && h > 0)
        setSize((s) => (s && s.width === w && s.height === h ? s : { width: w, height: h }))
    }
    measure()
    let settle: ReturnType<typeof setTimeout> | undefined
    const ro = new ResizeObserver(() => {
      clearTimeout(settle)
      settle = setTimeout(measure, RESIZE_SETTLE_MS)
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
      clearTimeout(settle)
    }
  }, [])

  // The shared document: held for the life of the layer, not per render (a resize must not reload it).
  const held = useRef<PdfEntry | null>(null)
  useEffect(() => {
    const e = acquirePdf(url)
    held.current = e
    return () => {
      held.current = null
      releasePdf(e)
    }
  }, [url])

  useEffect(() => {
    const entry = held.current
    if (!size || !entry || failed) return
    const dpr = window.devicePixelRatio || 1
    return showPdfPage(
      {
        render: () => renderPdfPage(entry, page, size, fit, dpr),
        redraw: drawn.current,
        onDrawn: (src) => {
          const dst = canvas.current
          if (!dst) return
          dst.width = src.width
          dst.height = src.height
          dst.getContext('2d')?.drawImage(src, 0, 0)
          drawn.current = true
          setFailed(false)
          setSlow(false)
          setPosterReady(false)
          // Next page ahead, off screen; a failure there surfaces when that page is shown.
          renderPdfPage(entry, page + 1, size, fit, dpr, true).catch(() => undefined)
        },
        cancel: () => dropPdfPage(entry, page, size, fit, dpr),
        onFailed: () => setFailed(true),
        onSlow: () => setSlow(true),
        onReady: () => ready.current()
      },
      `${url} page ${page}`
    )
  }, [url, page, fit, size, failed])

  // Wait for the fallback poster image to decode before showing it; if it also fails,
  // keep any already-drawn canvas or report the error so SlideLayers keeps the last good picture.
  useEffect(() => {
    if (!showPoster) return
    const img = posterRef.current
    if (!img) return
    return decodeLayerImage(
      img,
      () => {
        setPosterReady(true)
        ready.current()
      },
      (e) => {
        console.warn(`[pdf] ${url} page ${page} poster ${poster} could not be loaded:`, e)
        errorCb.current?.(e)
      }
    )
  }, [showPoster, poster, url, page])

  const clearTile = (): void => {
    const dst = tileCanvas.current
    if (!dst) return
    delete dst.dataset.zoomTile
    delete dst.dataset.zoomMs
    freePdfCanvas(dst)
  }

  // Drop the zoomed tile whenever the underlying slide geometry changes or the page fails.
  useEffect(() => {
    clearTile()
    return clearTile
  }, [url, page, fit, size, failed])

  // Redraw only the visible zoomed area once zoom/pan settles; keep the previous tile and
  // the 1x base canvas underneath during movement so there is no flash, jump or black frame.
  const zoomScale = zoom?.scale ?? 1
  const zoomCx = zoom?.cx ?? 0.5
  const zoomCy = zoom?.cy ?? 0.5
  useEffect(() => {
    const entry = held.current
    if (showPoster || !size || !entry || zoomScale <= 1) {
      clearTile()
      return
    }
    const dpr = window.devicePixelRatio || 1
    const z: Zoom = { scale: zoomScale, cx: zoomCx, cy: zoomCy }
    let drawStart = 0
    return showPdfZoomTile(
      {
        render: () => {
          drawStart = performance.now()
          return renderPdfZoomTile(entry, page, size, fit, dpr, z)
        },
        onDrawn: (src, rect) => {
          const dst = tileCanvas.current
          if (!dst) return
          const ms = Math.round(performance.now() - drawStart)
          dst.width = src.width
          dst.height = src.height
          dst.getContext('2d')?.drawImage(src, 0, 0)
          dst.style.left = `${rect.x * 100}%`
          dst.style.top = `${rect.y * 100}%`
          dst.style.width = `${rect.w * 100}%`
          dst.style.height = `${rect.h * 100}%`
          dst.dataset.zoomMs = String(ms)
          dst.dataset.zoomTile = z.scale.toFixed(2)
        },
        release: freePdfCanvas
      },
      `${url} page ${page}`
    )
  }, [url, page, fit, size, showPoster, zoomScale, zoomCx, zoomCy])

  return (
    <div ref={box} className="pdf-box">
      {(!failed || !posterReady) && (
        <>
          <canvas ref={canvas} aria-hidden="true" />
          <canvas ref={tileCanvas} className="pdf-tile" aria-hidden="true" />
        </>
      )}
      {showPoster && (
        <img
          ref={posterRef}
          src={poster}
          alt=""
          draggable={false}
          // Over the canvases, which stay mounted for a late draw.
          style={{ position: 'absolute', inset: 0, opacity: posterReady ? undefined : 0 }}
        />
      )}
    </div>
  )
}
