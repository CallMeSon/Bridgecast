import type { ReactElement } from 'react'
import { DotsHorizontal, Plus, XClose } from '../../icons'
import { Button } from '../base/buttons/button'
import { Dropdown } from '../base/dropdown/dropdown'
import { Tooltip } from '../base/tooltip/tooltip'
import { cx } from '../cx'

export interface DockTabItem {
  id: string
  label: string
  /** Whether the tab can be closed (defaults to true). */
  closable?: boolean
  /** Visual hover override for static showcases. */
  isHovered?: boolean
}

export interface DockAddPanelItem {
  id: string
  label: string
  /** Panels already open in the layout display a checkmark. */
  isOpen?: boolean
}

export interface DockGroupMenuItem {
  id: string
  label: string
  isDestructive?: boolean
  isDisabled?: boolean
}

export interface DockTabBarProps {
  /** Tabs in this dock group. */
  tabs: readonly DockTabItem[]
  /** Currently active tab ID. */
  activeTabId: string
  /** Standard (40 px) or compact (32 px) density. */
  density?: 'standard' | 'compact'
  /** Panels listed in the "+" add-panel dropdown menu. */
  addPanelItems?: readonly DockAddPanelItem[]
  /** Menu items listed in the far-right "…" group options menu. */
  groupMenuItems?: readonly DockGroupMenuItem[]
  /** Whether to show the "+" button (defaults to true). */
  showAddButton?: boolean
  /** Whether to show the far-right "…" group options button (defaults to true; hide in narrow groups). */
  showGroupMenu?: boolean
  /** When dragging a tab over this bar, renders the drop marker at this index (0..tabs.length) and highlights the strip. */
  dragOverIndex?: number | null
  onSelectTab?: (tabId: string) => void
  onCloseTab?: (tabId: string) => void
  onAddPanel?: (panelId: string) => void
  onGroupAction?: (actionId: string) => void
  /** Optional extra classes on the tab bar root. */
  className?: string
}

const DEFAULT_GROUP_MENU_ITEMS: readonly DockGroupMenuItem[] = [
  { id: 'pop-out', label: 'Pop out group' },
  { id: 'close-group', label: 'Close group', isDestructive: true }
]

function DropMarker(): ReactElement {
  return (
    <span
      aria-hidden="true"
      className="mx-0.5 h-6 w-0.75 shrink-0 self-center rounded-xs bg-brand-solid"
    />
  )
}

/**
 * Bridgecast dock group tab bar strip.
 * Composed from ui-v2 `Button`, `Dropdown`, `Tooltip`, and Untitled icons.
 */
export function DockTabBar({
  tabs,
  activeTabId,
  density = 'standard',
  addPanelItems = [],
  groupMenuItems = DEFAULT_GROUP_MENU_ITEMS,
  showAddButton = true,
  showGroupMenu = true,
  dragOverIndex = null,
  onSelectTab,
  onCloseTab,
  onAddPanel,
  onGroupAction,
  className
}: DockTabBarProps): ReactElement {
  const isCompact = density === 'compact'
  const isDragOver = dragOverIndex !== null && dragOverIndex !== undefined
  const openPanelKeys = new Set(addPanelItems.filter((item) => item.isOpen).map((item) => item.id))

  return (
    <div
      role="tablist"
      aria-label="Panel tabs"
      data-density={density}
      data-drag-over={isDragOver ? 'true' : undefined}
      className={cx(
        'flex shrink-0 items-end border-b border-secondary pr-1',
        isCompact ? 'h-8' : 'h-10',
        isDragOver
          ? 'bg-brand-solid/12 outline-2 -outline-offset-2 outline-brand'
          : 'bg-(--bc-strip)',
        className
      )}
    >
      {tabs.map((tab, index) => {
        const isActive = tab.id === activeTabId
        const isClosable = tab.closable !== false
        const showClose = isActive || Boolean(tab.isHovered)

        return (
          <div key={tab.id} className="contents">
            {isDragOver && dragOverIndex === index && <DropMarker />}
            <div
              role="tab"
              tabIndex={isActive ? 0 : -1}
              aria-selected={isActive}
              onClick={() => onSelectTab?.(tab.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onSelectTab?.(tab.id)
                }
              }}
              className={cx(
                'group/tab relative flex h-full shrink-0 cursor-pointer items-center gap-1 text-xs whitespace-nowrap transition-colors outline-none select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand',
                isClosable ? 'pr-1.5 pl-2.5' : 'px-2.5',
                isActive
                  ? 'z-10 -mb-px rounded-t-sm border-x border-t border-secondary bg-primary_alt font-semibold text-primary'
                  : tab.isHovered
                    ? 'bg-primary_alt/60 font-medium text-secondary'
                    : 'font-medium text-tertiary hover:bg-primary_alt/60 hover:text-secondary'
              )}
            >
              <span>{tab.label}</span>
              {isClosable && (
                <button
                  type="button"
                  aria-label={`Close ${tab.label}`}
                  onClick={(event) => {
                    event.stopPropagation()
                    onCloseTab?.(tab.id)
                  }}
                  className={cx(
                    'inline-flex size-4 cursor-pointer items-center justify-center rounded-xs text-fg-quaternary transition-opacity hover:bg-primary_hover hover:text-fg-secondary focus-visible:outline-2 focus-visible:outline-brand',
                    showClose
                      ? 'opacity-100'
                      : 'opacity-0 group-focus-within/tab:opacity-100 group-hover/tab:opacity-100'
                  )}
                >
                  <XClose aria-hidden="true" className="size-3" />
                </button>
              )}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-brand-solid"
                />
              )}
            </div>
          </div>
        )
      })}

      {isDragOver && dragOverIndex >= tabs.length && <DropMarker />}

      {showAddButton && (
        <div className="ml-0.5 self-center">
          <Dropdown.Root>
            <Tooltip title="Add a panel to this group" placement="bottom">
              <Button
                size="xs"
                color="tertiary"
                iconLeading={Plus}
                aria-label="Add a panel to this group"
                className="size-7 p-0"
              />
            </Tooltip>
            <Dropdown.Popover placement="bottom start" className="w-56">
              <Dropdown.Menu
                aria-label="Add a panel to this group"
                selectionMode="multiple"
                selectedKeys={openPanelKeys}
                onAction={(key) => onAddPanel?.(String(key))}
              >
                <Dropdown.Section>
                  <Dropdown.SectionHeader className="px-3.5 py-2 text-xs font-semibold text-tertiary">
                    Add a panel to this group
                  </Dropdown.SectionHeader>
                  {addPanelItems.map((panel) => (
                    <Dropdown.Item
                      key={panel.id}
                      id={panel.id}
                      label={panel.label}
                      selectionIndicator="checkmark"
                    />
                  ))}
                </Dropdown.Section>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown.Root>
        </div>
      )}

      {showGroupMenu && (
        <div className="ml-auto self-center">
          <Dropdown.Root>
            <Tooltip title="Group options" placement="bottom">
              <Button
                size="xs"
                color="tertiary"
                iconLeading={DotsHorizontal}
                aria-label="Group options"
                className="size-7 p-0"
              />
            </Tooltip>
            <Dropdown.Popover placement="bottom end" className="w-48">
              <Dropdown.Menu
                aria-label="Group options"
                onAction={(key) => onGroupAction?.(String(key))}
              >
                {groupMenuItems.map((item) => (
                  <Dropdown.Item
                    key={item.id}
                    id={item.id}
                    textValue={item.label}
                    isDisabled={item.isDisabled}
                  >
                    {item.isDestructive ? (
                      <span className="text-error-primary">{item.label}</span>
                    ) : (
                      item.label
                    )}
                  </Dropdown.Item>
                ))}
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown.Root>
        </div>
      )}
    </div>
  )
}
