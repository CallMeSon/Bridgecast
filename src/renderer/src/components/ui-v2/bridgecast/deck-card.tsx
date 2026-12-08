import type { ReactElement } from 'react'
import { DotsHorizontal } from '../../icons'
import { Button } from '../base/buttons/button'
import { Dropdown } from '../base/dropdown/dropdown'
import { Tooltip } from '../base/tooltip/tooltip'
import { cx } from '../cx'
import { StatusBadge } from '../status-badge'
import type { DeckMenuItem, DeckStatusEntry } from './deck-row'
import { DeckThumbnail, type DeckKind } from './deck-thumbnail'

export interface DeckCardProps {
  /** Deck display title (truncated on one line; never overlaps the thumbnail badge). */
  name: string
  /** Concise meta line (e.g. "24 slides · PPT"). */
  meta: string
  /** Deck source kind for thumbnail placeholder. */
  kind: DeckKind
  /** Optional preview image URL. */
  thumbnailUrl?: string
  /** Optional import progress (0..100) when `kind === 'importing'`. */
  importProgress?: number
  /** Primary status badge overlaid top-right on the 16:9 thumbnail. */
  status?: DeckStatusEntry
  /** Whether this deck is currently live on Program. */
  isLive?: boolean
  /** Whether this deck is queued next (dashed blue outline). */
  isNext?: boolean
  /** Whether this deck is selected. */
  isSelected?: boolean
  /** Dropdown menu items for the "…" button. */
  menuItems?: readonly DeckMenuItem[]
  /** Always show the "…" menu button (useful for gallery showcase). */
  alwaysShowMenu?: boolean
  onSelect?: () => void
  onMenuAction?: (actionId: string) => void
  className?: string
}

/**
 * Decks grid view C card: 16:9 thumbnail with overlaid StatusBadge and hover "…" menu,
 * plus truncated name and meta below (guaranteed no overlap even at 200 px card width).
 */
export function DeckCard({
  name,
  meta,
  kind,
  thumbnailUrl,
  importProgress,
  status,
  isLive = false,
  isNext = false,
  isSelected = false,
  menuItems = [],
  alwaysShowMenu = false,
  onSelect,
  onMenuAction,
  className
}: DeckCardProps): ReactElement {
  const hasMenu = menuItems.length > 0

  return (
    <div
      role="option"
      tabIndex={0}
      aria-selected={isSelected || isLive}
      data-live={isLive ? 'true' : undefined}
      data-next={isNext ? 'true' : undefined}
      data-selected={isSelected ? 'true' : undefined}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect?.()
        }
      }}
      className={cx(
        'group/card relative flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-lg p-1 pb-1.5 transition-colors outline-none select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand',
        isLive
          ? 'bg-brand-solid/10 ring-2 ring-brand-solid ring-inset'
          : isNext
            ? 'outline-2 -outline-offset-2 outline-utility-blue-500 outline-dashed'
            : isSelected
              ? 'bg-tertiary ring-2 ring-fg-quaternary ring-inset'
              : 'hover:bg-primary_hover',
        className
      )}
    >
      <div className="relative w-full">
        <DeckThumbnail
          kind={kind}
          thumbnailUrl={thumbnailUrl}
          alt={name}
          importProgress={importProgress}
          className="aspect-video w-full"
        />

        {(status || hasMenu) && (
          <div className="pointer-events-none absolute inset-x-1.5 top-1.5 flex items-center justify-end gap-1">
            {status && (
              <StatusBadge
                status={status.status}
                label={status.label}
                size="sm"
                className="pointer-events-auto max-w-full"
              />
            )}

            {hasMenu && (
              <div
                onClick={(event) => event.stopPropagation()}
                className={cx(
                  'pointer-events-auto shrink-0',
                  alwaysShowMenu
                    ? 'block'
                    : 'hidden group-focus-within/card:block group-hover/card:block'
                )}
              >
                <Dropdown.Root>
                  <Tooltip title="Deck menu" placement="top">
                    <Button
                      size="xs"
                      color="secondary"
                      iconLeading={DotsHorizontal}
                      aria-label={`Menu for ${name}`}
                      className="size-7 p-0"
                    />
                  </Tooltip>
                  <Dropdown.Popover placement="bottom end" className="w-56">
                    <Dropdown.Menu
                      aria-label={`Actions for ${name}`}
                      onAction={(key) => onMenuAction?.(String(key))}
                    >
                      {menuItems.flatMap((item) => {
                        const nodes: ReactElement[] = []
                        if (item.separatorBefore) {
                          nodes.push(<Dropdown.Separator key={`${item.id}-sep`} />)
                        }
                        nodes.push(
                          <Dropdown.Item
                            key={item.id}
                            id={item.id}
                            icon={item.icon}
                            addon={item.addon}
                            isDisabled={item.isDisabled}
                            textValue={item.label}
                          >
                            {item.isDestructive ? (
                              <span className="text-error-primary">{item.label}</span>
                            ) : (
                              item.label
                            )}
                          </Dropdown.Item>
                        )
                        return nodes
                      })}
                    </Dropdown.Menu>
                  </Dropdown.Popover>
                </Dropdown.Root>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-col px-0.5">
        <span className="truncate text-sm font-semibold text-primary">{name}</span>
        <span className="truncate text-xs text-secondary">{meta}</span>
      </div>
    </div>
  )
}
