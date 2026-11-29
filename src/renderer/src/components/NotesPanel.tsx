import { memo } from 'react'
import type { DeckMeta, SectionMeta } from '../../../shared/types'
import type { ProgramState } from '../../../shared/program'
import { currentDeck, nextView } from '../model'

/** Speaker notes of the slide on the panel: the preview while frozen, else the operator position. */
export const NotesPanel = memo(function NotesPanel({
  decks,
  state,
  sections
}: {
  decks: DeckMeta[]
  state: ProgramState
  sections: SectionMeta[]
}): React.JSX.Element {
  const deck = currentDeck(decks, state)
  const nx = nextView(decks, state, sections)
  const notes = nx.kind === 'slide' && nx.held ? nx.notes : (deck?.slides[state.index]?.notes ?? '')
  return (
    <div className="side-panel" data-testid="notes-section">
      <div className="sb">
        <div className="notes">
          <p>{deck ? notes : ''}</p>
        </div>
      </div>
    </div>
  )
})
