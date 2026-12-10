import { useId } from 'react'
import { WEB_HOLD_NAVIGATING_TEXT, WEB_HOLD_TEXT } from '../model'
import { AlertTriangle } from './icons'
import { Button } from './ui-v2/base/buttons/button'
import { Alert, BANNER_PLACE } from './ui-v2/patterns/alert'

/**
 * The live web page lost its connection and the output holds its last good frame
 * (HOLD). Persistent until the operator acts. Resume web works only once the page
 * is ready again; until then the button stays focusable (aria-disabled) and says why.
 */
export function HoldWarning({
  lost,
  canResume,
  onResume
}: {
  /** The page is in error: the connection really dropped. Else the operator navigated. */
  lost: boolean
  canResume: boolean
  onResume(): void
}): React.JSX.Element {
  const hintId = useId()
  return (
    <Alert
      tone="warning"
      className={BANNER_PLACE}
      data-testid="hold-warning"
      icon={AlertTriangle}
      title={lost ? WEB_HOLD_TEXT : WEB_HOLD_NAVIGATING_TEXT}
      description={
        !canResume && <span id={hintId}>Resume web is available when the page is ready.</span>
      }
      actions={
        <Button
          color="secondary"
          size="sm"
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          aria-disabled={!canResume}
          aria-describedby={canResume ? undefined : hintId}
          data-testid="resume-web"
          onPress={() => {
            if (canResume) onResume()
          }}
        >
          Resume web
        </Button>
      }
    />
  )
}
