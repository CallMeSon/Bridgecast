import { AnimatePresence } from 'motion/react'
import { AlertCircle } from './icons'
import { BANNER_PLACE } from './ui-v2/patterns/alert'
import { MotionAlert } from './ui/motion'
import { BANNER } from './ui/motion-look'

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
  return (
    <AnimatePresence initial={false}>
      {message !== null && (
        <MotionAlert
          key="action-error"
          {...BANNER}
          className={BANNER_PLACE}
          data-testid="action-error"
          icon={AlertCircle}
          title="Action failed. Program did not change."
          description={message}
          onDismiss={onDismiss}
          dismissLabel="Dismiss error"
        />
      )}
    </AnimatePresence>
  )
}

/** Short, non-blocking confirmation ("KV saved"); the region exists before its text changes. */
export function SaveNote({ text }: { text: string }): React.JSX.Element {
  return (
    <div
      className="pointer-events-none fixed right-4 bottom-4 z-30 rounded-xl bg-primary_alt px-4 py-3 text-sm font-semibold text-primary shadow-lg ring-1 ring-secondary_alt ring-inset empty:hidden"
      role="status"
      aria-live="polite"
      data-testid="save-note"
    >
      {text}
    </div>
  )
}
