import { useEffect, useRef } from 'react'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  RotateCcw,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import type { Action } from '../../../shared/program'
import { panPress, type PanDir } from '../../../shared/pan-hold'
import { ZOOM_MAX, isZoomed, panDisabled, type Zoom } from '../../../shared/zoom'
import { Tip } from './ui/tooltip'

const nowMs = (): number => performance.now()

const ARROWS: { dir: PanDir; label: string; icon: React.ReactNode }[] = [
  { dir: 'left', label: 'Pan left', icon: <ChevronLeft size={16} strokeWidth={2.25} /> },
  { dir: 'up', label: 'Pan up', icon: <ChevronUp size={16} strokeWidth={2.25} /> },
  { dir: 'down', label: 'Pan down', icon: <ChevronDown size={16} strokeWidth={2.25} /> },
  { dir: 'right', label: 'Pan right', icon: <ChevronRight size={16} strokeWidth={2.25} /> }
]

/**
 * Pan arrows: a click is one big step, holding pans smoothly (pan-hold.ts). The hold sends one
 * zoomPan per animation frame, so it never floods IPC. Enter/Space work like a press.
 */
function PanPad({
  zoom,
  disabled,
  onAction
}: {
  zoom: Zoom
  disabled: boolean
  onAction(a: Action): void
}): React.JSX.Element {
  const edge = panDisabled(zoom)
  const live = useRef(onAction)
  useEffect(() => {
    live.current = onAction
  })
  const active = useRef<{ dir: PanDir; press: ReturnType<typeof panPress>; raf: number } | null>(
    null
  )
  const stop = (tap: boolean): void => {
    const a = active.current
    if (!a) return
    active.current = null
    cancelAnimationFrame(a.raf) // main-window-only: the zoom pad is part of Program, which cannot be popped out
    const d = tap ? a.press.release(nowMs()) : null
    if (d) live.current({ type: 'zoomPan', ...d })
  }
  const start = (dir: PanDir): void => {
    if (active.current) return
    const press = panPress(dir, nowMs())
    const a = { dir, press, raf: 0 }
    const loop = (now: number): void => {
      const d = press.tick(now)
      if (d) live.current({ type: 'zoomPan', ...d })
      a.raf = requestAnimationFrame(loop) // main-window-only: the zoom pad is part of Program, which cannot be popped out
    }
    a.raf = requestAnimationFrame(loop) // main-window-only: the zoom pad is part of Program, which cannot be popped out
    active.current = a
  }
  // A held arrow stops at its edge (the button turns disabled), and on unmount.
  useEffect(() => {
    if (active.current && (disabled || edge[active.current.dir])) stop(false)
  })
  useEffect(() => () => stop(false), [])
  return (
    <div className="pgm-zoom-pad" role="group" aria-label="Pan">
      {ARROWS.map(({ dir, label, icon }) => (
        <Tip key={dir} content={`${label} (hold to keep moving)`}>
          <button
            type="button"
            className="pgm-zoom-btn"
            aria-label={label}
            disabled={disabled || edge[dir]}
            onPointerDown={(e) => {
              if (e.button !== 0) return
              e.currentTarget.setPointerCapture(e.pointerId)
              start(dir)
            }}
            onPointerUp={() => stop(true)}
            onPointerCancel={() => stop(false)}
            onLostPointerCapture={() => stop(false)}
            onBlur={() => stop(false)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return
              e.preventDefault()
              if (!e.repeat) start(dir)
            }}
            onKeyUp={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return
              e.preventDefault()
              stop(true)
            }}
          >
            {icon}
          </button>
        </Tip>
      ))}
    </div>
  )
}

/**
 * Zoom buttons of the Program output. Pointer zoom and pan happen on the monitor itself
 * (use-monitor-zoom.ts). Everything dispatches reducer actions; the reducer clamps.
 */
export function ZoomControls({
  zoom,
  disabled,
  onAction
}: {
  zoom: Zoom
  disabled: boolean
  onAction(a: Action): void
}): React.JSX.Element {
  const zoomed = isZoomed(zoom)
  return (
    <div className="pgm-zoom" data-testid="zoom-controls" role="group" aria-label="Zoom">
      <div className="pgm-zoom-row">
        <Tip content="Zoom out">
          <button
            type="button"
            className="pgm-zoom-btn"
            aria-label="Zoom out"
            disabled={disabled || !zoomed}
            onClick={() => onAction({ type: 'zoomOut' })}
          >
            <ZoomOut size={18} strokeWidth={2.5} aria-hidden="true" />
          </button>
        </Tip>
        <span className="pgm-zoom-scale mono" aria-live="polite" data-testid="zoom-scale">
          {Number(zoom.scale.toFixed(2))}x
        </span>
        <Tip content="Zoom in">
          <button
            type="button"
            className="pgm-zoom-btn"
            aria-label="Zoom in"
            disabled={disabled || zoom.scale >= ZOOM_MAX}
            onClick={() => onAction({ type: 'zoomIn' })}
          >
            <ZoomIn size={18} strokeWidth={2.5} aria-hidden="true" />
          </button>
        </Tip>
        <Tip content="Reset zoom">
          <button
            type="button"
            className="pgm-zoom-btn"
            aria-label="Reset zoom"
            disabled={disabled || !zoomed}
            onClick={() => onAction({ type: 'zoomReset' })}
          >
            <RotateCcw size={18} strokeWidth={2.5} aria-hidden="true" />
          </button>
        </Tip>
      </div>
      <PanPad zoom={zoom} disabled={disabled} onAction={onAction} />
      <span className="pgm-zoom-hint" aria-hidden="true">
        Ctrl+scroll to zoom, drag to move
      </span>
    </div>
  )
}
