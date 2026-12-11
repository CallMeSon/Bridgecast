import { useEffect, useState } from 'react'
import { chipView } from './clicker-view'
import { useClickerStatus } from './useClickerStatus'
import { AnimatePresence, MotionNotification } from './ui/motion'
import { TOAST } from './ui/motion-look'
import { Button } from './ui-v2/base/buttons/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui-v2/bridgecast/dialog'
import { HeaderStatusChip } from './ui-v2/bridgecast/header-status-chips'
import { RemoteControl } from './icons/custom'

/** How long the "Clicker is on" toast stays up. */
const TOAST_MS = 4000

/**
 * Header chip: says when the clicker keys are taken from other apps, and turns the clicker off
 * or on. Turning it on asks first (it takes keys from every app); off is one click.
 * Icon-only in every density (DESIGN.md); the tooltip carries the state.
 */
export function ClickerChip(): React.JSX.Element | null {
  const { status, error, setOn } = useClickerStatus()
  const [asking, setAsking] = useState(false)
  // A mouse click leaves no focus behind; a keyboard press gets it back after the dialog.
  const [byMouse, setByMouse] = useState(false)
  const [toast, setToast] = useState(false)

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(false), TOAST_MS)
    return () => window.clearTimeout(t)
  }, [toast])

  if (!status) return null
  const view = chipView(status)

  const turnOn = (): void => {
    setAsking(false)
    void setOn(true).then((ok) => ok && setToast(true))
  }

  return (
    <>
      <HeaderStatusChip
        icon={RemoteControl}
        label={view.label}
        iconOnly
        status={view.state === 'off' ? 'off' : 'on'}
        testId="clicker-chip"
        dataState={view.state}
        pressed={status.enabled}
        ariaLabel={error ? `${view.label}: ${error}` : view.label}
        tooltipDescription={error ? `${view.label}: ${error}` : `${view.label} — ${view.title}`}
        // A mouse click leaves no focus behind: the next Space is still Next.
        onMouseDown={(e) => e.preventDefault()}
        onPress={(e) => {
          if (status.enabled) {
            void setOn(false)
            return
          }
          setByMouse(e.pointerType === 'mouse')
          setAsking(true)
        }}
      />
      <Dialog alert open={asking} onOpenChange={(open) => !open && setAsking(false)}>
        <DialogContent data-testid="clicker-confirm" finalFocus={byMouse ? false : undefined}>
          <div className="flex flex-col gap-4 p-6">
            <div className="flex flex-col gap-1">
              <DialogTitle>Turn on the clicker?</DialogTitle>
              <DialogDescription>
                While something is on air, Bridgecast takes the presenter remote keys from every
                other app, even when Bridgecast is in the background.
              </DialogDescription>
            </div>
            <div className="flex justify-end gap-3">
              <Button size="md" color="secondary" onPress={() => setAsking(false)}>
                Cancel
              </Button>
              <Button size="md" color="primary" data-testid="clicker-confirm-yes" onPress={turnOn}>
                Turn on
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <AnimatePresence>
        {toast && (
          <MotionNotification
            key="clicker-toast"
            {...TOAST}
            tone="success"
            title="Clicker is on"
            data-testid="clicker-toast"
            className="fixed top-16 left-1/2 z-40 w-auto"
            style={{ x: '-50%' }}
          />
        )}
      </AnimatePresence>
    </>
  )
}
