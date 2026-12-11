import type { EventMeta } from '../../../shared/types'
import { Button } from './ui-v2/base/buttons/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui-v2/bridgecast/dialog'

/** The question before an event and its files are deleted; open while `event` is set. */
export function DeleteEventDialog({
  event,
  onCancel,
  onConfirm
}: {
  event: EventMeta | null
  onCancel(): void
  onConfirm(id: string): void
}): React.JSX.Element {
  return (
    <Dialog alert open={event !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent data-testid="delete-event-confirm">
        <div className="flex flex-col gap-4 p-6">
          <div className="flex flex-col gap-1">
            <DialogTitle>{`Delete ${event?.name ?? 'this event'}?`}</DialogTitle>
            <DialogDescription>
              Its decks, imported files and Key visual are removed from this PC. This cannot be
              undone.
            </DialogDescription>
          </div>
          <div className="flex justify-end gap-3">
            <Button size="md" color="secondary" onPress={onCancel}>
              Cancel
            </Button>
            <Button
              size="md"
              color="primary-destructive"
              data-testid="delete-event-yes"
              onPress={() => event && onConfirm(event.id)}
            >
              Delete event
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
