import { memo } from 'react'
import type { Action, ProgramState } from '../../../shared/program'
import { Segmented } from './Segmented'
import { Switch } from './Switch'

const TRANSITIONS = [
  { value: 'cut', label: 'Cut' },
  { value: 'fade', label: 'Fade' }
] as const

/** The Deck settings panel: Transition, auto advance and the current deck's settings. */
export const DeckPanel = memo(function DeckPanel({
  state,
  onAction,
  deckSettings
}: {
  state: ProgramState
  onAction(a: Action): void
  deckSettings: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="side-panel">
      <section className="sb" data-testid="transition-section">
        <h2 className="ptl">Transition</h2>
        <Segmented<'cut' | 'fade'>
          label="Transition"
          value={state.transition}
          options={TRANSITIONS}
          onChange={(transition) => onAction({ type: 'setTransition', transition })}
        />
        <div className="row">
          <label className="k" id="auto-advance-label" htmlFor="auto-advance">
            Continue to next deck
          </label>
          <Switch
            id="auto-advance"
            labelledBy="auto-advance-label"
            checked={state.autoAdvance}
            testId="auto-advance"
            onChange={(on) => onAction({ type: 'setAutoAdvance', on })}
          />
        </div>
      </section>
      <section className="sb divided" data-testid="deck-settings-section">
        {deckSettings}
      </section>
    </div>
  )
})
