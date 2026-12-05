import { useEffect, useMemo, useRef, useState } from 'react'
import { Ellipsis, Film, Funnel, Globe, LayoutGrid, List, Plus, Search } from 'lucide-react'
import type { EventMeta, EventSummary } from '../../../shared/types'
import type { ProgramState } from '../../../shared/program'
import { thumbUrl } from '../../../shared/ipc'
import { tally } from '../model'
import {
  eventSubLine,
  FILTER_LABEL,
  homeList,
  loadHomePrefs,
  saveHomePrefs,
  type HomeFilter,
  type HomePrefs,
  type HomeTab
} from '../home'
import { StatusTag } from './StatusTag'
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from './ui/dropdown-menu'
import { Button } from './ui/button'
import { Kbd } from './ui/kbd'
import { Tabs, TabsList, TabsTrigger } from './ui/tabs'
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group'

interface Props {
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

/**
 * Home: find, open or create an event. The console stays mounted behind it, so nothing on the
 * output changes. Console keys are paused here (App ignores them); N, / and Esc work.
 */
export function Home(p: Props): React.JSX.Element {
  const [prefs, setPrefs] = useState<HomePrefs>(() => loadHomePrefs(localStorage))
  const [query, setQuery] = useState('')
  // Home is mounted fresh each time it opens, so "now" is current enough for the sub lines.
  const [now] = useState(() => Date.now())
  const [menuOpen, setMenuOpen] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  // The card whose More menu is open (one at a time).
  const [moreFor, setMoreFor] = useState<string | null>(null)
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
      if (el?.closest?.('[data-slot="menu-content"]')) return
      if (el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return
      if (e.key === 'Escape') {
        e.preventDefault()
        onBack()
        return
      }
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

  return (
    <section className="home" aria-label="Events home" data-testid="home">
      <div className="hwrap">
        {hasEvents && <h1 className="visually-hidden">Events</h1>}
        <div className={hasEvents ? 'hero compact' : 'hero'} data-testid="home-hero">
          <p className="hero-kicker">Welcome to</p>
          {hasEvents ? (
            <p className="hero-title">
              <BrandMark size={56} />
              <span>Bridgecast</span>
            </p>
          ) : (
            <h1 className="hero-title">
              <BrandMark size={56} />
              <span>Bridgecast</span>
            </h1>
          )}
        </div>

        {onAir && (
          <div className="onair" role="status" data-testid="home-onair">
            <StatusTag kind={kind} variant="word" />
            <span className="msg">
              <b>{p.airHeadline ?? airName}</b>
              <i>{airName}</i>
            </span>
            <Button variant="default" onClick={p.onBack} data-testid="home-back">
              Back to console
              <Kbd>Esc</Kbd>
            </Button>
            <OffAirButton eventName={airName} onConfirm={p.onOffAir} testId="home-offair" />
          </div>
        )}

        <div className="toolbar">
          <label className="bigsearch">
            <Search size={16} aria-hidden="true" />
            <input
              ref={search}
              type="search"
              placeholder="Search events and decks…"
              aria-label="Search events and decks"
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              data-testid="home-search"
            />
            <Kbd aria-hidden="true">/</Kbd>
          </label>
          <Button variant={onAir ? 'outline' : 'default'} onClick={p.onNew} data-testid="home-new">
            <Plus size={16} aria-hidden="true" />
            New event
            <Kbd>N</Kbd>
          </Button>
        </div>

        {mode !== 'off' && (
          <GettingStarted steps={steps} mode={mode} onHide={() => hideGuide(true)} />
        )}

        <div className="lhead">
          <Tabs value={prefs.tab} onValueChange={(t) => choose({ tab: t as HomeTab })}>
            <TabsList aria-label="Event lists">
              {TABS.map((t) => (
                <TabsTrigger key={t.id} value={t.id}>
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="lright">
            {mode === 'off' && guideHidden && currentStep(steps) !== null && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => hideGuide(false)}
                data-testid="guide-show"
              >
                Show the guide again
              </Button>
            )}
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="outline"
                    size="sm"
                    id="home-filter"
                    aria-pressed={prefs.filter !== 'all'}
                    data-testid="home-filter"
                  />
                }
              >
                <Funnel size={14} aria-hidden="true" />
                {FILTER_LABEL[prefs.filter]}
              </DropdownMenuTrigger>
              {menuOpen && (
                <DropdownMenuContent size="sm" aria-label="Filter events">
                  <DropdownMenuRadioGroup value={prefs.filter}>
                    {FILTERS.map((f) => (
                      <DropdownMenuRadioItem
                        key={f}
                        value={f}
                        mark="dot"
                        closeOnClick
                        onClick={() => choose({ filter: f })}
                      >
                        <span>{FILTER_ITEM[f]}</span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              )}
            </DropdownMenu>
            <ToggleGroup
              aria-label="View"
              value={prefs.layout}
              onValueChange={(v) => choose({ layout: v as HomePrefs['layout'] })}
              look="tight"
            >
              <ToggleGroupItem value="grid" aria-label="Grid view" title="Grid view" icon>
                <LayoutGrid size={16} aria-hidden="true" />
              </ToggleGroupItem>
              <ToggleGroupItem value="list" aria-label="List view" title="List view" icon>
                <List size={16} aria-hidden="true" />
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        </div>

        <div
          className={prefs.layout === 'list' ? 'evgrid list' : 'evgrid'}
          role="tabpanel"
          data-testid="home-grid"
        >
          {list.length === 0 ? (
            <div className="empty" data-testid="home-empty">
              <span className="empty-tile" aria-hidden="true">
                {q ? <Search size={20} /> : <LayoutGrid size={20} />}
              </span>
              <p>
                {!hasEvents
                  ? 'No events yet. Create one to add decks.'
                  : q
                    ? `No events match “${q}”.`
                    : prefs.tab === 'archive'
                      ? 'No archived events.'
                      : 'No events here.'}
              </p>
              <div className="row2">
                {hasEvents && (q || prefs.filter !== 'all') && (
                  <Button variant="outline" size="sm" onClick={clearAll}>
                    Clear search and filter
                  </Button>
                )}
                <Button variant={onAir ? 'outline' : 'default'} size="sm" onClick={p.onNew}>
                  New event
                </Button>
              </div>
            </div>
          ) : (
            list.map((ev) => {
              const s = sums.get(ev.id)
              const live = onAir && ev.id === p.airEvent
              const open = p.openIds.includes(ev.id)
              return (
                <div key={ev.id} className="evc">
                  <button
                    className="ev"
                    aria-label={`Open ${ev.name}`}
                    data-open={open}
                    data-live={live}
                    data-testid="home-card"
                    onClick={() => p.onOpen(ev.id)}
                  >
                    <div className="evp">
                      {s?.first ? (
                        <div className="pv">
                          <img
                            src={thumbUrl(s.first.deckId, s.first.file)}
                            alt=""
                            loading="lazy"
                            draggable={false}
                          />
                          <span className="n">
                            {s.hasWeb ? <Globe size={12} aria-hidden="true" /> : s.deckCount}
                          </span>
                        </div>
                      ) : (
                        <span className="none">
                          <Film size={32} aria-hidden="true" />
                        </span>
                      )}
                    </div>
                    <div className="evf">
                      <h3>
                        {live && <StatusTag kind={kind} variant="word" />}
                        <span className="en">{ev.name}</span>
                      </h3>
                      <p>{eventSubLine(ev, s, now)}</p>
                    </div>
                  </button>
                  <DropdownMenu
                    open={moreFor === ev.id}
                    onOpenChange={(o) => setMoreFor(o ? ev.id : null)}
                  >
                    <DropdownMenuTrigger
                      className="evmore"
                      aria-label={`More actions for ${ev.name}`}
                      title="More actions"
                      data-testid="home-more"
                    >
                      <Ellipsis size={20} strokeWidth={2.5} aria-hidden="true" />
                    </DropdownMenuTrigger>
                    {moreFor === ev.id && (
                      <DropdownMenuContent aria-label={`Actions for ${ev.name}`}>
                        <DropdownMenuItem onClick={() => p.onOpen(ev.id)}>Open</DropdownMenuItem>
                        {ev.archived ? (
                          <DropdownMenuItem
                            data-testid="home-unarchive"
                            onClick={() => p.onArchive(ev.id, false)}
                          >
                            Unarchive
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem
                            disabled={live}
                            note={live && 'On air. Take a slide of another event first.'}
                            noteBelow
                            data-testid="home-archive"
                            onClick={() => p.onArchive(ev.id, true)}
                          >
                            Archive
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    )}
                  </DropdownMenu>
                </div>
              )
            })
          )}
        </div>

        <p className="keys">
          Space, F, B and K are paused here and work again in the console. N and Esc work on this
          page.
        </p>
      </div>
    </section>
  )
}
