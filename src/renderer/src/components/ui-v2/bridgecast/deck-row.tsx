import type { FC, ReactElement } from 'react'
import { DotsHorizontal } from '../../icons'
import type { StatusBadgeKind } from '../badge-status'
import { Button } from '../base/buttons/button'
import { Dropdown } from '../base/dropdown/dropdown'
import { Tooltip } from '../base/tooltip/tooltip'
import { cx } from '../cx'
import { StatusBadge } from '../status-badge'
import { DeckThumbnail, type DeckKind } from './deck-thumbnail'

export interface DeckMenuItem {
  id: string
  label: string
  icon?: FC<{ className?: string }>
  addon?: string
  isDestructive?: boolean
  isDisabled?: boolean
  separatorBefore?: boolean
}

export interface DeckStatusEntry {
  status: StatusBadgeKind
  label?: string
}

export interface DeckRowProps {
  /** Deck display title (truncated cleanly on one line). */
  name: string
  /** Concise meta line (e.g. "24 slides · Native"). */
  meta: string
  /** Deck source kind for thumbnail placeholder. */
  kind: DeckKind
  /** Optional preview image URL. */
  thumbnailUrl?: string
  /** Optional import progress (0..100) when `kind === 'importing'`. */
  importProgress?: number
  /** Status badge(s) shown on the right (e.g. LIVE, NEXT, Ready, HOLD, Error, Loading). */
  statuses?: readonly DeckStatusEntry[]
  /** Whether this deck is currently live on Program (10% brand wash + 3 px brand left bar). */
  isLive?: boolean
  /** Whether this deck is selected in the list. */
  isSelected?: boolean
  /** Hide the 64×36 thumbnail in very narrow panels (<= 200 px). */
  hideThumbnail?: boolean
  /** Compact density adjusts vertical height and horizontal padding. */
  density?: 'standard' | 'compact'
  /** Dropdown menu items for the "…" button. */
  menuItems?: readonly DeckMenuItem[]
  /** Always reveal the "…" menu button (useful for touch or gallery showcase). */
  alwaysShowMenu?: boolean
  onSelect?: () => void
  onMenuAction?: (actionId: string) => void
  className?: string
}

/**
 * Decks list view A row: 64×36 thumbnail, truncated name + meta, StatusBadge(s), and "…" menu.
 * Composed from ui-v2 `StatusBadge`, `Dropdown`, `Button`, `Tooltip`, and `DeckThumbnail`.
 */
export function DeckRow({
  name,
  meta,
  kind,
  thumbnailUrl,
  importProgress,
  statuses = [],
  isLive = false,
  isSelected = false,
  hideThumbnail = false,
  density = 'standard',
  menuItems = [],
  alwaysShowMenu = false,
  onSelect,
  onMenuAction,
  className
}: DeckRowProps): ReactElement {
  const isCompact = density === 'compact'
  const hasMenu = menuItems.length > 0

  return (
    <div
      role="option"
      tabIndex={0}
      aria-selected={isSelected || isLive}
      data-live={isLive ? 'true' : undefined}
      data-selected={isSelected ? 'true' : undefined}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect?.()
        }
      }}
      className={cx(
        'group/row relative flex cursor-pointer items-center gap-3 py-1.5 transition-colors outline-none select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand',
        isCompact ? 'min-h-10 pr-2 pl-3' : 'min-h-12 pr-3 pl-4',
        isLive ? 'bg-brand-solid/10' : isSelected ? 'bg-tertiary' : 'hover:bg-primary_hover',
        className
      )}
    >
      {(isLive || isSelected) && (
        <span
          aria-hidden="true"
          className={cx(
            'pointer-events-none absolute inset-y-0 left-0 w-0.75',
            isLive ? 'bg-brand-solid' : 'bg-fg-quaternary'
          )}
        />
      )}

      {!hideThumbnail && (
        <DeckThumbnail
          kind={kind}
          thumbnailUrl={thumbnailUrl}
          alt={name}
          importProgress={importProgress}
          className="h-9 w-16"
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-semibold text-primary">{name}</span>
        <span className="truncate text-xs text-tertiary">{meta}</span>
      </div>

      {(statuses.length > 0 || hasMenu) && (
        <div className="flex shrink-0 items-center gap-1">
          {statuses.map((entry, idx) => (
            <StatusBadge
              key={`${entry.status}-${idx}`}
              status={entry.status}
              label={entry.label}
              size="sm"
            />
          ))}

          {hasMenu && (
            <div
              onClick={(event) => event.stopPropagation()}
              className={cx(
                '-mr-1',
                alwaysShowMenu
                  ? 'block'
                  : 'hidden group-focus-within/row:block group-hover/row:block'
              )}
            >
              <Dropdown.Root>
                <Tooltip title="Deck menu" placement="top">
                  <Button
                    size="xs"
                    color="tertiary"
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
  )
}
