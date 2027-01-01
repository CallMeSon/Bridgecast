import { useLayoutEffect, useRef } from 'react'
import type { EventMeta } from '../../../shared/types'
import type { ProgramState } from '../../../shared/program'
import { BrandMark } from './BrandMark'
import { EventTabs } from './EventTabs'
import type { Tally } from '../model'
import { ClickerChip } from './ClickerChip'
import { ViewMenu, type ViewMenuProps } from './ViewMenu'
import { HeaderOutput } from './HeaderOutput'
import { OffAirButton } from './OffAirButton'
import { fitHeader } from './header-room'
import { useMedia } from './use-media'
import type { OutputSettingsState } from './useOutputSettings'
import { ButtonWithTooltip } from './ui-v2/button-with-tooltip'
import { HEADER_ICON, headerPress, headerPressStart } from './ui-v2/bridgecast/header-press'
import type { HeaderDensity } from './ui-v2/bridgecast/header-status-chips'
import { cx } from './ui-v2/cx'
import { Bell01, Settings01 } from './icons'

export type { HeaderDensity }

interface Props {
  events: EventMeta[]
  eventId: string | null
  openIds: string[]
  view: 'console' | 'home' | 'settings'
  airEvent: string | null
  airState: Tally
  onSelectEvent(eventId: string): void
  onEventUpdated?(ev: EventMeta): void
  onCloseTab(eventId: string): void
  onHome(): void
  onNewEvent(): void
  program: ProgramState
  output: OutputSettingsState
  /** The on-air event's name, for the Off air question. */
  airName: string
  /** Takes the show off air; asked for first by the header's Off air button. */
  onOffAir(): void
  /** The gear: opens Settings, and goes back from it. */
  onSettings(): void
  /** The update chip, shown beside Settings only when a newer version was announced. */
  updateChip?: { label: string } | null
  /** Reopens the update popover after it was closed with Later. */
  onUpdateChip?(): void
  /** The View menu (console only). */
  viewMenu: ViewMenuProps
  /** Standard at window width >= 1280 px, compact below (DESIGN.md, Density). */
  density: HeaderDensity
  /** The update popover, rendered under the header; never in the stage's flow. */
  children?: React.ReactNode
}

/**
 * The operator header, built from UI v2 parts: brand lockup, Home, the open-event
 * tabs, and the right-side chips (Clicker, View, HDMI/OMT/NDI/Sound/Canvas, Off air,
 * update, Settings). Settings keeps the console's chips. It keeps every data hook the e2e suites use.
 */
export function AppHeader(p: Props): React.JSX.Element {
  const header = useRef<HTMLElement>(null)
  const smallUpdate = useMedia('(max-width: 1439px)')
  const chips = p.view !== 'home'
  // The tab names get their room before paint: after every change of what the header shows,
  // and when the window's width changes. Layout effects, so this runs before EventTabs
  // measures its list.
  useLayoutEffect(() => fitHeader(header.current!))
  useLayoutEffect(() => {
    const el = header.current!
    const fit = (): void => fitHeader(el)
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    // The names are wider once the font is in.
    void document.fonts.ready.then(fit)
    return () => observer.disconnect()
  }, [])
  return (
    <header ref={header} className="h-13 gap-1 border-secondary bg-bg-primary px-4">
      <span className="brand text-primary" role="img" aria-label="Bridgecast" title="Bridgecast">
        <BrandMark size={24} />
        <span className="brand-word">Bridgecast</span>
      </span>
      <EventTabs
        events={p.events}
        ids={p.openIds}
        current={p.eventId}
        view={p.view}
        airEvent={p.airEvent}
        airState={p.airState}
        onSelect={p.onSelectEvent}
        onClose={p.onCloseTab}
        onHome={p.onHome}
        onNew={p.onNewEvent}
        density={p.density}
      />
      <div className="ml-auto flex flex-none items-center gap-1">
        {/* Home shows only the update chip and Settings. */}
        {chips && !p.output.headerHidden.includes('clicker') && <ClickerChip />}
        {chips && <ViewMenu {...p.viewMenu} />}
        {chips && (
          <HeaderOutput
            program={p.program}
            event={p.events.find((e) => e.id === p.eventId)}
            onEventUpdated={p.onEventUpdated}
            out={p.output}
            density={p.density}
          />
        )}
        {/* Not on Home: it has its own Off air in the on-air banner. */}
        {chips && p.airState !== 'idle' && (
          <>
            <span className="hsep" aria-hidden="true" />
            <OffAirButton
              eventName={p.airName}
              onConfirm={p.onOffAir}
              testId="header-offair"
              popover
            />
          </>
        )}
        {p.updateChip && (
          <ButtonWithTooltip
            size="xs"
            color="tertiary"
            tooltip="Show update"
            iconLeading={Bell01}
            className={cx(HEADER_ICON, smallUpdate && 'size-8 gap-0 p-0')}
            noTextPadding={smallUpdate}
            data-testid="update-chip"
            data-update-ui=""
            onPressStart={headerPressStart}
            onPress={headerPress(() => p.onUpdateChip?.())}
          >
            <span className={cx(smallUpdate && 'sr-only')}>{p.updateChip.label}</span>
          </ButtonWithTooltip>
        )}
        <ButtonWithTooltip
          size="sm"
          color="tertiary"
          tooltip="Settings"
          tooltipPlacement="bottom"
          iconLeading={Settings01}
          aria-label="Settings"
          aria-pressed={p.view === 'settings'}
          // The button colours its icon itself, so the open state has to say it for the icon.
          className={cx(
            HEADER_ICON,
            'gear hover:bg-secondary_hover',
            p.view === 'settings' &&
              '*:data-icon:text-fg-brand-primary hover:*:data-icon:text-fg-brand-primary'
          )}
          onPressStart={headerPressStart}
          onPress={headerPress(() => p.onSettings())}
        />
      </div>
      {p.children}
    </header>
  )
}
