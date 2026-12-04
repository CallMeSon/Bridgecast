import { useEffect, useId, useRef, useState } from 'react'
import { ClockCountdownIcon, PauseCircleIcon, WarningCircleIcon } from '@phosphor-icons/react'
import type { DeckEditErrorEvent } from '../../../shared/ipc'
import {
  APPLY_NOW_CONFIRM,
  NATIVE_HELPER_FAILED,
  NATIVE_NOT_READY,
  nativeNotResponding,
  NATIVE_PENDING,
  type NativeNotice
} from '../model'
import { Alert, AlertAction, AlertDescription, AlertTitle } from './ui/alert'
import { Button } from './ui/button'

type AppName = 'PowerPoint' | 'LibreOffice'

const textFor = (notice: NativeNotice, app: AppName, helperText: string | null): string =>
  notice === 'notReady'
    ? NATIVE_NOT_READY
    : notice === 'notResponding'
      ? nativeNotResponding(app)
      : (helperText ?? NATIVE_HELPER_FAILED)

/**
 * The live native deck shows still slides. Persistent until the operator acts or the slide show
 * returns. Resume PowerPoint works only once the deck's slide show is open again; until then
 * the button stays focusable (aria-disabled) and says why, like Resume web.
 */
export function NativeFallbackWarning({
  notice,
  canResume,
  onResume,
  app = 'PowerPoint',
  helperText = null
}: {
  notice: NativeNotice
  canResume: boolean
  onResume(): void
  /** The program that plays the slide show on this computer. */
  app?: AppName
  /** The helper's own message (LibreOffice could not start, Wayland, ...). */
  helperText?: string | null
}): React.JSX.Element {
  const hintId = useId()
  const resumable = notice === 'notResponding'
  return (
    <Alert
      variant="banner"
      className="action-error hold-warning"
      role="alert"
      data-testid="native-warning"
    >
      <PauseCircleIcon className="ph" size={20} />
      <div className="txt">
        <AlertTitle>{textFor(notice, app, helperText)}</AlertTitle>
        {resumable && !canResume && (
          <AlertDescription id={hintId}>
            Resume {app} is available when the slide show is ready.
          </AlertDescription>
        )}
      </div>
      {resumable && (
        <AlertAction>
          <Button
            variant="outline"
            size="sm"
            aria-disabled={!canResume}
            aria-describedby={canResume ? undefined : hintId}
            data-testid="resume-native"
            onClick={() => {
              if (canResume) onResume()
            }}
          >
            Resume {app}
          </Button>
        </AlertAction>
      )}
    </Alert>
  )
}

/**
 * A saved edit of the deck on air waits for it to leave air. Apply now asks first (inline,
 * no modal); Escape or Cancel keeps waiting.
 */
export function PendingBanner({
  deckName,
  onApplyNow
}: {
  deckName: string
  onApplyNow(): void
}): React.JSX.Element {
  const [asking, setAsking] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  const open = useRef<HTMLButtonElement>(null)
  const wasAsking = useRef(false)
  useEffect(() => {
    if (asking) cancel.current?.focus()
    else if (wasAsking.current) open.current?.focus()
    wasAsking.current = asking
  }, [asking])
  return (
    <Alert
      variant="banner"
      className="action-error"
      role="group"
      aria-label={`Changes to ${deckName} are waiting`}
      data-no-shortcuts
      data-testid="native-pending"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !asking) return
        e.stopPropagation()
        setAsking(false)
      }}
    >
      <ClockCountdownIcon className="ph" size={20} />
      <div className="txt">
        <AlertTitle role="status">{NATIVE_PENDING}</AlertTitle>
        <AlertDescription>{asking ? APPLY_NOW_CONFIRM : deckName}</AlertDescription>
      </div>
      {asking ? (
        <AlertAction className="actions">
          <Button
            variant="destructive"
            size="sm"
            data-testid="apply-now-yes"
            onClick={() => {
              setAsking(false)
              onApplyNow()
            }}
          >
            Apply now
          </Button>
          <Button ref={cancel} variant="outline" size="sm" onClick={() => setAsking(false)}>
            Cancel
          </Button>
        </AlertAction>
      ) : (
        <AlertAction>
          <Button
            ref={open}
            variant="outline"
            size="sm"
            data-testid="apply-now"
            onClick={() => setAsking(true)}
          >
            Apply now
          </Button>
        </AlertAction>
      )}
    </Alert>
  )
}

/** A background re-export failed; the previous version is still used. */
export function EditErrorBanner({
  error,
  onDismiss
}: {
  error: DeckEditErrorEvent
  onDismiss(): void
}): React.JSX.Element {
  return (
    <Alert variant="banner" className="action-error" role="alert" data-testid="edit-error">
      <WarningCircleIcon className="ph" size={20} />
      <div className="txt">
        <AlertTitle>{error.message}</AlertTitle>
      </div>
      <AlertAction>
        <Button variant="outline" size="sm" onClick={onDismiss}>
          Dismiss
        </Button>
      </AlertAction>
    </Alert>
  )
}
