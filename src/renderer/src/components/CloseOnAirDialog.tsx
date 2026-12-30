import { useEffect, useState } from 'react'
import { AskDialog } from './AskDialog'

/**
 * The question main asks for when the console window is closed on air. The output is not touched
 * while it is open.
 */
export function CloseOnAirDialog({ eventName }: { eventName: string }): React.JSX.Element {
  // Counts the closes that asked; 0 while there is no question.
  const [asked, setAsked] = useState(0)
  useEffect(() => window.api.onCloseRequested(() => setAsked((n) => n + 1)), [])
  // After the question is rendered: main lets the next close through when this never comes.
  useEffect(() => {
    if (asked) void window.api.answerClose('shown')
  }, [asked])
  return (
    <AskDialog
      open={asked > 0}
      title="Close Bridgecast while on air?"
      text={`${eventName || 'This event'} is still on air. Closing stops the output.`}
      confirm="Close Bridgecast"
      testId="close-on-air"
      onCancel={() => setAsked(0)}
      onConfirm={() => void window.api.answerClose('close')}
    />
  )
}
