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
  const held = nx.kind === 'slide' && nx.held
  const index = held ? nx.index : state.index
  const notes = held ? nx.notes : (deck?.slides[state.index]?.notes ?? '')
  const text = deck ? notes : ''
  const paragraphs = text.split(/\n+/).filter((p) => p.trim() !== '')
  return (
    <div className="side-panel" data-testid="notes-section">
      <div className="notes panel-body gap-3">
        {paragraphs.length > 0 ? (
          <>
            <span className="text-xs text-tertiary">
              Notes for <span className="font-semibold text-secondary">Slide {index + 1}</span>
            </span>
            <div className="flex flex-col gap-2.5">
              {paragraphs.map((p, i) => (
                <p key={i} className="m-0 text-sm text-secondary">
                  {p}
                </p>
              ))}
            </div>
          </>
        ) : (
          <div className="flex flex-col gap-1">
            <h3 className="m-0 text-sm font-semibold text-primary">No notes for this slide</h3>
            <p className="m-0 text-sm text-tertiary">Speaker notes from the deck show here.</p>
          </div>
        )}
      </div>
    </div>
  )
})
