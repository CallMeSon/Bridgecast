import { useEffect, useId, useRef, useState } from 'react'
import { listenOperatorWindows } from '../operator-windows'
import { Button } from './ui/button'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'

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
 * Off air: a button that asks before it ends the show. The question is a popover under the
 * button (not modal). While it is open it owns the keyboard: Esc cancels it, and no other key
 * reaches Home or the console shortcuts.
 */
export function OffAirButton({ eventName, onConfirm, testId, popover }: Props): React.JSX.Element {
  const [asking, setAsking] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  // Focus goes back to the button only when the question is dismissed, not when it is confirmed.
  const restore = useRef(false)
  const questionId = useId()

  useEffect(() => {
    if (asking || !restore.current) return
    restore.current = false
    button.current?.focus()
  }, [asking])

  useEffect(() => {
    if (!asking) return
    // Capture on window: this runs before Home's and the console's bubbling key listeners.
    const owns = (e: KeyboardEvent): void => {
      e.stopPropagation()
      if (e.key !== 'Escape') return
      e.preventDefault()
      restore.current = true
      setAsking(false)
    }
    return listenOperatorWindows('keydown', owns, true)
  }, [asking])

  const trigger = (
    <PopoverTrigger
      ref={button}
      render={<Button variant="destructive" size={popover ? 'sm' : 'default'} />}
      data-testid={testId}
    >
      Off air
    </PopoverTrigger>
  )
  return (
    // Outside press and focus leaving the question close it without dispatching; focus stays
    // where the operator put it.
    <Popover open={asking} onOpenChange={setAsking}>
      {popover ? <span className="offair-pop">{trigger}</span> : trigger}
      <PopoverContent
        size="confirm"
        role="alertdialog"
        aria-labelledby={questionId}
        initialFocus={cancel}
        data-testid={`${testId}-confirm`}
      >
        <p id={questionId}>
          {`Take ${eventName || 'this event'} off air? The output goes to STANDBY.`}
        </p>
        <span className="actions">
          <Button
            variant="destructive"
            onClick={() => {
              setAsking(false)
              onConfirm()
            }}
            data-testid={`${testId}-yes`}
          >
            Take off air
          </Button>
          <Button
            ref={cancel}
            variant="outline"
            onClick={() => {
              restore.current = true
              setAsking(false)
            }}
          >
            Cancel
          </Button>
        </span>
      </PopoverContent>
    </Popover>
  )
}
