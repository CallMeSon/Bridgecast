import { useEffect, useId, useRef, useState } from 'react'
import type { DeckEditErrorEvent } from '../../../shared/ipc'
import {
  APPLY_NOW_CONFIRM,
  NATIVE_HELPER_FAILED,
  NATIVE_NOT_READY,
  nativeNotResponding,
  NATIVE_PENDING,
  type NativeNotice
} from '../model'
import { useDismissed } from './useDismissed'
import type { EngineName } from '../../../shared/playback'
import { AlertCircle, AlertTriangle, Clock } from './icons'
import { Button } from './ui-v2/base/buttons/button'
import { ButtonWithTooltip } from './ui-v2/button-with-tooltip'
import { Alert, BANNER_PLACE } from './ui-v2/patterns/alert'

const textFor = (notice: NativeNotice, app: EngineName, helperText: string | null): string =>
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
  app?: EngineName
  /** The helper's own message (LibreOffice could not start, Wayland, ...). */
  helperText?: string | null
}): React.JSX.Element | null {
  const hintId = useId()
  const resumable = notice === 'notResponding'
  const [isDismissed, dismiss] = useDismissed()
  const text = textFor(notice, app, helperText)
  if (isDismissed(text)) return null
  return (
    <Alert
      tone="warning"
      className={BANNER_PLACE}
      data-testid="native-warning"
      icon={AlertTriangle}
      title={text}
      onDismiss={() => dismiss(text)}
      description={
        resumable &&
        !canResume && (
          <span id={hintId}>Resume {app} is available when the slide show is ready.</span>
        )
      }
      actions={
        resumable && (
          <Button
            color="secondary"
            size="sm"
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            aria-disabled={!canResume}
            aria-describedby={canResume ? undefined : hintId}
            data-testid="resume-native"
            onPress={() => {
              if (canResume) onResume()
            }}
          >
            Resume {app}
          </Button>
        )
      }
    />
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
}): React.JSX.Element | null {
  const [asking, setAsking] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  const open = useRef<HTMLButtonElement>(null)
  const wasAsking = useRef(false)
  useEffect(() => {
    if (asking) cancel.current?.focus()
    else if (wasAsking.current) open.current?.focus()
    wasAsking.current = asking
  }, [asking])
  const [isDismissed, dismiss] = useDismissed()
  const key = `pending:${deckName}`
  if (isDismissed(key)) return null
  return (
    <Alert
      className={BANNER_PLACE}
      role="group"
      aria-label={`Changes to ${deckName} are waiting`}
      data-no-shortcuts
      data-testid="native-pending"
      icon={Clock}
      onDismiss={() => dismiss(key)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !asking) return
        e.stopPropagation()
        setAsking(false)
      }}
      title={<div role="status">{NATIVE_PENDING}</div>}
      description={asking ? APPLY_NOW_CONFIRM : deckName}
      actions={
        asking ? (
          <>
            <Button
              key="yes"
              color="primary-destructive"
              size="sm"
              data-testid="apply-now-yes"
              onPress={() => {
                setAsking(false)
                onApplyNow()
              }}
            >
              Apply now
            </Button>
            <ButtonWithTooltip
              ref={cancel}
              color="secondary"
              size="sm"
              onPress={() => setAsking(false)}
            >
              Cancel
            </ButtonWithTooltip>
          </>
        ) : (
          <ButtonWithTooltip
            key="ask"
            ref={open}
            color="secondary"
            size="sm"
            data-testid="apply-now"
            onPress={() => setAsking(true)}
          >
            Apply now
          </ButtonWithTooltip>
        )
      }
    />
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
    <Alert
      className={BANNER_PLACE}
      data-testid="edit-error"
      icon={AlertCircle}
      title={error.message}
      onDismiss={onDismiss}
    />
  )
}
