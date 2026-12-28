import { useRef } from 'react'
import { Button } from './ui-v2/base/buttons/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui-v2/bridgecast/dialog'

interface Props {
  open: boolean
  title: string
  text: string
  /** The words on the destructive button. */
  confirm: string
  /** Cancel or Escape. */
  onCancel(): void
  onConfirm(): void
  /** Focus target after close; omitted, the opener gets it back. */
  finalFocus?: () => HTMLElement | false
  /** `<testId>-confirm` is the dialog, `<testId>-yes` its destructive button. */
  testId: string
}

/**
 * The question before something ends the show: a centred modal alert. While it is open the console
 * and Home shortcuts stand aside (`MODAL` in App.tsx, Home's own guard); Escape and Cancel close
 * it, a click outside does nothing, and Cancel has the focus.
 */
export function AskDialog({
  open,
  title,
  text,
  confirm,
  onCancel,
  onConfirm,
  finalFocus,
  testId
}: Props): React.JSX.Element {
  const cancel = useRef<HTMLSpanElement>(null)
  return (
    <Dialog alert open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent
        initialFocus={() => cancel.current?.querySelector('button')}
        finalFocus={finalFocus}
        data-testid={`${testId}-confirm`}
      >
        <div className="flex flex-col gap-4 p-6">
          <div className="flex flex-col gap-1">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{text}</DialogDescription>
          </div>
          <div className="flex justify-end gap-3">
            <span ref={cancel}>
              <Button size="md" color="secondary" onPress={onCancel}>
                Cancel
              </Button>
            </span>
            <Button
              size="md"
              color="primary-destructive"
              onPress={onConfirm}
              data-testid={`${testId}-yes`}
            >
              {confirm}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
