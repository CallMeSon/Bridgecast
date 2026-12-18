import { useEffect, useRef, useState } from 'react'
import type { EventMeta } from '../../../shared/types'
import type { Tally } from '../model'
import { ChevronDown, HomeLine, Plus, X } from './icons'
import { MenuChoices, MenuList, MenuShell } from './ui-v2/bridgecast/menu'
import { StatusBadge } from './ui-v2/status-badge'
import { HEADER_ICON, headerPress, headerPressStart } from './ui-v2/bridgecast/header-press'
import { ButtonWithTooltip } from './ui-v2/button-with-tooltip'
import { cx } from './ui-v2/cx'
import { stickyPadding } from './tab-overflow'
import { Tip } from './ui/tooltip'

interface Props {
  events: EventMeta[]
  /** Open tab ids, in order. */
  ids: string[]
  current: string | null
  view: 'console' | 'home'
  /** The event the output belongs to. */
  airEvent: string | null
  /** What the output shows; the air event's tab carries its tag unless this is idle. */
  airState: Tally
  onSelect(id: string): void
  onClose(id: string): void
  onHome(): void
  /** Opens the New event dialog. */
  onNew(): void
  /** Standard at window width >= 1280 px, compact below (DESIGN.md, Density). */
  density?: 'standard' | 'compact'
}

/**
 * The left of the header: Home, the open-event tabs, New. Closing a tab only removes the
 * tab (the caller never touches the output). Only the tab list shrinks; long names cut with
 * an ellipsis and the live tag stays. Look: Untitled underline tabs; behaviour: F-035.
 */
export function EventTabs({
  events,
  ids,
  current,
  view,
  airEvent,
  airState,
  onSelect,
  onClose,
  onHome,
  onNew,
  density = 'standard'
}: Props): React.JSX.Element {
  const list = useRef<HTMLDivElement>(null)
  const [overflowing, setOverflowing] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const more = useRef<HTMLButtonElement>(null)
  const closeMenu = (): void => setMenuOpen(false)
  const compact = density === 'compact'

  const tabs = ids.flatMap((id) => events.find((e) => e.id === id) ?? [])
  const selected = view === 'console' ? current : null
  // Roving tabindex: the selected tab, else the first one, is the stop for Tab.
  const stop = tabs.some((t) => t.id === selected) ? selected : (tabs[0]?.id ?? null)

  useEffect(() => {
    const el = list.current
    if (!el) return
    const reveal = (): void => {
      const sel = el.querySelector('[aria-selected=true]')
      if (!sel) return
      // The on-air tab is sticky at one edge: at the left when the chosen tab comes after it,
      // at the right when it comes before. Keep the chosen tab clear of that edge only.
      const all = Array.from(el.querySelectorAll('.otab'))
      const liveAt = all.findIndex((t) => t.hasAttribute('data-live'))
      const at = all.indexOf(sel.parentElement as Element)
      const pad =
        liveAt < 0 || liveAt === at
          ? 0
          : stickyPadding(
              all[liveAt].getBoundingClientRect().width,
              el.clientWidth,
              all[at].getBoundingClientRect().width
            )
      el.style.scrollPaddingLeft = liveAt >= 0 && at > liveAt ? `${pad}px` : '0'
      el.style.scrollPaddingRight = liveAt >= 0 && at < liveAt ? `${pad}px` : '0'
      // The whole tab (its close button too), not just the name button.
      sel.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    reveal()
    // A window resize changes the list width and would leave the chosen tab clipped.
    const ro = new ResizeObserver(reveal)
    ro.observe(el)
    return () => ro.disconnect()
  }, [selected, ids.length, airEvent, airState])

  // The room the list may use: its own width plus the header's free space. CSS cannot cap the
  // on-air tab by a percent of the list, as that width depends on the tab and collapses it.
  useEffect(() => {
    const el = list.current
    const root = el?.parentElement
    const header = root?.parentElement
    if (!el || !root || !header) return
    const room = (): void => {
      // Header width minus its other children, gaps and padding, minus this row's non-list parts.
      const cs = getComputedStyle(header)
      const kids = Array.from(header.children)
      const others = kids.reduce((n, k) => (k === root ? n : n + k.getBoundingClientRect().width), 0)
      const gaps = (parseFloat(cs.columnGap) || 0) * (kids.length - 1)
      const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)
      const chrome = root.getBoundingClientRect().width - el.getBoundingClientRect().width
      const free = header.clientWidth - pad - gaps - others - chrome
      el.style.setProperty('--tabs-room', `${Math.max(0, Math.round(free))}px`)
    }
    room()
    const ro = new ResizeObserver(room)
    ro.observe(header)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ids.length, overflowing, compact])

  // The All open events button appears while any tab is cut off by the list's edges.
  useEffect(() => {
    const el = list.current
    if (!el) return
    const measure = (): void => {
      // The list scrolls when its tabs do not fit; a tab under the sticky on-air one counts too.
      // One pixel of slack: subpixel layout must not read as a cut-off tab.
      const over = el.scrollWidth > el.clientWidth + 1
      setOverflowing(over)
      // The trigger is gone: the menu goes with it and stays closed when overflow returns.
      if (!over) setMenuOpen(false)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    el.addEventListener('scroll', measure, { passive: true })
    return () => {
      ro.disconnect()
      el.removeEventListener('scroll', measure)
    }
  }, [ids.length, events])

  // A vertical wheel over the list scrolls it sideways.
  const onWheel = (e: React.WheelEvent<HTMLDivElement>): void => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
  }

  const tabButtons = (): HTMLElement[] =>
    Array.from(list.current?.querySelectorAll<HTMLElement>('[role=tab]') ?? [])

  const onKeyDown = (e: React.KeyboardEvent): void => {
    // Arrows move between tabs and Space selects one: neither may also take the next slide
    // live. Other console keys (F, B, K, PageDown) still work after a click on a tab.
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === ' ') e.stopPropagation()
    const items = tabButtons()
    const at = items.indexOf(e.target as HTMLElement)
    if (at < 0) return
    let to = -1
    if (e.key === 'ArrowRight') to = (at + 1) % items.length
    else if (e.key === 'ArrowLeft') to = (at - 1 + items.length) % items.length
    else if (e.key === 'Home') to = 0
    else if (e.key === 'End') to = items.length - 1
    else if (e.key === 'Delete') {
      e.preventDefault()
      const id = tabs[at]?.id
      // The on-air tab cannot be closed: Delete does nothing on it, as there is no ×.
      if (id && !(id === airEvent && airState !== 'idle')) onClose(id)
      return
    }
    if (to < 0) return
    e.preventDefault()
    items[to].focus()
  }

  return (
    <div className="evtabs flex min-w-0 items-center gap-1">
      <span className="hsep" aria-hidden="true" />
      <ButtonWithTooltip
        size="sm"
        color="tertiary"
        tooltip="Events home"
        tooltipPlacement="bottom"
        iconLeading={HomeLine}
        aria-label="Events home"
        aria-pressed={view === 'home'}
        data-testid="home-btn"
        className={cx(
          HEADER_ICON,
          'hover:bg-secondary_hover',
          view === 'home' && 'bg-secondary_hover text-primary'
        )}
        onPressStart={headerPressStart}
        onPress={headerPress(onHome)}
      />
      <span className="hsep" aria-hidden="true" />
      <div
        ref={list}
        className="tabsbar items-stretch"
        role="tablist"
        aria-label="Open events"
        onKeyDown={onKeyDown}
        onWheel={onWheel}
      >
        {tabs.map((ev) => {
          const live = ev.id === airEvent && airState !== 'idle'
          const isSel = ev.id === selected
          const isStop = ev.id === stop
          return (
            <div
              key={ev.id}
              className="otab group h-13 rounded-none border-x-0 border-t-0 border-b-2 border-transparent bg-transparent text-tertiary hover:bg-transparent hover:text-secondary data-[selected]:border-brand-solid data-[selected]:bg-transparent data-[selected]:text-primary data-[live]:bg-bg-primary"
              role="presentation"
              data-selected={isSel || undefined}
              data-live={live || undefined}
              // Middle click closes the tab, as in a browser; never the on-air one. The press
              // is cancelled so Windows does not start its autoscroll.
              onMouseDown={(e) => {
                if (e.button === 1) e.preventDefault()
              }}
              onAuxClick={(e) => {
                if (e.button !== 1) return
                e.preventDefault()
                if (!live) onClose(ev.id)
              }}
            >
              <Tip
                content={live ? `${ev.name}, on air. Take it off air first.` : ev.name}
                side="bottom"
              >
                <button
                  type="button"
                  role="tab"
                  className="otab-main gap-2 px-2 text-sm font-medium"
                  aria-selected={isSel}
                  aria-label={live ? `${ev.name}, on air` : ev.name}
                  tabIndex={isStop ? 0 : -1}
                  onClick={() => onSelect(ev.id)}
                >
                  <span className="tn">{ev.name}</span>
                  {live && (
                    <StatusBadge status={airState as Exclude<Tally, 'idle'>} iconOnly size="sm" />
                  )}
                </button>
              </Tip>
              {!live && (
                <button
                  type="button"
                  className="x rounded text-tertiary hover:bg-primary_hover hover:text-secondary"
                  aria-label={`Close ${ev.name}`}
                  title="Close tab"
                  tabIndex={isStop ? 0 : -1}
                  onClick={() => onClose(ev.id)}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              )}
            </div>
          )
        })}
      </div>
      {overflowing && (
        <ButtonWithTooltip
          ref={more}
          size="xs"
          color="tertiary"
          tooltip="All open events"
          tooltipPlacement="bottom"
          iconLeading={ChevronDown}
          className={cx(HEADER_ICON, 'flex-none')}
          data-testid="tab-overflow"
          aria-label="All open events"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onPressStart={headerPressStart}
          onPress={headerPress(() => setMenuOpen((open) => !open))}
        />
      )}
      {overflowing && menuOpen && (
        <MenuShell anchorRef={more} onClose={closeMenu}>
          <MenuList aria-label="All open events" data-testid="tab-menu" onClose={closeMenu}>
            <MenuChoices
              heading="Open events"
              chosen={selected ? [selected] : []}
              choices={tabs.map((ev) => ({
                value: ev.id,
                label: ev.id === airEvent && airState !== 'idle' ? `${ev.name}, on air` : ev.name
              }))}
              onChoose={onSelect}
            />
          </MenuList>
        </MenuShell>
      )}
      <ButtonWithTooltip
        size="sm"
        color="tertiary"
        tooltip="New event"
        tooltipPlacement="bottom"
        iconLeading={Plus}
        className={cx(HEADER_ICON, 'newbtn hover:bg-secondary_hover', compact && 'w-8')}
        aria-label="New event"
        aria-haspopup="dialog"
        onPressStart={headerPressStart}
        onPress={headerPress(onNew)}
      >
        {!compact && 'New'}
      </ButtonWithTooltip>
    </div>
  )
}
