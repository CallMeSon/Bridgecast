import { useEffect, useRef, useState } from 'react'
import type { DeckFit } from '../../../shared/canvas'
import type { Zoom } from '../../../shared/zoom'
import { layerDecoding } from '../warm'
import { decodeLayerImage, showPdfPage, showPdfZoomTile, VECTOR_DELAY_MS } from './pdf-page'
import {
  acquirePdf,
  dropPdfPage,
  freePdfCanvas,
  pdfPageDrawn,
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
  /** The slide's PNG: on screen until the page is drawn, and instead of a page that cannot be. */
  poster: string
  fit: DeckFit
  /** Extra attributes for the PNG (the output's paint mark). */
  imgAttrs?: Record<string, string>
  /** Active zoom on this surface (absent or 1x on unzoomed outputs like OMT/NDI). */
  zoom?: Zoom
  /** The poster has decoded (or the page is drawn): the layer can go on screen. */
  onReady: () => void
  /** Both the PDF draw and its poster fallback failed: keep the previous picture. */
  onError?: (why: unknown) => void
}

/**
 * One page of a deck's source.pdf, vector-drawn into a canvas sized for this layer's box
 * at the device pixel ratio. The slide's PNG covers the canvas until the page is drawn, so
 * a take never waits for pdf.js; both are placed by the same object-fit, so the swap does
 * not move the picture. The document is loaded once per deck and shared by the layers (and
 * released with the last one). After drawing, the next page is rendered ahead into the
 * document's cache. While zoomed, a second tile canvas overlays only the visible region at
 * native stage resolution once movement settles; the 1x base canvas stays underneath so a
 * slow or failed redraw never flashes or goes black. A page that cannot be drawn keeps the
 * PNG and logs the error; the other pages stay vector.
 */
export function PdfLayer({
  url,
  page,
  poster,
  fit,
  zoom,
  onReady,
  onError,
  imgAttrs
}: Props): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const tileCanvas = useRef<HTMLCanvasElement>(null)
  const posterRef = useRef<HTMLImageElement>(null)
  const [drawn, setDrawn] = useState(false)
  const [failed, setFailed] = useState(false)
  const showPoster = failed || !drawn
  const [posterReady, setPosterReady] = useState(false)
  const [posterError, setPosterError] = useState<{ why: unknown } | null>(null)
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
        // A drawn page (render ahead, resize) goes up at once.
        delayMs: pdfPageDrawn(entry, page, size, fit, dpr) ? 0 : VECTOR_DELAY_MS,
        onDrawn: (src) => {
          const dst = canvas.current
          if (!dst) return
          dst.width = src.width
          dst.height = src.height
          dst.getContext('2d')?.drawImage(src, 0, 0)
          setDrawn(true)
          setFailed(false)
          // Next page ahead, off screen; a failure there surfaces when that page is shown.
          renderPdfPage(entry, page + 1, size, fit, dpr, true).catch(() => undefined)
        },
        cancel: () => dropPdfPage(entry, page, size, fit, dpr),
        onFailed: () => setFailed(true),
        onReady: () => ready.current()
      },
      `${url} page ${page}`
    )
  }, [url, page, fit, size, failed])

  // The PNG puts the layer on screen as soon as it has decoded.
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
        setPosterError({ why: e })
      }
    )
  }, [showPoster, poster, url, page])

  // Neither the page nor its PNG: keep the last good picture.
  useEffect(() => {
    if (failed && posterError) errorCb.current?.(posterError.why)
  }, [failed, posterError])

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
    <div ref={box} className="pdf-box" data-slide={poster}>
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
          decoding={layerDecoding(poster)}
          {...imgAttrs}
          draggable={false}
          // Over the canvases, which stay mounted for a late draw.
          style={{ position: 'absolute', inset: 0, opacity: posterReady ? undefined : 0 }}
        />
      )}
    </div>
  )
}
