import type { ReactElement, ReactNode } from 'react'
import { Check, Loading02 } from '../../icons'
import { Button } from '../base/buttons/button'
import { cx } from '../cx'

/** Autosave states shown by `AutosaveStatus`. */
export type AutosaveState = 'saving' | 'saved'

export interface AutosaveStatusProps {
  /** `saving` shows a spinner and "Saving…", `saved` shows a check and "Saved". */
  state: AutosaveState
  /** Optional label override (defaults to "Saving…" / "Saved"). */
  label?: string
  /** Additional classes on the status text. */
  className?: string
}

/**
 * Visible autosave feedback for forms that save as you type: the owner save
 * rule allows autosave only when a "Saved" state is visible.
 */
export function AutosaveStatus({ state, label, className }: AutosaveStatusProps): ReactElement {
  const saving = state === 'saving'
  const text = label ?? (saving ? 'Saving…' : 'Saved')

  return (
    <span
      role="status"
      aria-live="polite"
      className={cx(
        'inline-flex items-center gap-1.5 text-xs font-medium',
        saving ? 'text-tertiary' : 'text-success-primary',
        className
      )}
    >
      {saving ? (
        <Loading02 className="size-4 animate-spin" aria-hidden="true" />
      ) : (
        <Check className="size-4" aria-hidden="true" />
      )}
      {text}
    </span>
  )
}

export interface DialogFooterProps {
  /** Cancel handler (secondary button). */
  onCancel?: () => void
  /** Save handler (primary button). */
  onSave?: () => void
  /** Cancel button label. */
  cancelLabel?: string
  /** Save button label. */
  saveLabel?: string
  /** Save is in flight: both buttons disabled, Save shows its loading spinner. */
  isSaving?: boolean
  /** Just saved: shows the "Saved" status and disables Save until the form changes again. */
  isSaved?: boolean
  /** Extra disabled state for Save. */
  isSaveDisabled?: boolean
  /** Extra disabled state for Cancel. */
  isCancelDisabled?: boolean
  /** Optional destructive action on the left (e.g. Reset to defaults, Delete event). */
  destructiveAction?: ReactNode
  /** Additional classes on the footer. */
  className?: string
}

/**
 * Dialog or settings footer with Cancel (secondary) and Save (primary) on the
 * right and an optional destructive action on the left. Implements the owner
 * save rule: every dialog has Save + Cancel, or autosaves with a visible
 * `AutosaveStatus`.
 */
export function DialogFooter({
  onCancel,
  onSave,
  cancelLabel = 'Cancel',
  saveLabel = 'Save',
  isSaving = false,
  isSaved = false,
  isSaveDisabled = false,
  isCancelDisabled = false,
  destructiveAction,
  className
}: DialogFooterProps): ReactElement {
  return (
    <div
      className={cx(
        'flex flex-wrap items-center justify-between gap-3 border-t border-secondary px-6 py-4',
        className
      )}
    >
      <div className="flex min-w-0 items-center gap-2">{destructiveAction}</div>
      <div className="flex items-center gap-3">
        {isSaved && !isSaving && <AutosaveStatus state="saved" />}
        <Button
          size="md"
          color="secondary"
          onPress={onCancel}
          isDisabled={isSaving || isCancelDisabled}
        >
          {cancelLabel}
        </Button>
        <Button
          size="md"
          color="primary"
          onPress={onSave}
          isLoading={isSaving}
          showTextWhileLoading
          isDisabled={isSaving || isSaved || isSaveDisabled}
        >
          {saveLabel}
        </Button>
      </div>
    </div>
  )
}
