import { useRef, useState } from 'react'
import { AskDialog } from './AskDialog'
import { Button } from './ui-v2/base/buttons/button'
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

/** Off air: a button that asks before it ends the show (`AskDialog`). */
export function OffAirButton({ eventName, onConfirm, testId, popover }: Props): React.JSX.Element {
  const [asking, setAsking] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  // Focus goes back to the button only when the question is dismissed, not when it is confirmed
  // (the button leaves with the show).
  const restore = useRef(false)

  const open = (): void => {
    restore.current = false
    setAsking(true)
  }
  // The header wears the UI v2 destructive chip; Home wears the destructive Untitled button.
  const trigger = popover ? (
    <span ref={root} className="offair-pop flex">
      <OffAirChip isOnAir testId={testId} onPress={open} />
    </span>
  ) : (
    <span ref={root} className="flex">
      <Button size="md" color="primary-destructive" data-testid={testId} onPress={open}>
        Off air
      </Button>
    </span>
  )
  const triggerElement = (): HTMLElement | null => root.current?.querySelector('button') ?? null
  return (
    <>
      {trigger}
      <AskDialog
        open={asking}
        title={`Take ${eventName || 'this event'} off air?`}
        text="The output goes to STANDBY."
        confirm="Take off air"
        testId={testId}
        finalFocus={() => (restore.current ? (triggerElement() ?? false) : false)}
        onCancel={() => {
          restore.current = true
          setAsking(false)
        }}
        onConfirm={() => {
          restore.current = false
          setAsking(false)
          onConfirm()
        }}
      />
    </>
  )
}
