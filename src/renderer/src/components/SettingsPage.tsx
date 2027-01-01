import { useEffect, useState } from 'react'
import {
  HEADER_BUTTONS,
  type AudioSettings,
  type HeaderButtonId,
  type PptImportFormat,
  type PptPlayer
} from '../../../shared/settings'
import type { ReleaseNotesLine, UpdateStatus } from '../../../shared/update'
import { useAboutCards } from './AboutSection'
import { useAppearanceCards, useSingleKeyCard, type AppearanceProps } from './AppearanceSection'
import { useClickerCards } from './ClickerSection'
import { importFormatRow } from './ImportFormat'
import { ArrowLeft, ChevronRight, SearchLg } from './icons'
import { pptPlayerRow } from './PptPlayerChoice'
import { overlayOpen } from './settings-keys'
import { PARTS, type PartId, type SettingsCard, type SettingsPart } from './settings-parts'
import { searchSettings } from './settings-search'
import { useSoundCards } from './SoundSection'
import { EmptyState } from './ui-v2/application/empty-state/empty-state'
import { Button } from './ui-v2/base/buttons/button'
import { SwitchControl } from './ui-v2/bridgecast/settings-controls'
import { cx } from './ui-v2/cx'
import { SearchBar } from './ui-v2/patterns/search-bar'
import { SelectField } from './ui-v2/patterns/select-field'
import { SettingsRow } from './ui-v2/patterns/settings-row'
import { useMedia } from './use-media'
import type { OutputSettingsState } from './useOutputSettings'
import { WebAccountsSection, type WebAccountsSectionProps } from './WebAccountsSection'
import { useWebChromeCards } from './WebChromeSection'

interface Props extends AppearanceProps {
  /** The open part; App keeps it, so the gear opens the last one again. */
  part: PartId
  onPart(part: PartId): void
  /** Back to where the operator was. */
  onBack(): void
  out: OutputSettingsState
  audio: AudioSettings | null
  /** Updates and version: shows the first-run tour again. */
  onReplayTour(): void
  /** Only given on Linux (LibreOffice engine). */
  importFormat?: { value: PptImportFormat; onChange(v: PptImportFormat): void }
  /** Only given by the Tauri app (Electron has no player). `running` is what runs since start. */
  pptPlayer?: { value: PptPlayer; running: PptPlayer; onChange(v: PptPlayer): void }
  /** Only given by the Tauri app on Windows (named WebView2 website accounts). */
  webAccounts?: WebAccountsSectionProps
  /** Live update state, owned by App and passed down. */
  update: UpdateStatus
  /** Plain release-note lines of the announced version. */
  updateNotes: ReleaseNotesLine[]
}

const HEADER_NAMES: Record<HeaderButtonId, string> = {
  clicker: 'Clicker',
  hdmi: 'HDMI',
  omt: 'OMT',
  ndi: 'NDI',
  sound: 'Sound',
  canvas: 'Canvas'
}

/** Which of the console's header buttons show. Saved in settings.json. */
function headerButtonsCard(out: OutputSettingsState): SettingsCard {
  return {
    rows: HEADER_BUTTONS.map((id) => ({
      id: `header-${id}`,
      title: HEADER_NAMES[id],
      control: (
        <SwitchControl
          labelledBy={`set-header-${id}`}
          checked={!out.headerHidden.includes(id)}
          onChange={(on) =>
            out.setHeaderHidden(
              HEADER_BUTTONS.filter((x) => (x === id ? !on : out.headerHidden.includes(x)))
            )
          }
          testId={`header-button-${id}`}
        />
      )
    }))
  }
}

/** A mouse press does not leave the focus in one of these: arrows would belong to it. */
const RELEASES = '[data-settings-menu], [role=radiogroup], [role=tablist], [data-slot=select-trigger]'

/**
 * After a mouse press the side menu, the choices and the lists give up the focus, as dock tabs do
 * (`release` in operator-windows.ts): a clicker that sends arrows steps the show.
 */
function useMouseRelease(): void {
  useEffect(() => {
    // A list that closes after a mouse press gives the focus back to its button, later.
    let byMouse = false
    const release = (): void => {
      const el = document.activeElement as HTMLElement | null
      if (el?.closest(RELEASES)) el.blur()
    }
    // Capture: a press handler may stop the event. The release waits until the press is done.
    const onUp = (e: PointerEvent): void => {
      if (e.pointerType !== 'mouse') return
      byMouse = overlayOpen(document)
      window.setTimeout(release)
    }
    const onFocus = (e: FocusEvent): void => {
      if (!byMouse || !(e.target as Element).closest('[data-slot=select-trigger]')) return
      byMouse = false
      window.setTimeout(release)
    }
    const onKey = (): void => {
      byMouse = false
    }
    document.addEventListener('pointerup', onUp, true)
    document.addEventListener('focusin', onFocus)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerup', onUp, true)
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [])
}

/** Up and down move through the side menu. */
function moveInMenu(e: React.KeyboardEvent<HTMLDivElement>): void {
  const dir = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
  if (!dir) return
  e.preventDefault()
  const all = [...e.currentTarget.querySelectorAll('button')]
  all[(all.indexOf(e.target as HTMLButtonElement) + dir + all.length) % all.length].focus()
}

function Cards({ cards }: { cards: SettingsCard[] }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      {cards.map((card, i) => (
        <div key={card.testId ?? i} data-testid={card.testId}>
          {card.rows.length > 0 && (
            <div className="rounded-xl border border-solid border-secondary bg-(--bc-card) px-5 shadow-xs">
              {card.rows.map((row) => (
                <div
                  key={row.id}
                  className="border-0 border-t border-solid border-secondary py-4 first:border-t-0"
                >
                  <div className="flex min-h-9 items-center gap-4">
                    {row.lead}
                    <SettingsRow
                      className="min-w-0 flex-1 gap-6"
                      label={<span id={`set-${row.id}`}>{row.label ?? row.title}</span>}
                      description={
                        (row.description || row.status) && (
                          <>
                            {row.description}
                            {row.status && (
                              <span className="mt-0.5 block font-medium text-secondary">
                                {row.status}
                              </span>
                            )}
                          </>
                        )
                      }
                    >
                      {row.control}
                    </SettingsRow>
                  </div>
                  {row.below}
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-col gap-2 px-5 pt-3 text-sm text-tertiary empty:hidden">
            {card.note}
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * Settings, a page under the header (F-039): the parts at the left with a search, the open part's
 * cards at the right. Below 1024 px a select stands for the side menu.
 */
export function SettingsPage(p: Props): React.JSX.Element {
  const [query, setQuery] = useState('')
  const narrow = useMedia('(max-width: 1023px)')
  useMouseRelease()

  const appearance = useAppearanceCards(p)
  const singleKeys = useSingleKeyCard()
  const clicker = useClickerCards()
  const sound = useSoundCards(p.audio)
  const webPages = useWebChromeCards()
  const about = useAboutCards(p)
  const files: SettingsCard[] = []
  if (p.pptPlayer) files.push({ testId: 'settings-ppt', rows: [pptPlayerRow(p.pptPlayer)] })
  if (p.importFormat) {
    files.push({ testId: 'settings-import', rows: [importFormatRow(p.importFormat)] })
  }
  const accounts: SettingsCard[] = p.webAccounts
    ? [
        {
          testId: 'settings-web-accounts',
          rows: [
            {
              id: 'account',
              title: 'Account',
              description:
                p.webAccounts.accounts.length === 0
                  ? 'No account yet. Web pages you add open logged in with your account.'
                  : 'Web pages you add open logged in with the account in use.',
              control: <WebAccountsSection {...p.webAccounts} />
            }
          ]
        }
      ]
    : []
  const cards: Record<PartId, SettingsCard[]> = {
    appearance,
    header: [headerButtonsCard(p.out)],
    shortcuts: [singleKeys, ...clicker],
    sound,
    powerpoint: files,
    'web-pages': webPages,
    accounts,
    about
  }
  // A part this computer does not have has no card, and is left out.
  const parts: SettingsPart[] = PARTS.flatMap((x) =>
    cards[x.id].length ? [{ ...x, cards: cards[x.id] }] : []
  )
  const open = parts.find((x) => x.id === p.part) ?? parts[0]
  const searching = query.trim() !== ''
  const found = searching ? searchSettings(parts, query) : []

  // Escape clears the search first. An open list or dialog takes its own Escape before this.
  const { onBack } = p
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || overlayOpen(document)) return
      if (query) setQuery('')
      else onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [query, onBack])

  const choose = (part: PartId): void => {
    setQuery('')
    p.onPart(part)
  }

  const back = (
    <button
      type="button"
      className="flex h-9 flex-none cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 text-sm font-semibold text-tertiary hover:bg-secondary_hover hover:text-tertiary_hover"
      data-testid="settings-back"
      onClick={onBack}
    >
      <ArrowLeft className="size-5" aria-hidden="true" />
      Back to app
    </button>
  )
  const search = (
    <SearchBar
      aria-label="Search settings"
      placeholder="Search settings"
      value={query}
      onChange={setQuery}
      data-testid="settings-search"
    />
  )

  return (
    <div
      className={cx(
        'absolute inset-x-0 top-13 bottom-0 z-5 flex bg-(--bc-page) text-primary',
        narrow && 'flex-col'
      )}
      data-testid="settings-page"
    >
      {narrow ? (
        <div className="grid flex-none grid-cols-[auto_1fr_1fr] items-center gap-3 border-0 border-b border-solid border-secondary bg-bg-primary px-6 py-3">
          {back}
          <SelectField
            aria-label="Settings part"
            size="md"
            icon={open.icon}
            value={open.id}
            options={parts.map((x) => ({ value: x.id, label: x.title }))}
            onValueChange={(v) => choose(v as PartId)}
            data-testid="settings-part"
          />
          {search}
        </div>
      ) : (
        <div className="flex w-65 flex-none flex-col items-stretch overflow-y-auto border-0 border-r border-solid border-secondary bg-bg-primary p-3">
          {back}
          <div className="mt-2 mb-1">{search}</div>
          <nav aria-label="Settings" data-settings-menu="" onKeyDown={moveInMenu}>
            {[...new Set(parts.map((x) => x.group))].map((group) => (
              <div key={group} className="flex flex-col gap-0.5">
                <span className="px-2.5 pt-4 pb-1 text-xs font-semibold text-tertiary">
                  {group}
                </span>
                {parts
                  .filter((x) => x.group === group)
                  .map(({ id, title, icon: Icon }) => {
                    const on = !searching && id === open.id
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-current={on ? 'page' : undefined}
                        data-testid={`settings-nav-${id}`}
                        onClick={() => choose(id)}
                        className={cx(
                          'relative flex h-9 flex-none cursor-pointer items-center gap-2 rounded-lg border-0 px-2.5 text-left text-sm',
                          on
                            ? 'bg-quaternary font-semibold text-primary'
                            : 'bg-transparent font-medium text-secondary hover:bg-secondary_hover'
                        )}
                      >
                        {on && (
                          <span
                            className="absolute top-1/2 left-0 h-4 w-0.75 -translate-y-1/2 rounded-full bg-fg-brand-primary"
                            aria-hidden="true"
                          />
                        )}
                        <Icon
                          className={cx(
                            'size-5 flex-none',
                            on ? 'text-fg-brand-primary' : 'text-fg-tertiary'
                          )}
                          aria-hidden="true"
                        />
                        {title}
                      </button>
                    )
                  })}
              </div>
            ))}
          </nav>
        </div>
      )}
      {/* The key: another part starts at its top. */}
      <div
        key={searching ? 'search' : open.id}
        className={cx('min-h-0 min-w-0 flex-1 overflow-y-auto px-6 pb-16', narrow ? 'pt-6' : 'pt-8')}
        data-testid="settings-body"
      >
        <div className="mx-auto flex w-full max-w-180 flex-col">
          {!searching && (
            <>
              <h1 className="m-0 mb-4 px-5 text-xl font-semibold text-primary">{open.title}</h1>
              <Cards cards={open.cards} />
            </>
          )}
          {searching && (
            <div className="flex flex-col gap-6">
              {found.map((part) => (
                <section key={part.id} aria-label={part.title}>
                  <button
                    type="button"
                    className="mb-2 ml-3 flex cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent px-2 py-1 text-sm font-semibold text-primary hover:bg-secondary_hover"
                    onClick={() => choose(part.id)}
                  >
                    {part.title}
                    <ChevronRight className="size-4 text-fg-quaternary" aria-hidden="true" />
                  </button>
                  <Cards cards={part.cards} />
                </section>
              ))}
            </div>
          )}
          {/* No EmptyState.Header or Content: they are `header` and `main`, which app.css styles. */}
          {searching && found.length === 0 && (
            <EmptyState size="sm" className="pt-24">
              <EmptyState.FeaturedIcon color="gray" theme="modern" icon={SearchLg} />
              <EmptyState.Title className="mt-4 mb-6 text-lg">No settings match</EmptyState.Title>
              <EmptyState.Footer>
                <Button size="sm" color="secondary" onPress={() => setQuery('')}>
                  Clear search
                </Button>
              </EmptyState.Footer>
            </EmptyState>
          )}
        </div>
      </div>
    </div>
  )
}
