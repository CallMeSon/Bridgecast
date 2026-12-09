import { memo } from 'react'
import type { Action, ProgramState } from '../../../shared/program'
import { Segmented } from './Segmented'
import { Toggle } from './ui-v2/base/toggle/toggle'
import { blurOnMouseUp } from '../lib/blur-on-mouse-up'

const TRANSITIONS = [
  { value: 'cut', label: 'Cut' },
  { value: 'fade', label: 'Fade' }
] as const

/** The Deck settings panel: Transition, auto advance and the current deck's settings. */
export const DeckPanel = memo(function DeckPanel({
  state,
  onAction,
  deckName,
  deckSettings
}: {
  state: ProgramState
  onAction(a: Action): void
  /** Name of the deck at the operator position; none in an empty event. */
  deckName?: string
  deckSettings: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="side-panel">
      <div className="panel-body">
        {deckName && (
          <span className="text-xs text-tertiary">
            Settings for <span className="font-semibold text-secondary">{deckName}</span>
          </span>
        )}
        <section className="flex flex-col gap-5" data-testid="transition-section">
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-secondary">Transition</span>
            <Segmented<'cut' | 'fade'>
              label="Transition"
              value={state.transition}
              options={TRANSITIONS}
              onChange={(transition) => onAction({ type: 'setTransition', transition })}
            />
          </div>
          {/* A mouse click hands the arrow keys back to the slides (the switch keeps no focus). */}
          <div onPointerUp={blurOnMouseUp}>
            <Toggle
              label="Continue to next deck"
              hint="Take the next deck when this one ends."
              isSelected={state.autoAdvance}
              onChange={(on) => onAction({ type: 'setAutoAdvance', on })}
              data-testid="auto-advance"
            />
          </div>
        </section>
        <section className="flex flex-col gap-5" data-testid="deck-settings-section">
          {deckSettings}
        </section>
      </div>
    </div>
  )
})
