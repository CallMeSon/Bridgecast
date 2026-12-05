import { useRef, useState } from 'react'
import { canvasLabel, DECK_FITS, sanitizeFit, type DeckFit } from '../../../shared/canvas'
import type { DeckMeta, EventMeta } from '../../../shared/types'
import type { ProgramState } from '../../../shared/program'
import { EventCanvasDialog } from './EventCanvasDialog'
import { FIT_NAMES } from './deck-fit'
import { Segmented } from './Segmented'
import { Button } from './ui/button'

interface Props {
  /** The deck at the operator position; none in an empty event. */
  deck: DeckMeta | undefined
  event: EventMeta | undefined
  program: ProgramState
  onSetDeckFit(deckId: string, fit: DeckFit): void
  onEventUpdated(ev: EventMeta): void
}

const FIT_OPTIONS = DECK_FITS.map((f) => ({ value: f, label: FIT_NAMES[f].name }))

/**
 * Body of the "Deck settings" section: Display mode of the deck at the operator position and
 * the canvas of the event. Sound is not here: the deck on air has it in the transport bar, any
 * other deck in its menu ("Sound...") and in the Audio mixer.
 */
export function DeckSettings({
  deck,
  event,
  program,
  onSetDeckFit,
  onEventUpdated
}: Props): React.JSX.Element {
  const [canvasOpen, setCanvasOpen] = useState(false)
  const change = useRef<HTMLButtonElement>(null)
  const fit = sanitizeFit(deck?.fit)
  return (
    <>
      {!deck && <p className="note">Pick a deck to set its display mode.</p>}
      {deck && deck.source !== 'web' && (
        <div className="field">
          <span className="lbl">Display mode</span>
          <Segmented<DeckFit>
            label="Display mode"
            value={fit}
            options={FIT_OPTIONS}
            testId="deck-fit"
            onChange={(f) => onSetDeckFit(deck.id, f)}
          />
          <span className="hint">{FIT_NAMES[fit].hint}</span>
        </div>
      )}
      <div className="row deck-canvas">
        <span className="k">Canvas</span>
        <span className="v mono" data-testid="panel-canvas">
          {canvasLabel(program.canvas)}
        </span>
        <Button
          ref={change}
          variant="outline"
          size="sm"
          disabled={!event}
          aria-haspopup="dialog"
          aria-expanded={canvasOpen}
          onClick={() => setCanvasOpen(!canvasOpen)}
        >
          Change
        </Button>
        {canvasOpen && event && (
          <EventCanvasDialog
            event={event}
            program={program}
            onSaved={onEventUpdated}
            onClose={(restoreFocus) => {
              setCanvasOpen(false)
              // The app behind the dialog is inert until it unmounts: focus after that.
              if (restoreFocus)
                change.current?.ownerDocument.defaultView?.requestAnimationFrame(() =>
                  change.current?.focus()
                )
            }}
          />
        )}
      </div>
    </>
  )
}
