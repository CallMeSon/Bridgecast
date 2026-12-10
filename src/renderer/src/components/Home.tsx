import { useEffect, useMemo, useRef, useState } from 'react'
import type { EventMeta, EventSummary } from '../../../shared/types'
import type { ProgramState } from '../../../shared/program'
import { thumbUrl } from '../../../shared/ipc'
import { tally } from '../model'
import {
  canvasLabel,
  deckCountLabel,
  eventSubLine,
  eventTail,
  FILTER_LABEL,
  homeList,
  loadHomePrefs,
  loadSingleKeys,
  saveHomePrefs,
  type HomeFilter,
  type HomePrefs,
  type HomeTab
} from '../home'
import { BrandMark } from './BrandMark'
import { OffAirButton } from './OffAirButton'
import { GettingStarted } from './GettingStarted'
import {
  currentStep,
  guideMode,
  loadGuideHidden,
  saveGuideHidden,
  tutorialSteps
} from '../tutorial'
import {
  ChevronDown,
  DotsHorizontal,
  FilterLines,
  LayoutGrid01,
  Plus,
  PresentationChart01,
  SearchLg
} from './icons'
import { Button } from './ui-v2/base/buttons/button'
import { Dropdown } from './ui-v2/base/dropdown/dropdown'
import { Input } from './ui-v2/base/input/input'
import { ButtonGroup, ButtonGroupItem } from './ui-v2/base/button-group/button-group'
import { FeaturedIcon } from './ui-v2/foundations/featured-icon/featured-icon'
import { DeckViewSwitch } from './ui-v2/bridgecast/deck-view-switch'
import { DeckThumbnail } from './ui-v2/bridgecast/deck-thumbnail'
import { StatusBadge } from './ui-v2/status-badge'
import { cx } from './ui-v2/cx'

interface Props {
  /** The library has not answered yet. */
  loading: boolean
  events: EventMeta[]
  summaries: EventSummary[]
  current: string | null
  /** Ids of the open tabs. */
  openIds: string[]
  program: ProgramState
  airEvent: string | null
  /** "Opening Keynote, slide 3" for the banner; null while it is being read. */
  airHeadline: string | null
  /** Settings hdmi.enabled; null while the settings are still being read. */
  hdmiEnabled: boolean | null
  /** A slide (not a Key visual or black) is on Program. */
  slideOnProgram: boolean
  onOpen(id: string): void
  onBack(): void
  /** Takes the on-air event off air (the output goes to STANDBY). */
  onOffAir(): void
  onNew(): void
  /** Archive or unarchive; resolves when main has answered (errors are shown by the caller). */
  onArchive(id: string, archived: boolean): void
}

const TABS: { id: HomeTab; label: string }[] = [
  { id: 'recent', label: 'Recent' },
  { id: 'all', label: 'All' },
  { id: 'archive', label: 'Archive' }
]
const FILTERS: HomeFilter[] = ['all', 'live', 'web', 'empty']
const FILTER_ITEM: Record<HomeFilter, string> = {
  all: 'All events',
  live: 'On air',
  web: 'With web pages',
  empty: 'No decks yet'
}

const CARD = 'rounded-2xl bg-primary_alt shadow-sm ring-1 ring-secondary_alt ring-inset'

/**
 * Home: find, open or create an event. The console stays mounted behind it, so nothing on the
 * output changes. Console keys are paused here (App ignores them); N, / and Esc work.
 */
export function Home(p: Props): React.JSX.Element {
  const [prefs, setPrefs] = useState<HomePrefs>(() => loadHomePrefs(localStorage))
  const [query, setQuery] = useState('')
  // Home is mounted fresh each time it opens, so "now" is current enough for the sub lines.
  const [now] = useState(() => Date.now())
  const search = useRef<HTMLInputElement>(null)
  const choose = (next: Partial<HomePrefs>): void => {
    const merged = { ...prefs, ...next }
    setPrefs(merged)
    saveHomePrefs(localStorage, merged)
  }

  const kind = tally(p.program)
  const onAir = kind !== 'idle' && p.airEvent !== null
  const airName = p.events.find((e) => e.id === p.airEvent)?.name ?? ''
  const hasEvents = p.events.length > 0
  const sums = useMemo(() => new Map(p.summaries.map((s) => [s.id, s])), [p.summaries])
  const list = useMemo(
    () =>
      homeList(p.events, p.summaries, {
        tab: prefs.tab,
        filter: prefs.filter,
        query,
        airEvent: p.airEvent,
        onAir
      }),
    [p.events, p.summaries, prefs.tab, prefs.filter, query, p.airEvent, onAir]
  )
  // Standby hero: the event opened last that is not archived.
  const resume = useMemo(
    () =>
      homeList(p.events, p.summaries, {
        tab: 'recent',
        filter: 'all',
        query: '',
        airEvent: p.airEvent,
        onAir
      })[0],
    [p.events, p.summaries, p.airEvent, onAir]
  )

  const { onBack, onNew } = p
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
      // A dialog (Settings, Add web page, the Off air alert) owns the keyboard while it is open.
      if (document.querySelector('[role=dialog], [role=alertdialog], dialog[open]')) return
      // The target, not the active element: a field that closes on this very key has already lost focus.
      const el = e.target as HTMLElement | null
      if (el === search.current) {
        if (e.key === 'Escape') {
          e.preventDefault()
          if (search.current?.value) setQuery('')
          else search.current?.blur()
        }
        return
      }
      // A menu owns the keyboard: its keys never reach N, / or Esc of this page.
      if (el?.closest?.('[role=menu]')) return
      if (el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return
      if (e.key === 'Escape') {
        e.preventDefault()
        onBack()
        return
      }
      if (!loadSingleKeys(localStorage)) return
      const k = e.key.toLowerCase()
      if (k === '/') {
        e.preventDefault()
        search.current?.focus()
      } else if (k === 'n') {
        e.preventDefault()
        onNew()
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [onBack, onNew])

  const clearAll = (): void => {
    setQuery('')
    choose({ filter: 'all' })
  }
  const [guideHidden, setGuideHidden] = useState(() => loadGuideHidden(localStorage))
  const hideGuide = (next: boolean): void => {
    setGuideHidden(next)
    saveGuideHidden(localStorage, next)
  }
  const steps = tutorialSteps({
    hasEvent: hasEvents,
    hasDecks: p.summaries.some((s) => s.deckCount > 0),
    hdmiEnabled: p.hdmiEnabled,
    slideOnProgram: p.slideOnProgram
  })
  const mode = guideMode(steps, guideHidden, p.events.length)
  const q = query.trim()
  const singleKeys = loadSingleKeys(localStorage)
  // One primary per view: New event steps back when the hero already has one.
  const newQuiet = onAir || (hasEvents && resume !== undefined)
  const where = [
    prefs.filter !== 'all' && `with the filter “${FILTER_ITEM[prefs.filter]}”`,
    prefs.tab === 'archive' && 'in Archive'
  ]
    .filter(Boolean)
    .join(' ')
  const emptyText = !hasEvents
    ? 'No events yet. Create one to add decks.'
    : q
      ? `No events match “${q}”${where && ` ${where}`}.`
      : prefs.filter !== 'all'
        ? `No events ${where}.`
        : prefs.tab === 'archive'
          ? 'No archived events.'
          : 'No events here.'

  // The hero's picture: first slide of the event it talks about.
  const heroEvent = onAir ? p.events.find((e) => e.id === p.airEvent) : resume
  const heroFirst = heroEvent ? sums.get(heroEvent.id)?.first : null

  const newButton = (
    <Button
      size="md"
      color={newQuiet ? 'secondary' : 'primary'}
      iconLeading={Plus}
      onPress={p.onNew}
      aria-keyshortcuts={singleKeys ? 'N' : undefined}
      data-testid="home-new"
      data-variant={newQuiet ? 'outline' : 'default'}
    >
      New event
      {singleKeys && (
        <span
          aria-hidden="true"
          className="ml-1 rounded bg-bg-secondary_alt px-1 text-xs text-tertiary ring-1 ring-secondary ring-inset"
        >
          N
        </span>
      )}
    </Button>
  )

  const more = (ev: EventMeta, live: boolean): React.JSX.Element => (
    <Dropdown.Root>
      <Button
        size="xs"
        color="tertiary"
        iconLeading={DotsHorizontal}
        aria-label={`More actions for ${ev.name}`}
        data-testid="home-more"
        className="size-7 p-0"
      />
      <Dropdown.Popover placement="bottom end" className="w-56">
        <Dropdown.Menu
          aria-label={`Actions for ${ev.name}`}
          disabledKeys={live && !ev.archived ? ['archive'] : []}
          onAction={(key) => {
            if (key === 'open') p.onOpen(ev.id)
            else p.onArchive(ev.id, key === 'archive')
          }}
        >
          <Dropdown.Item id="open" textValue="Open">
            Open
          </Dropdown.Item>
          {ev.archived ? (
            <Dropdown.Item id="unarchive" textValue="Unarchive" data-testid="home-unarchive">
              Unarchive
            </Dropdown.Item>
          ) : (
            <Dropdown.Item
              id="archive"
              textValue="Archive"
              addon={live ? 'On air' : undefined}
              data-testid="home-archive"
            >
              Archive
            </Dropdown.Item>
          )}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown.Root>
  )

  const thumb = (ev: EventMeta, className: string): React.JSX.Element => {
    const f = sums.get(ev.id)?.first
    return (
      <DeckThumbnail
        kind={f?.web ? 'web' : 'ppt'}
        thumbnailUrl={f ? thumbUrl(f.deckId, f.file) : undefined}
        className={className}
      />
    )
  }

  const row = (ev: EventMeta): React.JSX.Element => {
    const s = sums.get(ev.id)
    const live = onAir && ev.id === p.airEvent
    return (
      <div
        key={ev.id}
        className={cx(
          'group/row flex items-center border-t border-secondary pr-3 hover:bg-secondary_hover',
          live && 'bg-brand-primary_alt'
        )}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-4 px-5 py-2.5 text-left outline-focus-ring focus-visible:outline-2 focus-visible:-outline-offset-2"
          aria-label={`Open ${ev.name}`}
          data-open={p.openIds.includes(ev.id)}
          data-live={live}
          data-testid="home-card"
          onClick={() => p.onOpen(ev.id)}
        >
          {thumb(ev, 'h-13.5 w-24')}
          <span className="flex min-w-0 flex-1 items-center gap-2.5">
            <span title={ev.name} className="en truncate text-sm font-semibold text-primary">
              {ev.name}
            </span>
            {live && <StatusBadge status={kind === 'live' ? 'live' : kind} size="sm" />}
          </span>
          <span className="hidden w-24 shrink-0 text-sm text-tertiary sm:block">
            {deckCountLabel(ev, s)}
          </span>
          <span className="hidden w-28 shrink-0 text-sm text-tertiary md:block">
            {canvasLabel(ev)}
          </span>
          <span className="hidden w-44 shrink-0 text-sm text-tertiary md:block">
            {eventTail(ev, now)}
          </span>
        </button>
        {more(ev, live)}
      </div>
    )
  }

  const card = (ev: EventMeta): React.JSX.Element => {
    const s = sums.get(ev.id)
    const live = onAir && ev.id === p.airEvent
    return (
      <div
        key={ev.id}
        className={cx(
          'relative rounded-xl bg-primary_alt shadow-xs ring-1 ring-secondary ring-inset hover:bg-secondary_hover',
          live && 'ring-2 ring-brand'
        )}
      >
        <button
          type="button"
          className="flex w-full cursor-pointer flex-col gap-3 rounded-xl p-3 text-left outline-focus-ring focus-visible:outline-2 focus-visible:-outline-offset-2"
          aria-label={`Open ${ev.name}`}
          data-open={p.openIds.includes(ev.id)}
          data-live={live}
          data-testid="home-card"
          onClick={() => p.onOpen(ev.id)}
        >
          {thumb(ev, 'aspect-video w-full')}
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="flex items-center gap-2">
              {live && <StatusBadge status={kind === 'live' ? 'live' : kind} size="sm" />}
              <span title={ev.name} className="en truncate text-sm font-semibold text-primary">
                {ev.name}
              </span>
            </span>
            <span title={eventSubLine(ev, s, now)} className="truncate text-xs text-tertiary">
              {eventSubLine(ev, s, now)}
            </span>
          </span>
        </button>
        <span className="absolute top-4 right-4 rounded-lg bg-primary_alt">{more(ev, live)}</span>
      </div>
    )
  }

  const tabs = (
    <ButtonGroup
      size="sm"
      aria-label="Event lists"
      disallowEmptySelection
      selectedKeys={[prefs.tab]}
      onSelectionChange={(keys) => choose({ tab: [...keys][0] as HomeTab })}
    >
      {TABS.map((t) => (
        <ButtonGroupItem key={t.id} id={t.id}>
          {t.label}
        </ButtonGroupItem>
      ))}
    </ButtonGroup>
  )

  // Not the first-run hero before the library answers: it would claim there are no events.
  if (p.loading)
    return (
      <section className="home" aria-label="Events home" aria-busy="true" data-testid="home">
        <p role="status" className="sr-only">
          Loading events
        </p>
      </section>
    )

  return (
    <section className="home" aria-label="Events home" data-testid="home">
      <div className="mx-auto flex w-full max-w-300 flex-col gap-7 pt-6">
        {onAir && heroEvent ? (
          <div className={cx(CARD, 'flex items-center gap-8 p-6')}>
            <div
              className="flex min-w-0 flex-1 flex-col items-start gap-3"
              role="status"
              data-testid="home-onair"
            >
              <StatusBadge status="live" size="md" />
              <h1 className="text-display-xs font-semibold wrap-anywhere text-primary">
                {airName}
              </h1>
              <span className="text-md text-tertiary">{p.airHeadline ?? airName}</span>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Button
                  size="lg"
                  color="primary"
                  onPress={p.onBack}
                  data-testid="home-back"
                  data-variant="default"
                >
                  Back to console
                  <span className="ml-1 rounded bg-white/20 px-1 text-xs">Esc</span>
                </Button>
                <OffAirButton eventName={airName} onConfirm={p.onOffAir} testId="home-offair" />
              </div>
            </div>
            {heroFirst && (
              <DeckThumbnail
                kind={heroFirst.web ? 'web' : 'ppt'}
                thumbnailUrl={thumbUrl(heroFirst.deckId, heroFirst.file)}
                className="hidden aspect-video w-96 rounded-lg lg:block"
              />
            )}
          </div>
        ) : hasEvents && resume ? (
          <div className={cx(CARD, 'flex items-center gap-8 p-6')} data-testid="home-resume">
            <div className="flex min-w-0 flex-1 flex-col items-start gap-3">
              <span className="text-sm font-semibold text-tertiary">
                Continue where you left off
              </span>
              <StatusBadge status="standby" size="md" />
              <h1 className="text-display-xs font-semibold wrap-anywhere text-primary">
                {resume.name}
              </h1>
              <span className="text-md text-tertiary">
                {eventSubLine(resume, sums.get(resume.id), now)}
              </span>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Button
                  size="lg"
                  color="primary"
                  onPress={() => p.onOpen(resume.id)}
                  data-testid="home-continue"
                >
                  Open console
                </Button>
                <Button size="lg" color="secondary" onPress={() => search.current?.focus()}>
                  Find an event
                </Button>
              </div>
            </div>
            {heroFirst && (
              <DeckThumbnail
                kind={heroFirst.web ? 'web' : 'ppt'}
                thumbnailUrl={thumbUrl(heroFirst.deckId, heroFirst.file)}
                className="hidden aspect-video w-96 rounded-lg lg:block"
              />
            )}
          </div>
        ) : (
          <div
            className={cx(CARD, 'flex flex-wrap items-center gap-8 p-6')}
            data-testid="home-hero"
          >
            <div className="flex min-w-0 flex-1 basis-80 flex-col items-start gap-3">
              <p className="text-sm font-semibold text-tertiary">Welcome to</p>
              <p className="hero-title flex items-center gap-3 text-xl font-semibold text-primary">
                <BrandMark size={40} />
                <span>Bridgecast</span>
              </p>
              <h1 className="text-display-xs font-semibold text-primary">
                Create your first event
              </h1>
              <p className="max-w-lg text-md text-tertiary">
                An event holds your decks, the canvas size and the output settings. Make one, add
                your slides, then take the show live.
              </p>
              <div className="mt-3">{newButton}</div>
            </div>
            {mode !== 'off' && (
              <div className="w-85 max-w-full rounded-xl bg-tertiary p-5 ring-1 ring-secondary ring-inset">
                <GettingStarted steps={steps} mode={mode} onHide={() => hideGuide(true)} />
              </div>
            )}
          </div>
        )}

        {hasEvents && mode !== 'off' && (
          <GettingStarted steps={steps} mode={mode} onHide={() => hideGuide(true)} />
        )}

        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-4">
              <h2 className="text-lg font-semibold text-primary">Events</h2>
              {tabs}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {mode === 'off' && guideHidden && currentStep(steps) !== null && (
                <Button
                  size="sm"
                  color="tertiary"
                  onPress={() => hideGuide(false)}
                  data-testid="guide-show"
                >
                  Show the guide again
                </Button>
              )}
              {hasEvents && newButton}
            </div>
          </div>

          {/* Filter bar: search on the left, filters and view on the right. */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="w-64">
              <Input
                ref={search}
                size="sm"
                type="search"
                icon={SearchLg}
                aria-label="Search events and decks"
                placeholder="Search"
                shortcut={singleKeys ? '/' : undefined}
                value={query}
                onChange={setQuery}
                autoComplete="off"
                data-testid="home-search"
              />
            </div>
            <div className="flex items-center gap-3">
              <Dropdown.Root>
                <Button
                  size="sm"
                  color="secondary"
                  iconLeading={FilterLines}
                  iconTrailing={ChevronDown}
                  id="home-filter"
                  data-testid="home-filter"
                >
                  {FILTER_LABEL[prefs.filter]}
                </Button>
                <Dropdown.Popover placement="bottom end" className="w-48">
                  <Dropdown.Menu
                    aria-label="Filter events"
                    selectionMode="single"
                    disallowEmptySelection
                    selectedKeys={[prefs.filter]}
                    onSelectionChange={(keys) => choose({ filter: [...keys][0] as HomeFilter })}
                  >
                    {FILTERS.map((f) => (
                      <Dropdown.Item key={f} id={f} textValue={FILTER_ITEM[f]}>
                        {FILTER_ITEM[f]}
                      </Dropdown.Item>
                    ))}
                  </Dropdown.Menu>
                </Dropdown.Popover>
              </Dropdown.Root>
              <DeckViewSwitch
                label="View"
                value={prefs.layout}
                onChange={(layout) => choose({ layout })}
              />
            </div>
          </div>

          <p role="status" className="sr-only">
            {list.length === 0 ? emptyText : `${list.length} events shown`}
          </p>
          <div data-testid="home-grid">
            {list.length === 0 ? (
              <div
                className={cx(CARD, 'flex flex-col items-center gap-4 px-6 py-12 text-center')}
                data-testid="home-empty"
              >
                <FeaturedIcon
                  icon={q ? PresentationChart01 : LayoutGrid01}
                  color="gray"
                  theme="modern"
                  size="lg"
                />
                <p className="text-sm text-tertiary">{emptyText}</p>
                <div className="flex items-center gap-3">
                  {hasEvents && (q || prefs.filter !== 'all') && (
                    <Button size="sm" color="secondary" onPress={clearAll}>
                      Clear search and filter
                    </Button>
                  )}
                  <Button size="sm" color={newQuiet ? 'secondary' : 'primary'} onPress={p.onNew}>
                    New event
                  </Button>
                </div>
              </div>
            ) : prefs.layout === 'list' ? (
              <div className={cx(CARD, 'overflow-hidden')}>
                <div className="flex items-center gap-4 bg-tertiary px-5 py-2.5 pr-15 text-xs font-semibold text-tertiary">
                  <span className="w-24 shrink-0" />
                  <span className="flex-1">Event</span>
                  <span className="hidden w-24 shrink-0 sm:block">Decks</span>
                  <span className="hidden w-28 shrink-0 md:block">Canvas</span>
                  <span className="hidden w-44 shrink-0 md:block">Last opened</span>
                </div>
                {list.map(row)}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-4">
                {list.map(card)}
              </div>
            )}
          </div>
        </div>

        <p className="keys text-xs text-tertiary">
          Space, F, B and K are paused here and work again in the console. N and Esc work on this
          page.
        </p>
      </div>
    </section>
  )
}
