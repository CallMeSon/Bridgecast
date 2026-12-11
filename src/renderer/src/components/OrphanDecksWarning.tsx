import { AnimatePresence } from 'motion/react'
import type { OrphanDeck } from '../../../shared/ipc'
import { AlertCircle } from './icons'
import { ButtonWithTooltip } from './ui-v2/button-with-tooltip'
import { BANNER_PLACE } from './ui-v2/patterns/alert'
import { MotionAlert } from './ui/motion'
import { BANNER } from './ui/motion-look'

/**
 * Decks whose folder survived while their id was missing from the event list (two copies of the
 * app used to overwrite `events.json`). They are on disk but invisible in the Decks panel until
 * they are put back, so the operator is told instead of finding a deck gone.
 */
export function OrphanDecksWarning({
  orphans,
  onRestore,
  onDismiss
}: {
  orphans: OrphanDeck[]
  onRestore(deck: OrphanDeck): void
  onDismiss(): void
}): React.JSX.Element | null {
  return (
    <AnimatePresence initial={false}>
      {orphans.length > 0 && (
        <MotionAlert
          key="orphan-decks"
          {...BANNER}
          className={BANNER_PLACE}
          data-testid="orphan-decks"
          icon={AlertCircle}
          title={
            orphans.length === 1
              ? '1 deck was found on disk but is missing from its event.'
              : `${orphans.length} decks were found on disk but are missing from their events.`
          }
          description={`It was not deleted. Put it back at the end of its event to use it again.${
            orphans.some((o) => o.eventId === null)
              ? ' A deck whose event no longer exists cannot be put back automatically.'
              : ''
          }`}
          onDismiss={onDismiss}
        >
          {orphans.map((o) => (
            <ButtonWithTooltip
              key={o.deckId}
              color="secondary"
              size="sm"
              data-testid="orphan-decks-restore"
              isDisabled={o.eventId === null}
              tooltip={
                o.eventId === null
                  ? 'Its event no longer exists, so there is nowhere to put it back.'
                  : 'Put this deck back at the end of its event'
              }
              onPress={() => onRestore(o)}
            >
              Put back “{o.name}”
            </ButtonWithTooltip>
          ))}
        </MotionAlert>
      )}
    </AnimatePresence>
  )
}
