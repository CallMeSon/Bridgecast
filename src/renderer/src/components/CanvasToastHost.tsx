import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { hideCanvasToast, useCanvasToast } from '../canvas-toast'
import { AnimatePresence, MotionNotification } from './ui/motion'
import { TOAST } from './ui/motion-look'

/** How long the canvas toast stays up. */
const TOAST_MS = 4000

/**
 * "Canvas changed to W×H" after a saved canvas change. Mounted once; it sits in the body so it
 * stays above the event canvas dialog (z 200) and survives the output popover closing.
 */
export function CanvasToastHost(): React.JSX.Element {
  const toast = useCanvasToast()

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(hideCanvasToast, TOAST_MS)
    return () => window.clearTimeout(t)
  }, [toast])

  return createPortal(
    <AnimatePresence>
      {toast && (
        <MotionNotification
          key={toast.id}
          {...TOAST}
          tone="success"
          title={toast.text}
          data-testid="canvas-toast"
          className="fixed top-16 left-1/2 w-auto"
          style={{ x: '-50%', zIndex: 300 }}
        />
      )}
    </AnimatePresence>,
    document.body
  )
}
