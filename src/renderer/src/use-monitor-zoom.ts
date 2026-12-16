import { useEffect, useRef, type RefObject } from 'react'
import type { Action } from '../../shared/program'
import { centreOn, coalesce, isZoomed, viewRect, zoomAtPoint, type Zoom } from '../../shared/zoom'

/** One Windows wheel notch (100 units) is a x1.1 step: finer than a +/- button press (x1.25). */
const NOTCH = 100
const NOTCH_FACTOR = 1.1

/** Zoom factor of one wheel event: lines and pages become pixels, then a +-100 clamp per event. */
export function wheelZoomFactor(deltaY: number, deltaMode: number, boxHeight: number): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * boxHeight : deltaY
  const d = Math.max(-NOTCH, Math.min(NOTCH, px))
  return Math.exp((-d * Math.log(NOTCH_FACTOR)) / NOTCH)
}

const frame = (run: () => void): void => {
  requestAnimationFrame(run)
}

export interface MonitorZoomTarget {
  getBoundingClientRect(): { left: number; top: number; width: number; height: number }
  setPointerCapture(pointerId: number): void
  dataset: { panning?: string }
  addEventListener(type: string, listener: EventListener, options?: AddEventListenerOptions): void
  removeEventListener(type: string, listener: EventListener): void
}

export interface MonitorZoomBinding {
  sync(zoom: Zoom): void
  dispose(): void
}

const sameZoom = (a: Zoom, b: Zoom): boolean =>
  a.scale === b.scale && a.cx === b.cx && a.cy === b.cy

export function attachMonitorZoom(
  el: MonitorZoomTarget,
  initialZoom: Zoom,
  onAction: (a: Action) => void,
  opts: { schedule?: (run: () => void) => void; now?: () => number } = {}
): MonitorZoomBinding {
  const schedule = opts.schedule ?? frame
  const now = opts.now ?? Date.now
  let alive = true
  let committed = initialZoom
  let target = initialZoom
  let pending: Zoom | null = null
  const inFlight: Zoom[] = []
  let gestureAt = 0

  const base = (): Zoom => {
    if ((pending === null && inFlight.length === 0) || now() - gestureAt > 250) {
      target = committed
      inFlight.length = 0
      gestureAt = 0
    }
    return target
  }

  const set = coalesce<Zoom>((z) => {
    if (!alive || !pending || !sameZoom(pending, z)) return
    pending = null
    if (!sameZoom(z, committed)) inFlight.push(z)
    onAction({ type: 'zoomSet', scale: z.scale, cx: z.cx, cy: z.cy })
  }, schedule)

  const pushTarget = (next: Zoom): void => {
    target = next
    pending = next
    gestureAt = now()
    set.push(next)
  }

  let wheelPan = { dx: 0, dy: 0 }
  let panQueued = false
  const flushPan = (): void => {
    panQueued = false
    if (!alive) return
    const { dx, dy } = wheelPan
    wheelPan = { dx: 0, dy: 0 }
    onAction({ type: 'zoomPan', dx, dy })
  }
  const frac = (e: MouseEvent): { px: number; py: number; w: number; h: number } | null => {
    const b = el.getBoundingClientRect()
    if (b.width <= 0 || b.height <= 0) return null
    return {
      px: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)),
      py: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)),
      w: b.width,
      h: b.height
    }
  }
  const onWheel = (ev: Event): void => {
    const e = ev as WheelEvent
    // Never let Ctrl+wheel zoom the whole window, and keep the wheel from scrolling it.
    e.preventDefault()
    const f = frac(e)
    if (!f) return
    if (e.ctrlKey) {
      pushTarget(zoomAtPoint(base(), wheelZoomFactor(e.deltaY, e.deltaMode, f.h), f.px, f.py))
      return
    }
    if (!isZoomed(base())) return
    wheelPan.dx += e.deltaX / f.w
    wheelPan.dy += e.deltaY / f.h
    if (!panQueued) {
      panQueued = true
      schedule(flushPan)
    }
  }
  let drag: { x: number; y: number; z: Zoom } | null = null
  const onDown = (ev: Event): void => {
    const e = ev as PointerEvent
    if (e.button !== 0) return
    const z = base()
    if (!isZoomed(z)) return
    drag = { x: e.clientX, y: e.clientY, z }
    el.setPointerCapture(e.pointerId)
    el.dataset.panning = 'true'
  }
  const onMove = (ev: Event): void => {
    const e = ev as PointerEvent
    if (!drag) return
    const f = frac(e)
    if (!f) return
    const win = viewRect(drag.z).w
    pushTarget(
      centreOn(
        drag.z,
        drag.z.cx - ((e.clientX - drag.x) / f.w) * win,
        drag.z.cy - ((e.clientY - drag.y) / f.h) * win
      )
    )
  }
  const onUp = (): void => {
    drag = null
    delete el.dataset.panning
    set.flush()
  }
  el.addEventListener('wheel', onWheel, { passive: false })
  el.addEventListener('pointerdown', onDown)
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onUp)
  return {
    sync(zoom) {
      if (sameZoom(zoom, committed)) return
      committed = zoom
      const idx = inFlight.findIndex((z) => sameZoom(z, zoom))
      if (idx >= 0) {
        inFlight.splice(0, idx + 1)
        if (inFlight.length === 0 && !pending) {
          target = zoom
          gestureAt = 0
        }
        return
      }
      // External zoom change (+, -, Reset, pan arrows, wheel pan, new slide, Off air):
      // drop any queued pointer frame and end an active drag so it cannot restore the old zoom.
      drag = null
      delete el.dataset.panning
      pending = null
      inFlight.length = 0
      target = zoom
      gestureAt = 0
    },
    dispose() {
      alive = false
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onUp)
      delete el.dataset.panning
    }
  }
}

/**
 * Pointer zoom and pan on the Program monitor, mapped against the visible picture (the
 * screen box): Ctrl+wheel (and a trackpad pinch) zooms about the pointer, a plain wheel and a
 * drag pan while zoomed. Nothing here resets the zoom: only the reset button, zooming out to 1x,
 * a take or Off air do. One action per animation frame, so a drag never floods IPC. `enabled` is
 * false while zoom does not apply or Interact owns the pointer.
 */
export function useMonitorZoom(
  screen: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  zoom: Zoom,
  onAction: (a: Action) => void
): void {
  const onActionRef = useRef(onAction)
  const zoomRef = useRef(zoom)
  const binding = useRef<MonitorZoomBinding | null>(null)
  useEffect(() => {
    onActionRef.current = onAction
  }, [onAction])
  useEffect(() => {
    zoomRef.current = zoom
    binding.current?.sync(zoom)
  }, [zoom])
  useEffect(() => {
    const el = screen.current
    if (!el || !enabled) return
    const b = attachMonitorZoom(el, zoomRef.current, (a) => onActionRef.current(a))
    binding.current = b
    return () => {
      binding.current = null
      b.dispose()
    }
  }, [screen, enabled])
}
