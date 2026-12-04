import { WarningCircleIcon, XIcon } from '@phosphor-icons/react'
import { Alert, AlertAction, AlertDescription, AlertTitle } from './ui/alert'
import { Button } from './ui/button'

/**
 * A failed Program action (Next, Freeze, ...) next to the tally. Persistent until
 * dismissed or the next action succeeds. Shown by text and icon, never by red:
 * red is reserved for on-air tallies.
 */
export function ActionError({
  message,
  onDismiss
}: {
  message: string | null
  onDismiss(): void
}): React.JSX.Element | null {
  if (message === null) return null
  return (
    <Alert variant="banner" className="action-error" role="alert" data-testid="action-error">
      <WarningCircleIcon className="ph" size={20} />
      <div className="txt">
        <AlertTitle>Action failed. Program did not change.</AlertTitle>
        <AlertDescription>{message}</AlertDescription>
      </div>
      <AlertAction>
        <Button variant="outline" size="sm" aria-label="Dismiss error" onClick={onDismiss}>
          <XIcon size={14} />
          Dismiss
        </Button>
      </AlertAction>
    </Alert>
  )
}

/** Short, non-blocking confirmation ("KV saved"); the region exists before its text changes. */
export function SaveNote({ text }: { text: string }): React.JSX.Element {
  return (
    <div className="save-note" role="status" aria-live="polite" data-testid="save-note">
      {text}
    </div>
  )
}
