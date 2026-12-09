import { useCallback, useEffect, useRef } from 'react'
import type { Action } from '../../../shared/program'
import { panPress, type PanDir } from '../../../shared/pan-hold'
import { ZOOM_MAX, isZoomed, panDisabled, viewRect, type Zoom } from '../../../shared/zoom'
import { ProgramZoomToolbar } from './ui-v2/bridgecast/program-zoom-toolbar'

const nowMs = (): number => performance.now()

/**
 * Zoom overlay toolbar and top-left mini-map for the Program monitor.
 * Pointer zoom and pan happen on the monitor itself (`use-monitor-zoom.ts`).
 * Everything dispatches reducer actions; the reducer clamps.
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
  const edge = panDisabled(zoom)
  const live = useRef(onAction)
  useEffect(() => {
    live.current = onAction
  })
  const active = useRef<{ dir: PanDir; press: ReturnType<typeof panPress>; raf: number } | null>(
    null
  )

  const stop = useCallback((tap: boolean): void => {
    const a = active.current
    if (!a) return
    active.current = null
    cancelAnimationFrame(a.raf) // main-window-only: the zoom pad is part of Program, which cannot be popped out
    const d = tap ? a.press.release(nowMs()) : null
    if (d) live.current({ type: 'zoomPan', ...d })
  }, [])

  const start = useCallback((dir: PanDir): void => {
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
  }, [])

  // A held arrow stops at its edge (the button turns disabled), and on unmount.
  useEffect(() => {
    if (active.current && (disabled || edge[active.current.dir])) stop(false)
  })
  useEffect(() => () => stop(false), [stop])

  const r = viewRect(zoom)

  return (
    <ProgramZoomToolbar
      level={zoom.scale}
      zoomed={isZoomed(zoom)}
      disabled={disabled}
      panDisabled={edge}
      viewportRect={{ x: r.x, y: r.y, width: r.w, height: r.h }}
      maxLevel={ZOOM_MAX}
      showMinimap
      hoverGroup
      testId="zoom-controls"
      scaleTestId="zoom-scale"
      resetAriaLabel="Reset zoom"
      className="pgm-zoom"
      onZoomOut={() => onAction({ type: 'zoomOut' })}
      onZoomIn={() => onAction({ type: 'zoomIn' })}
      onFit={() => onAction({ type: 'zoomReset' })}
      onPanStart={start}
      onPanEnd={(_dir, tap) => stop(tap)}
    />
  )
}
