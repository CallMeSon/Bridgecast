import type { ReactElement } from 'react'
import { File02, Film01, Globe01, Loading02, PresentationChart01 } from '../../icons'
import { cx } from '../cx'

export type DeckKind = 'ppt' | 'pdf' | 'video' | 'web' | 'importing'

export interface DeckThumbnailProps {
  /** Deck source kind (used for placeholder surface & icon when `thumbnailUrl` is absent). */
  kind: DeckKind
  /** Optional slide/page preview image URL. */
  thumbnailUrl?: string
  /** Alt text for the thumbnail image. */
  alt?: string
  /** Import progress (0..100) shown as a bottom progress bar when `kind === 'importing'`. */
  importProgress?: number
  /** Extra classes (e.g. `w-16 h-9` for list view A or `w-full aspect-video` for grid view C). */
  className?: string
}

/**
 * 16:9 deck preview thumbnail shared by Decks list view A and grid view C.
 * Uses flat semantic surfaces (no gradients) and Untitled icons.
 */
export function DeckThumbnail({
  kind,
  thumbnailUrl,
  alt = '',
  importProgress,
  className
}: DeckThumbnailProps): ReactElement {
  const clampedProgress =
    importProgress !== undefined && Number.isFinite(importProgress)
      ? Math.max(0, Math.min(100, Math.round(importProgress)))
      : undefined

  return (
    <div
      className={cx(
        'relative shrink-0 overflow-hidden rounded-sm ring-1 ring-secondary_alt ring-inset',
        kind === 'pdf' ? 'bg-bg-primary' : kind === 'video' ? 'bg-primary-solid' : 'bg-tertiary',
        className
      )}
    >
      {thumbnailUrl ? (
        <img src={thumbnailUrl} alt={alt} className="size-full object-cover" />
      ) : (
        <div className="flex size-full items-center justify-center">
          {kind === 'ppt' && (
            <PresentationChart01 aria-hidden="true" className="size-4 text-fg-quaternary" />
          )}
          {kind === 'pdf' && <File02 aria-hidden="true" className="size-4 text-fg-tertiary" />}
          {kind === 'video' && <Film01 aria-hidden="true" className="size-4 text-white/75" />}
          {kind === 'web' && <Globe01 aria-hidden="true" className="size-4 text-fg-quaternary" />}
          {kind === 'importing' && (
            <Loading02 aria-hidden="true" className="size-4 animate-spin text-fg-quaternary" />
          )}
        </div>
      )}

      {kind === 'importing' && clampedProgress !== undefined && (
        <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.75 bg-quaternary">
          <span style={{ width: `${clampedProgress}%` }} className="block h-full bg-brand-solid" />
        </span>
      )}
    </div>
  )
}
