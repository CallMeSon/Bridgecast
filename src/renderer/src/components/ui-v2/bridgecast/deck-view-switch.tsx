import type { ReactElement } from 'react'
import { ToggleButton, ToggleButtonGroup } from 'react-aria-components'
import { LayoutGrid01, List } from '../../icons'
import { cx } from '../cx'

export type DeckView = 'list' | 'grid'

export interface DeckViewSwitchProps {
  /** `list` (A, default) or `grid` (C). */
  value: DeckView
  /** Called with the view the operator picked; the group never goes empty. */
  onChange(view: DeckView): void
  className?: string
  /** Accessible name of the group (default "Deck view"; Home uses "View"). */
  label?: string
  /** `sm` (28 px, default) in panel headers; `md` (40 px) in a toolbar with `md` controls. */
  size?: 'sm' | 'md'
}

const ITEM = [
  'flex items-center justify-center rounded-md text-fg-quaternary outline-none transition-colors',
  'hover:text-fg-quaternary_hover',
  'selected:bg-bg-primary_alt selected:text-text-secondary selected:shadow-sm',
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand'
].join(' ')

/**
 * The Decks panel view switch (list A / grid C) as a two-option segmented radio
 * group: 16 px icons in square buttons, the chosen one raised.
 */
export function DeckViewSwitch({
  value,
  onChange,
  className,
  label = 'Deck view',
  size = 'sm'
}: DeckViewSwitchProps): ReactElement {
  const item = cx(ITEM, size === 'md' ? 'size-9' : 'size-6')
  return (
    <ToggleButtonGroup
      aria-label={label}
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={[value]}
      onSelectionChange={(keys) => {
        const next = Array.from(keys)[0]
        if (next === 'list' || next === 'grid') onChange(next)
      }}
      className={cx(
        'inline-flex flex-none items-center gap-0.5 rounded-lg bg-bg-secondary_alt p-0.5 ring-1 ring-secondary ring-inset',
        className
      )}
    >
      <ToggleButton id="list" aria-label="List view" className={item}>
        <List aria-hidden="true" className="size-4" />
      </ToggleButton>
      <ToggleButton id="grid" aria-label="Grid view" className={item}>
        <LayoutGrid01 aria-hidden="true" className="size-4" />
      </ToggleButton>
    </ToggleButtonGroup>
  )
}
