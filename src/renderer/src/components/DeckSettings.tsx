import { useRef, useState } from 'react'
import { canvasLabel, DECK_FITS, sanitizeFit, type DeckFit } from '../../../shared/canvas'
import type { DeckMeta, EventMeta } from '../../../shared/types'
import type { ProgramState } from '../../../shared/program'
import { EventCanvasDialog } from './EventCanvasDialog'
import { FIT_NAMES } from './deck-fit'
import { Segmented } from './Segmented'
import { Button } from './ui-v2/base/buttons/button'

interface Props {
  /** The deck at the operator position; none in an empty event. */
  deck: DeckMeta | undefined
  event: EventMeta | undefined
  program: ProgramState
  onSetDeckFit(deckId: string, fit: DeckFit): void
  onEventUpdated(ev: EventMeta): void
  /** The Bridgecast player plays PowerPoint decks: say what it shows differently. */
  playerRuns?: boolean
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
  onEventUpdated,
  playerRuns
}: Props): React.JSX.Element {
  const [canvasOpen, setCanvasOpen] = useState(false)
  const change = useRef<HTMLElement | null>(null)
  const fit = sanitizeFit(deck?.fit)
  return (
    <>
      {!deck && <p className="m-0 text-xs text-tertiary">Pick a deck to set its display mode.</p>}
      {deck && deck.source !== 'web' && (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-secondary">Display mode</span>
          <Segmented<DeckFit>
            label="Display mode"
            value={fit}
            options={FIT_OPTIONS}
            testId="deck-fit"
            onChange={(f) => onSetDeckFit(deck.id, f)}
          />
          <span className="text-xs text-tertiary">{FIT_NAMES[fit].hint}</span>
        </div>
      )}
      <div className="deck-canvas flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <span className="text-sm font-medium text-secondary">Canvas</span>
          <span className="text-sm text-tertiary tabular-nums" data-testid="panel-canvas">
            {canvasLabel(program.canvas)}
          </span>
        </div>
        <Button
          size="sm"
          color="link-color"
          isDisabled={!event}
          aria-haspopup="dialog"
          aria-expanded={canvasOpen}
          onPress={(e) => {
            change.current = e.target as HTMLElement
            setCanvasOpen(!canvasOpen)
          }}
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
      {playerRuns && deck?.source === 'pptx' && <PlayerReport report={deck.playerReport} />}
    </>
  )
}

/** Last in the panel, which scrolls: a long list pushes nothing else out of reach. */
function PlayerReport({ report }: { report: DeckMeta['playerReport'] }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1.5" data-testid="player-report">
      <span className="text-sm font-medium text-secondary">Different from PowerPoint</span>
      {!report?.length ? (
        <span className="text-sm text-tertiary">
          {report
            ? 'Nothing found that looks different.'
            : 'Checked when the deck is opened for the show.'}
        </span>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {[...report]
            .sort((a, b) => a.slide - b.slide)
            .map((line, i) => (
              <li key={i} className="flex min-w-0 flex-col text-sm">
                <span className="text-secondary tabular-nums">
                  {line.slide ? `Slide ${line.slide}` : 'All slides'}
                </span>
                <span className="break-words text-tertiary">{line.text}</span>
              </li>
            ))}
        </ul>
      )}
    </div>
  )
}
