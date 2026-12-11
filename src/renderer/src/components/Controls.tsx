import type { Action } from '../../../shared/program'
import { Kbd } from './ui/kbd'
import { Button } from './ui-v2/base/buttons/button'

interface Props {
  /** The event has sections: the section buttons show. */
  hasSections: boolean
  canPrevSection: boolean
  canNextSection: boolean
  /** D and Shift+D: another deck exists in that direction. */
  canPrevDeck: boolean
  canNextDeck: boolean
  onAction(a: Action): void
}

/**
 * Section and deck buttons, under Up next in the Controls tab. Prev/Next/Freeze/KV/Black
 * live in TransportBar; Off air lives in the header; Transition lives in its own section of the panel.
 */
export function Controls({
  hasSections,
  canPrevSection,
  canNextSection,
  canPrevDeck,
  canNextDeck,
  onAction
}: Props): React.JSX.Element {
  return (
    <div className="controls-extra" data-testid="controls-extra">
      {hasSections && (
        <div>
          <Button
            size="xs"
            color="secondary"
            className="up-next-deck-button"
            isDisabled={!canPrevSection}
            onPress={() => onAction({ type: 'prevSection' })}
          >
            Prev section <Kbd>⇧N</Kbd>
          </Button>
          <Button
            size="xs"
            color="secondary"
            className="up-next-deck-button"
            isDisabled={!canNextSection}
            onPress={() => onAction({ type: 'nextSection' })}
          >
            Next section <Kbd>N</Kbd>
          </Button>
        </div>
      )}
      <div className="decks-nav">
        <Button
          size="xs"
          color="secondary"
          className="up-next-deck-button"
          isDisabled={!canPrevDeck}
          onPress={() => onAction({ type: 'prevDeck' })}
        >
          Prev deck <Kbd>⇧D</Kbd>
        </Button>
        <Button
          size="xs"
          color="secondary"
          className="up-next-deck-button"
          isDisabled={!canNextDeck}
          onPress={() => onAction({ type: 'nextDeck' })}
        >
          Next deck <Kbd>D</Kbd>
        </Button>
      </div>
    </div>
  )
}
