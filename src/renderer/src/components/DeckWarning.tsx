import { useEffect, useState } from 'react'
import type { DeckMeta } from '../../../shared/types'
import { deckWarningLabel } from './deck-warning'
import { AlertTriangle } from './icons'
import { Button } from './ui-v2/base/buttons/button'
import { AnchoredPopover } from './ui-v2/bridgecast/anchored'
import { FeaturedIcon } from './ui-v2/foundations/featured-icon/featured-icon'
import { useCloseOnWindowLeave } from './ui/portal'

interface Props {
  deck: DeckMeta
  /** Full warning message saved on the deck. */
  message: string
  /** Where the warning button sits (viewport pixels); the popover opens there. */
  at: { x: number; y: number }
  /** The trigger button that opened this popover; clicking it toggles instead of reopening. */
  trigger?: HTMLElement | null
  /** Clears the warning on the deck and closes the popover. */
  onDismiss(): void
  /** Closes without dismissing; `restoreFocus` returns focus to the trigger. */
  onClose(restoreFocus: boolean): void
}

/**
 * Full details of a deck's saved import warning (for example missing fonts from LibreOffice),
 * with a Dismiss button. Anchored in a portal so a narrow dock never clips it, and pop-out safe.
 */
export function DeckWarning({
  deck,
  message,
  at,
  trigger,
  onDismiss,
  onClose
}: Props): React.JSX.Element {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  useCloseOnWindowLeave(() => onClose(false))
  const title = deckWarningLabel(message)

  useEffect(() => {
    if (!el) return
    const win = el.ownerDocument.defaultView!
    const focusing = win.requestAnimationFrame(() =>
      el.querySelector<HTMLElement>('[data-testid=deck-warning-dismiss]')?.focus()
    )
    const outside = (e: PointerEvent): void => {
      const target = e.target as Node | null
      if (!el.contains(target) && !trigger?.contains(target)) onClose(false)
    }
    const blur = (): void => onClose(false)
    win.addEventListener('pointerdown', outside, true)
    win.addEventListener('blur', blur)
    win.addEventListener('resize', blur)
    return () => {
      win.cancelAnimationFrame(focusing)
      win.removeEventListener('pointerdown', outside, true)
      win.removeEventListener('blur', blur)
      win.removeEventListener('resize', blur)
    }
    // Registered once for the life of the box.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [el])

  return (
    <AnchoredPopover at={at} className="w-72 rounded-xl">
      <div
        ref={setEl}
        role="dialog"
        aria-label={`${title} — ${deck.name}`}
        data-slot="popover-content"
        data-open=""
        data-no-shortcuts=""
        data-testid="deck-warning-popover"
        className="flex min-h-0 flex-col gap-3 p-4"
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          e.stopPropagation()
          onClose(true)
        }}
      >
        <div className="flex items-start gap-2.5">
          <FeaturedIcon
            theme="light"
            color="warning"
            size="sm"
            icon={AlertTriangle}
            className="shrink-0"
          />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 className="m-0 text-sm font-semibold text-primary">{title}</h2>
            <p
              className="m-0 text-xs leading-relaxed text-tertiary"
              data-testid="deck-warning-message"
            >
              {message}
            </p>
          </div>
        </div>
        <div className="flex justify-end">
          <Button
            size="sm"
            color="secondary"
            data-testid="deck-warning-dismiss"
            onPress={onDismiss}
          >
            Dismiss
          </Button>
        </div>
      </div>
    </AnchoredPopover>
  )
}
