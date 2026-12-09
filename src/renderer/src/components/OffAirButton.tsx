import { useRef, useState } from 'react'
import { Button } from './ui-v2/base/buttons/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui-v2/bridgecast/dialog'
import { OffAirButton as OffAirChip } from './ui-v2/bridgecast/header-status-chips'

interface Props {
  /** The event on air; named in the question so the operator knows which show ends. */
  eventName: string
  /** Takes the show off air (the reducer's offAir action). */
  onConfirm(): void
  testId: string
  /** Header: the button gets a margin on its left, apart from the output chips. */
  popover?: boolean
}

/**
 * Off air: a button that asks before it ends the show. The question is a centred modal alert
 * (Base UI AlertDialog, the look of every dialog). While it is open the console and Home
 * shortcuts stand aside (`MODAL` in App.tsx, Home's own guard); Esc and Cancel close it, a click
 * outside does nothing, and focus goes back to the button.
 */
export function OffAirButton({ eventName, onConfirm, testId, popover }: Props): React.JSX.Element {
  const [asking, setAsking] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const cancel = useRef<HTMLSpanElement>(null)
  // Focus goes back to the button only when the question is dismissed, not when it is confirmed
  // (the button leaves with the show).
  const restore = useRef(false)

  const open = (): void => {
    restore.current = false
    setAsking(true)
  }
  // The header wears the UI v2 destructive chip; Home wears the large destructive Untitled button.
  const trigger = popover ? (
    <span ref={root} className="offair-pop flex">
      <OffAirChip isOnAir testId={testId} onPress={open} />
    </span>
  ) : (
    <span ref={root} className="flex">
      <Button size="lg" color="primary-destructive" data-testid={testId} onPress={open}>
        Off air
      </Button>
    </span>
  )
  const triggerElement = (): HTMLElement | null => root.current?.querySelector('button') ?? null
  return (
    <>
      {trigger}
      <Dialog
        alert
        open={asking}
        onOpenChange={(open) => {
          if (open) return
          restore.current = true
          setAsking(false)
        }}
      >
        <DialogContent
          initialFocus={() => cancel.current?.querySelector('button')}
          finalFocus={() => (restore.current ? (triggerElement() ?? false) : false)}
          data-testid={`${testId}-confirm`}
        >
          <div className="flex flex-col gap-4 p-6">
            <div className="flex flex-col gap-1">
              <DialogTitle>{`Take ${eventName || 'this event'} off air?`}</DialogTitle>
              <DialogDescription>The output goes to STANDBY.</DialogDescription>
            </div>
            <div className="flex justify-end gap-3">
              <span ref={cancel}>
                <Button
                  size="md"
                  color="secondary"
                  onPress={() => {
                    restore.current = true
                    setAsking(false)
                  }}
                >
                  Cancel
                </Button>
              </span>
              <Button
                size="md"
                color="primary-destructive"
                onPress={() => {
                  restore.current = false
                  setAsking(false)
                  onConfirm()
                }}
                data-testid={`${testId}-yes`}
              >
                Take off air
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
