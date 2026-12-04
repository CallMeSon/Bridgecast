import { useId } from 'react'
import { PauseCircleIcon } from '@phosphor-icons/react'
import { WEB_HOLD_NAVIGATING_TEXT, WEB_HOLD_TEXT } from '../model'
import { Alert, AlertAction, AlertDescription, AlertTitle } from './ui/alert'
import { Button } from './ui/button'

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
      variant="banner"
      className="action-error hold-warning"
      role="alert"
      data-testid="hold-warning"
    >
      <PauseCircleIcon className="ph" size={20} />
      <div className="txt">
        <AlertTitle>{lost ? WEB_HOLD_TEXT : WEB_HOLD_NAVIGATING_TEXT}</AlertTitle>
        {!canResume && (
          <AlertDescription id={hintId}>
            Resume web is available when the page is ready.
          </AlertDescription>
        )}
      </div>
      <AlertAction>
        <Button
          variant="outline"
          size="sm"
          aria-disabled={!canResume}
          aria-describedby={canResume ? undefined : hintId}
          data-testid="resume-web"
          onClick={() => {
            if (canResume) onResume()
          }}
        >
          Resume web
        </Button>
      </AlertAction>
    </Alert>
  )
}
