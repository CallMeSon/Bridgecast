import { useState } from 'react'
import { Circle, CircleCheck } from 'lucide-react'
import { currentStep, type GuideMode, type TutorialStep } from '../tutorial'
import { Button } from './ui-v2/base/buttons/button'

/**
 * Getting started on Home. Steps are ticked from the app's own state; only the first step that is
 * not done shows its hint. Done is an icon and a hidden word, never colour alone. `full` is the
 * whole checklist (no events yet); `compact` is one row that can expand for this view only.
 */
export function GettingStarted({
  steps,
  mode,
  onHide
}: {
  steps: TutorialStep[]
  mode: Exclude<GuideMode, 'off'>
  onHide: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const next = currentStep(steps)
  const done = steps.filter((s) => s.done).length
  const compact = mode === 'compact'

  return (
    <section
      className={compact ? 'guide compact' : 'guide'}
      aria-labelledby="guide-title"
      data-testid="guide"
    >
      <div className="guide-head">
        <h2 id="guide-title">Getting started</h2>
        <span className="guide-count">
          {done} of {steps.length} done
        </span>
        {compact && next && <span className="guide-next">Next: {next.title}</span>}
        {compact && (
          <>
            <Button
              color="secondary"
              size="sm"
              aria-expanded={open}
              onPress={() => setOpen((o) => !o)}
              data-testid="guide-steps-toggle"
            >
              {open ? 'Hide steps' : 'Show steps'}
            </Button>
            <Button color="secondary" size="sm" onPress={onHide} data-testid="guide-hide">
              Hide
            </Button>
          </>
        )}
      </div>
      {(!compact || open) && (
        <ol className="guide-steps">
          {steps.map((s) => (
            <li key={s.id} className="guide-step" data-done={s.done} data-testid="guide-step">
              <span className="guide-icon" aria-hidden="true">
                {s.done ? <CircleCheck size={16} strokeWidth={2.25} /> : <Circle size={16} />}
              </span>
              <span className="visually-hidden">{s.done ? 'Done: ' : 'To do: '}</span>
              <div className="guide-body">
                <p className="guide-name">{s.title}</p>
                {next?.id === s.id && <p className="guide-hint">{s.hint}</p>}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
