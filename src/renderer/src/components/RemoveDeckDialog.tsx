import type { DeckMeta } from '../../../shared/types'
import { countOf } from '../model'
import { Button } from './ui-v2/base/buttons/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui-v2/bridgecast/dialog'

/** The question before a deck and its files are removed; open while `deck` is set. */
export function RemoveDeckDialog({
  deck,
  finalFocus,
  onCancel,
  onConfirm
}: {
  deck: DeckMeta | null
  /** The row that takes focus once the dialog is gone. */
  finalFocus(): HTMLElement | null
  onCancel(): void
  onConfirm(id: string): void
}): React.JSX.Element {
  return (
    <Dialog alert open={deck !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent data-testid="confirm-remove" finalFocus={finalFocus}>
        <div className="flex flex-col gap-4 p-6">
          <div className="flex flex-col gap-1">
            <DialogTitle>Remove this deck?</DialogTitle>
            <DialogDescription className="break-words">
              {deck && `${deck.name} · ${countOf(deck.slides.length, 'slide')}. `}This cannot be
              undone.
            </DialogDescription>
          </div>
          <div className="flex justify-end gap-3">
            <Button autoFocus size="md" color="secondary" onPress={onCancel}>
              Cancel
            </Button>
            <Button
              size="md"
              color="primary-destructive"
              onPress={() => deck && onConfirm(deck.id)}
            >
              Remove
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
