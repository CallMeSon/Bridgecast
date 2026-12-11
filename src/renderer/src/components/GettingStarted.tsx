import { useState } from 'react'
import { currentStep, type GuideMode, type TutorialStep } from '../tutorial'
import { Button } from './ui-v2/base/buttons/button'
import { CheckboxBase } from './ui-v2/base/checkbox/checkbox'
import { cx } from './ui-v2/cx'

/**
 * Getting started on Home. Steps are ticked from the app's own state; only the first step that is
 * not done shows its hint. Done is a ticked box and a hidden word, never colour alone. `full` is
 * the whole checklist (no events yet); `compact` is one row that can expand for this view only.
 * The `guide` and `compact` class names are test hooks (e2e measures the compact row).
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
      className={cx(
        'guide',
        compact
          ? 'compact flex flex-col rounded-2xl bg-primary_alt ring-1 ring-secondary ring-inset'
          : 'flex flex-col gap-3.5'
      )}
      aria-labelledby="guide-title"
      data-testid="guide"
    >
      <div className={cx('flex items-center gap-3', compact && 'min-h-13 flex-wrap px-4 py-2')}>
        <h2 id="guide-title" className="text-sm font-semibold text-primary">
          Getting started
        </h2>
        {compact && (
          <span className="text-sm text-tertiary">
            {done} of {steps.length} done
          </span>
        )}
        {compact && next && (
          <span title={next.title} className="min-w-0 flex-1 truncate text-sm text-secondary">
            Next: {next.title}
          </span>
        )}
        {compact && (
          <>
            <Button
              size="sm"
              color="secondary"
              aria-expanded={open}
              onPress={() => setOpen((o) => !o)}
              data-testid="guide-steps-toggle"
            >
              {open ? 'Hide steps' : 'Show steps'}
            </Button>
            <Button size="sm" color="secondary" onPress={onHide} data-testid="guide-hide">
              Hide
            </Button>
          </>
        )}
      </div>
      {(!compact || open) && (
        <ol className={cx('m-0 flex list-none flex-col gap-3', compact ? 'px-4 pt-0 pb-4' : 'p-0')}>
          {steps.map((s) => (
            <li
              key={s.id}
              className="flex items-start gap-2"
              data-done={s.done}
              data-testid="guide-step"
            >
              <span aria-hidden="true" className="mt-0.5">
                <CheckboxBase isSelected={s.done} />
              </span>
              <span className="sr-only">{s.done ? 'Done: ' : 'To do: '}</span>
              <div className="flex flex-col gap-0.5">
                <p
                  className={cx(
                    'text-sm font-medium',
                    s.done ? 'text-tertiary line-through' : 'text-primary'
                  )}
                >
                  {s.title}
                </p>
                {next?.id === s.id && <p className="text-sm text-tertiary">{s.hint}</p>}
              </div>
            </li>
          ))}
        </ol>
      )}
      {!compact && (
        <span className="text-xs text-tertiary">
          {done} of {steps.length} done
        </span>
      )}
    </section>
  )
}
