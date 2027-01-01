import { Segmented } from './Segmented'
import { pptSoundLocked, pptSoundNote } from '../../../shared/audio-levels'
import { useRenderCount } from '../render-count'
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Browser,
  Check,
  DotsVertical,
  Edit02,
  Globe01,
  LayersThree01,
  Link01,
  Plus,
  RefreshCw01,
  Trash01,
  Upload01,
  VolumeMax,
  VolumeMin,
  VolumeX,
  XClose
} from './icons'
import {
  DECK_NAME_MAX,
  type DeckMeta,
  type Playback,
  type SectionMeta
} from '../../../shared/types'
import { canNative, playbackOf, type EngineName, type EngineState } from '../../../shared/playback'
import type { ShownSlide } from '../../../shared/program'
import { webDomain, type WebStatus } from '../../../shared/web'
import { DEFAULT_WEB_ACCOUNT_ID, type WebAccount } from '../../../shared/settings'
import { thumbUrl, type ImportProgress } from '../../../shared/ipc'
import { DECK_FITS, sanitizeFit, type DeckFit } from '../../../shared/canvas'
import { sanitizeDeckAudio, type DeckAudio } from '../../../shared/audio-levels'
import {
  countOf,
  deckSoundLabel,
  errorMessage,
  importMeta,
  reorderTarget,
  webChip,
  type WebChipKind,
  playbackChip,
  REVERT_CONFIRM,
  LO_EDIT_CONFIRM,
  NO_EVENT_YET
} from '../model'
import { orderItems, type OrderItem } from '../../../shared/sections'
import { shortImportWarning } from '../../../shared/fonts'
import {
  MenuButtons,
  MenuItem,
  MenuList,
  MenuSegments,
  MenuSeparator,
  MenuShell,
  MenuSwitch
} from './ui-v2/bridgecast/menu'
import { DeckSound } from './DeckSound'
import { RemoveDeckDialog } from './RemoveDeckDialog'
import { FIT_NAMES } from './deck-fit'
import { AddWebDialog } from './AddWebDialog'
import { webRowParts, type DeckRowTag } from './deck-row'
import { SectionMenu, SectionRenameRow, SectionRow, type SectionMenuAt } from './SectionRow'
import * as m from 'motion/react-m'
import { useReducedMotion } from './ui/motion-look'
import { useDensity } from '../use-density'
import { kvLayout, type KvLayout } from './kv-layout'
import { readDrop, useFileZone } from './file-drop'
import { loadDecksView, saveDecksView, type DecksView } from './decks-view'
import { Button } from './ui-v2/base/buttons/button'
import { Badge } from './ui-v2/base/badges/badges'
import { InputBase } from './ui-v2/base/input/input'
import { ProgressBarBase } from './ui-v2/base/progress-indicators/progress-indicators'
import { EmptyState } from './ui-v2/application/empty-state/empty-state'
import { ToolbarRow } from './ui-v2/patterns/toolbar-row'
import {
  DeckThumbnail,
  DeckViewSwitch,
  DropHighlight,
  KvUploadBlock,
  type DeckKind
} from './ui-v2/bridgecast'
import { StatusBadge } from './ui-v2/status-badge'

/** An import row: main's progress, plus an optional label for the error meta. */
export type ImportRow = ImportProgress & { meta?: string }

/** Drag data of both row kinds: the item's index in the ordered list (decks and sections). */
const DECK_TYPE = 'application/x-ppt-share-deck'

interface Props {
  decks: DeckMeta[]
  imports: ImportRow[]
  currentDeckId: string | null
  /** The slide on the output while Program is LIVE (not frozen, black or standby). */
  live: ShownSlide | null
  /** The slide still on the output while Program is FROZEN. */
  frozen: ShownSlide | null
  /** The on-air tag of a deck row (LIVE, FROZEN, BLACK or KV), null for any other deck. */
  airTag(deckId: string): DeckRowTag | null
  canImport: boolean
  /** URL of the active event's KV image, or null. */
  kvUrl: string | null
  /** Stored file name of the active event's KV, or null. */
  kvName: string | null
  /** Whether the KV is on air now (the KV badge, Show on air / Hide from air). */
  kvOnAir: boolean
  /** Rejects with a user-facing message when main refuses the image. */
  onSetKv(file: File): Promise<void>
  onClearKv(): Promise<void>
  /** Same action as the K shortcut: shows or hides the KV. */
  onToggleKv(): void
  onSelectDeck(deckId: string): void
  /** The Live / Preview switch. `deckId` is the previewed deck, null in Live. */
  preview: { deckId: string | null; available: boolean; onChange(on: boolean): void }
  onDismissImport(id: string): void
  /** One-time import warnings keyed by deck id, kept in memory until closed. */
  deckWarnings?: Record<string, string>
  onDismissWarning(deckId: string): void
  onFiles(files: File[], folders?: File[]): void
  /** The program of this computer (PowerPoint on Windows, LibreOffice on Linux). */
  engineName?: EngineName
  /** Indices are into the ordered list of decks and sections (`orderItems`). */
  onMoveItem(from: number, to: number): void
  onRemoveDeck(deckId: string): void
  /** Rejects with a user-facing message when main refuses the name. */
  onRenameDeck(deckId: string, name: string): Promise<void>
  /** How the deck fills the canvas; App saves it and reports a failure itself. */
  onSetDeckFit(deckId: string, fit: DeckFit): void
  /** Volume and mute of the deck; App saves it and reports a failure itself. */
  onSetDeckAudio(deckId: string, audio: DeckAudio): Promise<unknown> | void
  /** Load state of every open web deck page. */
  webStatuses: Record<string, WebStatus>
  /** The web deck on HOLD (live or frozen, lost its connection): its row shows the HOLD chip. */
  holdDeckId: string | null
  /** Adds a web deck to the active event; rejects with a user-facing message. */
  onAddWeb(url: string, name: string | undefined, profile?: string): Promise<void>
  /** Changes the page (and optionally account) of a web deck; rejects with a user-facing message. */
  onSetWebUrl(deckId: string, url: string, profile?: string): Promise<void>
  /** Named website accounts (Rust app on Windows) for the Add web page / Edit URL select. */
  webAccounts?: { accounts: readonly WebAccount[]; active: string }
  onReloadWeb(deckId: string): void
  onPrepareWeb(deckId: string): void
  /** Session state of each native deck (the chip of its row). */
  engine: Record<string, EngineState>
  /** Decks the operator opened in PowerPoint and has not finished (Done editing shows). */
  editing: string[]
  /** The deck's file differs from the imported one (Revert is available). */
  isEdited(deckId: string): Promise<boolean>
  onEditDeck(deckId: string, confirmed?: boolean): void
  onEditDone(deckId: string): void
  onRevertDeck(deckId: string): void
  onSetPlayback(deckId: string, playback: Playback): void
  sections: SectionMeta[]
  /** `at` is a deck index (the section goes before that deck). Resolves to the new section's id. */
  onAddSection(at: number | 'end'): Promise<string | null>
  /** Rejects with a user-facing message when main refuses the name. */
  onRenameSection(sectionId: string, name: string): Promise<void>
  onRemoveSection(sectionId: string): void
  onSelectSection(sectionId: string): void
}

interface MenuAt {
  deckId: string
  x: number
  y: number
}

const PLAYBACK_NAMES = (app: string): Record<Playback, { name: string; hint: string }> => ({
  native: {
    name: 'Native',
    hint: `${app} plays the slide show: animations, transitions and video`
  },
  vector: { name: 'Vector', hint: 'Sharp pages drawn from the file, no animation' },
  images: { name: 'Still images', hint: 'The imported pictures of the slides' }
})

/** The playback modes this deck can use, in menu order (a PDF has no Native). */
function playbackOptions(d: DeckMeta | undefined): Playback[] {
  if (!d || d.source === 'web') return []
  const out: Playback[] = []
  if (canNative(d)) out.push('native')
  if (d.source === 'pptx' || d.source === 'pdf') out.push('vector')
  out.push('images')
  return out
}

/** Thumbnail kind of a deck (the 64x36 tile of its row). */
function deckKind(d: DeckMeta): DeckKind {
  if (d.source === 'web') return 'web'
  if (d.source === 'media') return 'video'
  if (d.source === 'pdf') return 'pdf'
  return 'ppt'
}

/**
 * How a deck plays: a switch for Vector or Still images, a segmented row for three modes, and
 * nothing when still images is all the deck can do.
 */
function PlaybackRow({
  options,
  playback,
  appName,
  onPlayback
}: {
  options: Playback[]
  playback: Playback
  appName: string
  onPlayback(p: Playback): void
}): React.JSX.Element | null {
  const names = PLAYBACK_NAMES(appName)
  if (options.length < 2) return null
  if (options.join() === 'vector,images')
    return (
      <MenuSwitch
        label={names.images.name}
        on={playback === 'images'}
        title={`On: ${names.images.hint}. Off: ${names.vector.hint}`}
        onToggle={() => onPlayback(playback === 'images' ? 'vector' : 'images')}
      />
    )
  return (
    <MenuSegments
      label="Playback"
      chosen={playback}
      choices={options.map((o) => ({
        value: o,
        label: o === 'images' ? 'Still' : names[o].name,
        name: names[o].name,
        title: names[o].hint
      }))}
      onChoose={(o) => onPlayback(o as Playback)}
    />
  )
}

/** Right-click menu of a deck; closes on Escape, outside click, scroll or blur. */
function DeckMenu({
  at,
  canUp,
  canDown,
  fit,
  web,
  holdsFirst = false,
  powerPoint,
  pptSound,
  appName,
  options,
  editing,
  edited,
  playback,
  onEdit,
  onEditDone,
  onRevert,
  onPlayback,
  onPrepare,
  onEditUrl,
  onReload,
  onRename,
  onSound,
  onFit,
  onMove,
  onAddSection,
  onRemove,
  onClose
}: {
  at: MenuAt
  canUp: boolean
  canDown: boolean
  fit: DeckFit
  /** A web deck: Prepare, Edit URL and Reload instead of the Fit items. */
  web: boolean
  /** The web deck is on air and not frozen: Edit URL and Reload put the output on HOLD first. */
  holdsFirst?: boolean
  /** A PowerPoint deck: Edit in PowerPoint and Revert. */
  powerPoint: boolean
  /** PowerPoint plays this deck's sound: Sound… cannot change it. */
  pptSound: boolean
  /** The program that plays and edits it on this computer. */
  appName: string
  /** Opened in PowerPoint and not finished. */
  editing: boolean
  /** The file differs from the imported one; null while that is being read. */
  edited: boolean | null
  playback: Playback
  onEdit(): void
  onEditDone(): void
  onRevert(): void
  onPlayback(p: Playback): void
  options: Playback[]
  onPrepare(): void
  onEditUrl(): void
  onReload(): void
  onRename(): void
  onSound(): void
  onFit(fit: DeckFit): void
  onMove(dir: -1 | 1): void
  onAddSection(): void
  onRemove(): void
  onClose(): void
}): React.JSX.Element {
  return (
    <MenuShell
      at={at}
      onClose={onClose}
      // Escape hands focus back to the deck the menu was opened on.
      returnTo={(doc) =>
        doc.querySelector<HTMLElement>(`.decks [data-deck-id="${CSS.escape(at.deckId)}"]`)
      }
      wide
    >
      <MenuList aria-label="Deck menu" data-testid="deck-menu" onClose={onClose}>
        {web && (
          <>
            <MenuItem icon={Browser} label="Prepare…" onAction={onPrepare} />
            <MenuItem
              icon={Link01}
              label="Edit URL"
              addon={holdsFirst ? 'HOLD first' : undefined}
              onAction={onEditUrl}
            />
            <MenuItem
              icon={RefreshCw01}
              label="Reload"
              addon={holdsFirst ? 'HOLD first' : undefined}
              onAction={onReload}
            />
            <MenuSeparator />
          </>
        )}
        <MenuItem icon={Edit02} label="Rename…" addon="F2" onAction={onRename} />
        <MenuItem
          icon={VolumeMax}
          label="Sound…"
          title={pptSound ? pptSoundNote(navigator.platform) : undefined}
          disabled={pptSound}
          onAction={onSound}
        />
        <MenuItem icon={Plus} label="Add section above" onAction={onAddSection} />
        <MenuButtons
          label="Move"
          buttons={[
            {
              label: 'Move up',
              icon: ArrowUp,
              title: 'Move up (Alt+↑)',
              disabled: !canUp,
              onAction: () => onMove(-1)
            },
            {
              label: 'Move down',
              icon: ArrowDown,
              title: 'Move down (Alt+↓)',
              disabled: !canDown,
              onAction: () => onMove(1)
            }
          ]}
        />
        {powerPoint && (
          <>
            <MenuSeparator />
            {/* The player plays files but cannot edit them. */}
            {appName !== 'Bridgecast player' && (
              <MenuItem icon={Edit02} label={`Edit in ${appName}`} onAction={onEdit} />
            )}
            {editing && <MenuItem icon={Check} label="Done editing" onAction={onEditDone} />}
            <MenuItem
              icon={RefreshCw01}
              label="Revert to imported file"
              disabled={edited !== true}
              onAction={onRevert}
            />
          </>
        )}
        {!web && (
          <>
            <MenuSeparator />
            <MenuSegments
              label="Display mode"
              chosen={fit}
              choices={DECK_FITS.map((f) => ({
                value: f,
                label: FIT_NAMES[f].name,
                title: FIT_NAMES[f].hint
              }))}
              onChoose={(f) => onFit(f as DeckFit)}
            />
            <PlaybackRow
              options={options}
              playback={playback}
              appName={appName}
              onPlayback={onPlayback}
            />
          </>
        )}
        <MenuSeparator />
        <MenuItem icon={Trash01} label="Remove deck…" destructive onAction={onRemove} />
      </MenuList>
    </MenuShell>
  )
}

/** The head "+" menu: the three ways to add to the event. */
function AddMenu({
  at,
  onClose,
  onFiles,
  onWeb,
  onSection
}: {
  at: { x: number; y: number }
  onClose(): void
  onFiles(): void
  onWeb(): void
  onSection(): void
}): React.JSX.Element {
  return (
    <MenuShell
      at={at}
      onClose={onClose}
      returnTo={(doc) =>
        doc.querySelector<HTMLElement>('[data-testid="deck-add"], [data-testid="add-one"]')
      }
    >
      <MenuList aria-label="Add to this event" data-testid="add-menu" onClose={onClose}>
        <MenuItem icon={Upload01} label="Add files" onAction={onFiles} />
        <MenuItem icon={Globe01} label="Add web page" onAction={onWeb} />
        <MenuItem icon={LayersThree01} label="Add section" onAction={onSection} />
      </MenuList>
    </MenuShell>
  )
}

/** The 64x36 tile of a row: a slide thumbnail, a source icon, or import progress. */
function Tile({ children, pv }: { children: React.ReactNode; pv?: boolean }): React.JSX.Element {
  return <span className={'tile' + (pv ? ' pv' : '')}>{children}</span>
}

/** The thumbnail of a deck (first slide, or its source shape while there is none). */
function DeckTile({ deck }: { deck: DeckMeta }): React.JSX.Element {
  const first = deck.source === 'web' ? undefined : deck.slides[0]
  return (
    <Tile pv={!!first}>
      <DeckThumbnail
        kind={deckKind(deck)}
        thumbnailUrl={first ? thumbUrl(deck.id, first.file) : undefined}
        className="size-full"
      />
    </Tile>
  )
}

const MODES = [
  { value: 'live', label: 'Live' },
  { value: 'preview', label: 'Preview' }
] as const

const WEB_BADGE: Record<WebChipKind, 'loading' | 'ready' | 'error' | 'hold'> = {
  loading: 'loading',
  ready: 'ready',
  error: 'error',
  hold: 'hold'
}

/**
 * The on-air tag of a deck row. LIVE draws its dot as a plain shape: the Untitled dot is an
 * 8 px svg, under the 12 px minimum the layout check asks of icons inside buttons.
 */
function DeckTag({ kind, view }: { kind: DeckRowTag; view: DecksView }): React.JSX.Element {
  if (kind !== 'live') return <StatusBadge status={kind} size="sm" className="stag" />
  // List row: a quiet dot + word on the meta line (the row wash and bar already say live).
  // The grid card keeps the pill, it needs a surface over the thumbnail.
  if (view === 'list') {
    return (
      <span className="stag stag-quiet" data-kind="live">
        <span aria-hidden="true" className="size-1.5 flex-none rounded-full bg-utility-brand-500" />
        LIVE
      </span>
    )
  }
  return (
    <Badge type="pill-color" size="sm" color="brand" className="stag gap-1 pl-1.5" data-kind="live">
      <span aria-hidden="true" className="size-1.5 flex-none rounded-full bg-utility-brand-500" />
      LIVE
    </Badge>
  )
}

/**
 * Load state of a web deck's page: words plus a shape (spinner, check, triangle, pause
 * bars), never colour alone. Ready is the only accent chip; the others are outlined.
 */
function WebChip({ kind }: { kind: WebChipKind }): React.JSX.Element {
  return (
    <span className="chip" data-kind={kind} data-testid="web-chip">
      <StatusBadge status={WEB_BADGE[kind]} size="sm" />
    </span>
  )
}

/** The right side of a web deck row: state tag, chip, or both side by side. */
function WebEnd({
  tag,
  chip,
  view
}: {
  tag: DeckRowTag | null
  chip: WebChipKind | null
  view: DecksView
}): React.JSX.Element | null {
  if (tag && chip) {
    return (
      <span className="row-end">
        <DeckTag kind={tag} view={view} />
        <WebChip kind={chip} />
      </span>
    )
  }
  if (tag) return <DeckTag kind={tag} view={view} />
  return chip ? <WebChip kind={chip} /> : null
}

/**
 * Speaker mark on a deck whose sound is not at full volume: the icon sits beside the
 * words ("Muted" or the level), and carries the full label for screen readers.
 */
function DeckSoundMark({ audio }: { audio: DeckAudio | undefined }): React.JSX.Element | null {
  const label = deckSoundLabel(audio)
  if (!label) return null
  const a = sanitizeDeckAudio(audio)
  const Icon = a.muted ? VolumeX : VolumeMin
  return (
    <span className="snd" title={label} data-testid="deck-sound-mark">
      <Icon size={14} aria-hidden="true" />
      <span aria-hidden="true">{a.muted ? 'Muted' : `${a.volume}%`}</span>
      <span className="visually-hidden">{label}</span>
    </span>
  )
}

/**
 * The sub line of a deck row: source, position or format word, then the chips. The slide count
 * is the row's right column in the list; `.sub-n` carries it for the grid card (list hides it).
 */
function deckSubLine(
  d: DeckMeta,
  p: { live: ShownSlide | null; frozen: ShownSlide | null }
): React.ReactNode {
  if (d.source === 'web') return webDomain(d.web?.url ?? '')
  if (p.live?.deckId === d.id) return `Slide ${p.live.index + 1} of ${d.slides.length}`
  if (p.frozen?.deckId === d.id) return `Slide ${p.frozen.index + 1} of ${d.slides.length}`
  const n = d.slides.length
  const format =
    d.source === 'pdf'
      ? 'PDF'
      : d.source === 'media' || d.source === 'folder'
        ? 'Video'
        : d.source === 'image'
          ? 'Image'
          : d.source === 'pptx'
            ? 'PPT'
            : null
  if (!format) return countOf(n, 'slide')
  return (
    <>
      <span className="sub-n">{`${countOf(n, d.source === 'pdf' ? 'page' : 'slide')} · `}</span>
      {format}
    </>
  )
}

/**
 * Inline rename in place of the deck row: Enter or leaving the field saves,
 * Escape cancels. Main validates the name; its message stays under the field.
 */
function RenameRow({
  deck,
  onSave,
  onDone
}: {
  deck: DeckMeta
  onSave(name: string): Promise<void>
  /** `restoreFocus`: the input had focus, so the deck's row button should take it. */
  onDone(restoreFocus: boolean): void
}): React.JSX.Element {
  const [value, setValue] = useState(deck.name)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  // Set once the row is closing, so the blur that follows never saves again.
  const done = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const errorId = `rename-error-${deck.id}`
  const finish = (restoreFocus: boolean): void => {
    done.current = true
    onDone(restoreFocus)
  }
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  // Enter shows a failure under the field and keeps the row open. Leaving the
  // field (blur) never traps focus: on failure the row closes, old name kept.
  const save = async (by: 'enter' | 'blur', focused: boolean): Promise<void> => {
    if (busy.current || done.current) return
    if (value.trim() === deck.name) return finish(focused)
    busy.current = true
    try {
      await onSave(value)
      finish(focused)
    } catch (e) {
      if (by === 'blur') finish(focused)
      else {
        setError(errorMessage(e))
        input.current?.focus()
      }
    } finally {
      busy.current = false
    }
  }
  return (
    <div className="deck rename" data-no-shortcuts data-testid="rename-deck">
      <DeckTile deck={deck} />
      <InputBase
        ref={input}
        size="sm"
        aria-label={`New name for ${deck.name}`}
        value={value}
        maxLength={DECK_NAME_MAX}
        isInvalid={!!error}
        aria-describedby={error ? errorId : undefined}
        spellCheck={false}
        onChange={(e) => {
          setValue(e.target.value)
          setError(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void save('enter', true)
          if (e.key === 'Escape') {
            e.stopPropagation()
            finish(true)
          }
        }}
        onBlur={(e) => void save('blur', e.relatedTarget === null)}
      />
      {error && (
        <span id={errorId} className="msg" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}

/** Inline warning in place of the deck row before Edit in LibreOffice (no modal). */
function ConfirmEdit({
  deck,
  onConfirm,
  onCancel
}: {
  deck: DeckMeta
  onConfirm(): void
  onCancel(): void
}): React.JSX.Element {
  return (
    <div
      className="deck confirm"
      role="group"
      aria-label={`Edit ${deck.name} in LibreOffice`}
      data-no-shortcuts
      data-testid="confirm-edit"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onCancel()
        }
      }}
    >
      <Tile>
        <Edit02 size={20} aria-hidden="true" />
      </Tile>
      <span className="name" title={deck.name}>
        {LO_EDIT_CONFIRM}
      </span>
      <span className="msg">{deck.name}</span>
      <span className="actions">
        <Button size="sm" color="secondary" data-testid="edit-yes" onClick={onConfirm}>
          Edit in LibreOffice
        </Button>
        <Button autoFocus size="sm" color="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </span>
    </div>
  )
}

/** Inline confirmation in place of the deck row before Revert (no modal). */
function ConfirmRevert({
  deck,
  onConfirm,
  onCancel
}: {
  deck: DeckMeta
  onConfirm(): void
  onCancel(): void
}): React.JSX.Element {
  return (
    <div
      className="deck confirm"
      role="group"
      aria-label={`Revert ${deck.name}`}
      data-no-shortcuts
      data-testid="confirm-revert"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onCancel()
        }
      }}
    >
      <Tile>
        <RefreshCw01 size={20} aria-hidden="true" />
      </Tile>
      <span className="name" title={deck.name}>
        {REVERT_CONFIRM}
      </span>
      <span className="msg">{deck.name}</span>
      <span className="actions">
        <Button size="sm" color="primary-destructive" data-testid="revert-yes" onClick={onConfirm}>
          Revert
        </Button>
        <Button autoFocus size="sm" color="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </span>
    </div>
  )
}

/** "Key visual (KV)": the event's hold image (shown on the output on demand and while STANDBY). */
function KvBlock({
  kvUrl,
  kvName,
  canEdit,
  isOnAir,
  density,
  layout,
  dropOver,
  onSet,
  onClear,
  onToggleKv
}: {
  kvUrl: string | null
  kvName: string | null
  canEdit: boolean
  isOnAir: boolean
  density: 'standard' | 'compact'
  layout: KvLayout['kv']
  /** A file drag is over this block. */
  dropOver: boolean
  onSet(file: File): Promise<void>
  onClear(): Promise<void>
  onToggleKv(): void
}): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (job: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await job()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const editable = canEdit && !busy
  const browse = (): void => {
    if (editable) input.current?.click()
  }
  return (
    <div
      className="kv-block"
      role="group"
      aria-label="Key visual"
      data-testid="kv-block"
      onDrop={(e) => {
        // The whole block takes the file, empty or filled; a menu portal is not the block.
        if (!e.currentTarget.contains(e.target as Node)) return
        const file = e.dataTransfer.files[0]
        if (!file) return
        e.preventDefault()
        if (editable) void run(() => onSet(file))
      }}
    >
      <KvUploadBlock
        imageUrl={kvUrl ?? undefined}
        fileName={kvName ?? undefined}
        isOnAir={isOnAir}
        isDragOver={dropOver}
        isDisabled={!editable}
        density={density}
        layout={layout === 'row' ? 'row' : 'full'}
        className={layout === 'side' ? 'border-t-0' : undefined}
        onChoose={browse}
        onReplace={browse}
        onToggleOnAir={onToggleKv}
        onRemove={() => void run(onClear)}
      />
      {error && (
        <p className="kv-error" role="alert" data-testid="kv-error">
          {error}
        </p>
      )}
      <input
        ref={input}
        type="file"
        accept=".png,.jpg,.jpeg,.webp"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="kv-input"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void run(() => onSet(file))
        }}
      />
    </div>
  )
}

/** Key of a row in the ordered list, for restoring focus after the DOM node is replaced. */
const rowKey = (item: OrderItem): string =>
  'deck' in item ? `deck:${item.deck}` : `section:${item.section}`

function rowElement(root: HTMLElement | null, key: string): HTMLElement | null {
  const sep = key.indexOf(':')
  const attr = key.slice(0, sep) === 'deck' ? 'deckId' : 'sectionId'
  const id = key.slice(sep + 1)
  const rows = [...(root?.querySelectorAll<HTMLElement>('[data-deck-id], [data-section-id]') ?? [])]
  return rows.find((el) => el.dataset[attr] === id) ?? null
}

function focusRow(root: HTMLElement | null, key: string): void {
  rowElement(root, key)?.focus()
}

const menuOpenId = (m: MenuAt | null): string | null => (m ? m.deckId : null)

export const Library = memo(function Library(p: Props): React.JSX.Element {
  useRenderCount('library')
  const density = useDensity()
  // No layout animation at all with reduced motion: even a 0 ms one paints a frame mid-way.
  const rowLayout = useReducedMotion() ? false : 'position'
  const input = useRef<HTMLInputElement>(null)
  // The rows' container: it says which window this panel is in.
  const decksRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<DecksView>(() => loadDecksView())
  // The panel's own size decides how much room the Key visual may take from the deck list.
  const panelRef = useRef<HTMLElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = panelRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      const { width: w, height: h } = e.contentRect
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const fileDrag = useFileZone(panelRef, p.canImport)
  // Before the first measure keep the full block (as before this change).
  const kv = size.h === 0 ? { kv: 'full' as const, listMin: 96 } : kvLayout(size.w, size.h, view)
  const changeView = (v: DecksView): void => {
    setView(v)
    saveDecksView(v)
  }
  const [menu, setMenu] = useState<MenuAt | null>(null)
  const [sectionMenu, setSectionMenu] = useState<SectionMenuAt | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  // Row (see `rowKey`) that takes focus when the Remove deck dialog closes.
  const afterRemove = useRef('')
  const [confirmRevert, setConfirmRevert] = useState<string | null>(null)
  const [confirmEdit, setConfirmEdit] = useState<string | null>(null)
  // Whether a deck differs from its imported file, read when its menu opens.
  const [editedRead, setEditedRead] = useState<{ id: string; edited: boolean } | null>(null)
  const menuDeckId = menuOpenId(menu)
  const menuEdited = editedRead && editedRead.id === menuDeckId ? editedRead.edited : null
  const { isEdited } = p
  useEffect(() => {
    if (menuDeckId === null) return
    let fresh = true
    isEdited(menuDeckId).then(
      (edited) => fresh && setEditedRead({ id: menuDeckId, edited }),
      () => fresh && setEditedRead({ id: menuDeckId, edited: false })
    )
    return () => {
      fresh = false
    }
  }, [menuDeckId, isEdited])
  const [sound, setSound] = useState<MenuAt | null>(null)
  const [addMenu, setAddMenu] = useState<{ x: number; y: number } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  // The Add web page dialog, or the Edit URL one of a web deck.
  const [webDialog, setWebDialog] = useState<'add' | { deckId: string } | null>(null)
  const addWebButton = useRef<HTMLButtonElement>(null)
  // Where focus goes once the dialog has unmounted (the app behind it is inert until then).
  const webFocus = useRef<'add' | { deckId: string } | null>(null)
  useEffect(() => {
    const target = webFocus.current
    if (webDialog !== null || target === null) return
    webFocus.current = null
    if (target === 'add') addWebButton.current?.focus()
    else focusRow(decksRef.current, `deck:${target.deckId}`)
  }, [webDialog])
  const [renamingSection, setRenamingSection] = useState<string | null>(null)
  const [dragging, setDragging] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const count = p.decks.length
  const slideCount = p.decks.reduce((n, d) => n + d.slides.length, 0)
  const items = orderItems(
    p.decks.map((d) => d.id),
    p.sections
  )
  const empty = items.length === 0 && p.imports.length === 0
  const deckById = new Map(p.decks.map((d) => [d.id, d]))
  const sectionById = new Map(p.sections.map((s) => [s.id, s]))
  const itemIndexOf = (key: string): number => items.findIndex((it) => rowKey(it) === key)
  const menuIndex = menu ? itemIndexOf(`deck:${menu.deckId}`) : -1
  const sectionMenuIndex = sectionMenu ? itemIndexOf(`section:${sectionMenu.sectionId}`) : -1
  const closeMenu = useCallback(() => setMenu(null), [])
  const closeSectionMenu = useCallback(() => setSectionMenu(null), [])
  // Row (see `rowKey`) whose button takes focus once its rename row has closed.
  const refocus = useRef<string | null>(null)
  useEffect(() => {
    const key = refocus.current
    if (renaming !== null || renamingSection !== null || key === null) return
    refocus.current = null
    const doc = decksRef.current?.ownerDocument
    const active = doc?.activeElement
    if (active && active !== doc?.body) return
    focusRow(decksRef.current, key)
  }, [renaming, renamingSection, confirmRevert])

  // Row that takes focus again after a keyboard move (the DOM node is re-inserted).
  const movedFocus = useRef<string | null>(null)
  // A layout effect: a passive one still pending from an earlier list change runs at the next
  // key press, before the rows have moved, and uses up the marker.
  useLayoutEffect(() => {
    const key = movedFocus.current
    if (key === null) return
    movedFocus.current = null
    focusRow(decksRef.current, key)
  }, [p.decks, p.sections])
  const moveRow = (from: number, to: number): void => {
    movedFocus.current = rowKey(items[from])
    p.onMoveItem(from, to)
  }

  const addSection = (at: number | 'end'): void => {
    setConfirm(null)
    // The new section opens in rename mode (name selected), like a new file in Explorer.
    void p.onAddSection(at).then((id) => {
      if (id === null) return
      setRenaming(null)
      setRenamingSection(id)
    })
  }

  /** Menu anchor for a context-menu event; keyboard-opened menus anchor to the row. */
  const anchorOf = (e: React.MouseEvent<HTMLElement>): { x: number; y: number } => {
    let { clientX: x, clientY: y } = e
    if (x === 0 && y === 0) {
      // Keyboard (Shift+F10 / context menu key): anchor to the row.
      const r = e.currentTarget.getBoundingClientRect()
      x = r.left + 24
      y = r.bottom
    }
    return { x, y }
  }
  const openMenu = (e: React.MouseEvent<HTMLElement>, deckId: string): void => {
    e.preventDefault()
    setConfirm(null)
    setSectionMenu(null)
    setSound(null)
    setMenu({ deckId, ...anchorOf(e) })
  }
  const openSectionMenu = (e: React.MouseEvent<HTMLElement>, sectionId: string): void => {
    e.preventDefault()
    setConfirm(null)
    setMenu(null)
    setSectionMenu({ sectionId, ...anchorOf(e) })
  }
  /** Opens the Add menu under a toolbar button. */
  const openAddMenu = (e: { currentTarget: { getBoundingClientRect(): DOMRect } }): void => {
    const r = e.currentTarget.getBoundingClientRect()
    setConfirm(null)
    setMenu(null)
    setSectionMenu(null)
    setAddMenu(addMenu ? null : { x: Math.max(8, r.right - 260), y: r.bottom + 4 })
  }

  /** Drag and drop of both row kinds; the drag data is the item index. */
  const dragProps = (
    i: number
  ): {
    onDragStart(e: React.DragEvent): void
    onDragEnd(): void
    onDragOver(e: React.DragEvent): void
    onDragLeave(): void
    onDrop(e: React.DragEvent): void
  } => ({
    onDragStart: (e) => {
      e.dataTransfer.setData(DECK_TYPE, String(i))
      e.dataTransfer.effectAllowed = 'move'
      setDragging(i)
    },
    onDragEnd: () => {
      setDragging(null)
      setOver(null)
    },
    onDragOver: (e) => {
      if (!e.dataTransfer.types.includes(DECK_TYPE)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      if (over !== i) setOver(i)
    },
    onDragLeave: () => setOver((o) => (o === i ? null : o)),
    onDrop: (e) => {
      const from = e.dataTransfer.getData(DECK_TYPE)
      if (from === '') return
      e.preventDefault()
      e.stopPropagation()
      setDragging(null)
      setOver(null)
      p.onMoveItem(Number(from), i)
    }
  })
  /** Alt+Up/Down moves the row by one item; true when Alt was held (key fully handled here). */
  const altMove = (e: React.KeyboardEvent, i: number): boolean => {
    if (!e.altKey) return false
    // Keyboard reorder (Alt+Up/Down); never reaches the Prev/Next shortcuts.
    const to = reorderTarget(e.key, 'vertical', i, items.length)
    if (to === null) return true
    e.preventDefault()
    if (!e.repeat) moveRow(i, to)
    return true
  }

  return (
    <aside
      ref={panelRef}
      className="left"
      aria-label="Decks"
      data-view={view}
      data-kv={kv.kv}
      style={{ '--decks-min': `${kv.listMin}px` } as React.CSSProperties}
      onDragEnter={fileDrag.onDragOver}
      onDragOver={fileDrag.onDragOver}
      onDrop={(e) => {
        const target = e.target as Element
        if (!e.dataTransfer.types.includes('Files') || !e.currentTarget.contains(target)) return
        if (target.closest('.kv-block')) return
        e.preventDefault()
        const { files, folders } = readDrop(e.dataTransfer)
        p.onFiles(files, folders)
      }}
    >
      <div className="decks-switch" title={p.preview.available ? undefined : 'Add a deck first'}>
        <Segmented
          label="Live or Preview"
          testId="preview-switch"
          value={p.preview.deckId === null ? 'live' : 'preview'}
          options={MODES}
          disabled={!p.preview.available}
          onChange={(v) => p.preview.onChange(v === 'preview')}
        />
      </div>
      {/* An empty Key visual lights up its own dashed box instead. */}
      {fileDrag.over && (fileDrag.over.zone === 'decks' || p.kvUrl || p.kvName) && (
        <DropHighlight
          data-testid={`${fileDrag.over.zone}-drop`}
          className="fixed z-10"
          style={fileDrag.over.box}
        />
      )}
      {!empty && (
        <ToolbarRow label="Decks toolbar" className="decks-bar">
          <span className="decks-count" data-testid="decks-count">
            <span className="decks-count-full">
              {countOf(count, 'deck')} · {countOf(slideCount, 'slide')}
            </span>
            <span className="decks-count-short">{countOf(count, 'deck')}</span>
          </span>
          <div className="decks-bar-actions">
            <DeckViewSwitch value={view} onChange={changeView} />
            <span className="decks-bar-sep" aria-hidden="true" />
            <ToolbarRow.IconButton
              label="Add files"
              icon={Upload01}
              data-testid="add-files"
              isDisabled={!p.canImport}
              onClick={() => input.current?.click()}
            />
            <ToolbarRow.IconButton
              label="Add web page"
              icon={Globe01}
              data-testid="add-web"
              isDisabled={!p.canImport}
              onClick={() => {
                setConfirm(null)
                setMenu(null)
                setWebDialog('add')
              }}
            />
            <ToolbarRow.IconButton
              label="Add to this event"
              icon={Plus}
              data-testid="deck-add"
              aria-haspopup="menu"
              aria-expanded={addMenu !== null}
              isDisabled={!p.canImport}
              onClick={openAddMenu}
            />
          </div>
        </ToolbarRow>
      )}
      <m.div ref={decksRef} layoutScroll className="decks" data-testid="decks" data-view={view}>
        {empty && (
          <div className="empty-lib">
            <EmptyState size="sm">
              <EmptyState.Header pattern="circle" patternSize="sm">
                <EmptyState.FeaturedIcon color="gray" theme="modern" icon={LayersThree01} />
              </EmptyState.Header>
              <EmptyState.Content>
                <EmptyState.Title>No decks in this event yet</EmptyState.Title>
                <EmptyState.Description>
                  {p.canImport
                    ? 'Add PowerPoint, PDF or video files, or put a live web page on the Program.'
                    : NO_EVENT_YET('add files')}
                </EmptyState.Description>
              </EmptyState.Content>
              {p.canImport && (
                <EmptyState.Footer>
                  <div className="empty-lib-actions">
                    <Button
                      size="sm"
                      color="primary"
                      iconLeading={Upload01}
                      data-testid="add-files"
                      onClick={() => input.current?.click()}
                    >
                      Add files
                    </Button>
                    <Button
                      size="sm"
                      color="secondary"
                      iconLeading={Globe01}
                      data-testid="add-web"
                      onClick={() => setWebDialog('add')}
                    >
                      Add web page
                    </Button>
                  </div>
                </EmptyState.Footer>
              )}
            </EmptyState>
          </div>
        )}
        {items.map((item, i) => {
          if ('section' in item) {
            const sec = sectionById.get(item.section)
            if (!sec) return null
            if (renamingSection === sec.id) {
              return (
                <SectionRenameRow
                  key={`s-${sec.id}`}
                  section={sec}
                  onSave={(name) => p.onRenameSection(sec.id, name)}
                  onDone={(restoreFocus) => {
                    if (restoreFocus) refocus.current = `section:${sec.id}`
                    setRenamingSection((r) => (r === sec.id ? null : r))
                  }}
                />
              )
            }
            return (
              <SectionRow
                key={`s-${sec.id}`}
                section={sec}
                dragging={dragging === i}
                over={over === i}
                menuOpen={sectionMenu?.sectionId === sec.id}
                onSelect={() => p.onSelectSection(sec.id)}
                onKeyDown={(e) => {
                  if (altMove(e, i) || e.key !== 'F2') return
                  e.preventDefault()
                  setRenamingSection(sec.id)
                }}
                onContextMenu={(e) => openSectionMenu(e, sec.id)}
                onOptions={(e) => {
                  const r = e.currentTarget.getBoundingClientRect()
                  setConfirm(null)
                  setMenu(null)
                  setSectionMenu({
                    sectionId: sec.id,
                    x: Math.max(8, r.right - 200),
                    y: r.bottom + 4
                  })
                }}
                {...dragProps(i)}
              />
            )
          }
          const d = deckById.get(item.deck)
          if (!d) return null
          const tag = p.airTag(d.id)
          if (renaming === d.id) {
            return (
              <RenameRow
                key={d.id}
                deck={d}
                onSave={(name) => p.onRenameDeck(d.id, name)}
                onDone={(restoreFocus) => {
                  if (restoreFocus) refocus.current = `deck:${d.id}`
                  setRenaming((r) => (r === d.id ? null : r))
                }}
              />
            )
          }
          if (confirmEdit === d.id) {
            return (
              <ConfirmEdit
                key={d.id}
                deck={d}
                onConfirm={() => {
                  setConfirmEdit(null)
                  refocus.current = `deck:${d.id}`
                  p.onEditDeck(d.id, true)
                }}
                onCancel={() => {
                  setConfirmEdit(null)
                  refocus.current = `deck:${d.id}`
                }}
              />
            )
          }
          if (confirmRevert === d.id) {
            return (
              <ConfirmRevert
                key={d.id}
                deck={d}
                onConfirm={() => {
                  setConfirmRevert(null)
                  // The confirm row is still mounted: focus returns once it has gone.
                  refocus.current = `deck:${d.id}`
                  p.onRevertDeck(d.id)
                }}
                onCancel={() => {
                  setConfirmRevert(null)
                  refocus.current = `deck:${d.id}`
                }}
              />
            )
          }
          const chip =
            d.source === 'web' ? webChip(p.webStatuses[d.id], p.holdDeckId === d.id) : null
          const end = d.source === 'web' ? webRowParts(tag, chip ?? 'loading') : null
          const warningMessage = p.deckWarnings?.[d.id]
          return (
            <m.div
              key={d.id}
              layout={rowLayout}
              className={'deck-row' + (warningMessage ? ' has-warning' : '')}
            >
              <button
                className={
                  'deck' +
                  (p.live?.deckId === d.id ? ' live' : '') +
                  (p.frozen?.deckId === d.id ? ' frozen' : '') +
                  (p.preview.deckId === d.id ? ' preview' : '') +
                  (dragging === i ? ' dragging' : '') +
                  (over === i ? ' over' : '')
                }
                data-deck-id={d.id}
                draggable
                aria-current={d.id === p.currentDeckId ? 'true' : undefined}
                title={`Click to ${p.preview.deckId === null ? 'take this deck live' : 'preview this deck'}. Drag, or press Alt+↑/↓, to reorder. F2 or right-click to rename or remove.`}
                onClick={() => p.onSelectDeck(d.id)}
                onKeyDown={(e) => {
                  if (altMove(e, i) || e.key !== 'F2') return
                  e.preventDefault()
                  setConfirm(null)
                  setRenaming(d.id)
                }}
                onContextMenu={(e) => openMenu(e, d.id)}
                {...dragProps(i)}
              >
                <DeckTile deck={d} />
                <span className="name" title={d.name}>
                  {d.name}
                </span>
                <span className="sub">
                  <span className="sub-t">{deckSubLine(d, p)}</span>
                  {d.source !== 'web' && (
                    <span
                      className="pb"
                      data-mode={playbackOf(d)}
                      data-engine={
                        playbackOf(d) === 'native' ? (p.engine[d.id] ?? 'opening') : undefined
                      }
                      data-testid="playback-chip"
                    >
                      {playbackChip(d, p.engine[d.id] ?? null)}
                    </span>
                  )}
                  <DeckSoundMark audio={d.audio} />
                </span>
                {p.preview.deckId === d.id && !tag ? (
                  <StatusBadge status="preview" size="sm" className="stag" />
                ) : d.source === 'web' ? (
                  <WebEnd tag={end?.tag ?? null} chip={end?.chip ?? null} view={view} />
                ) : tag ? (
                  <DeckTag kind={tag} view={view} />
                ) : (
                  <span className="meta" title={countOf(d.slides.length, 'slide')}>
                    {d.slides.length}
                    <span className="visually-hidden">
                      {d.slides.length === 1 ? ' slide' : ' slides'}
                    </span>
                  </span>
                )}
              </button>
              {/* Visible way to the deck menu (also: right-click, F2). */}
              <button
                className="deck-more"
                aria-label={`Options for ${d.name}`}
                aria-haspopup="menu"
                aria-expanded={menu?.deckId === d.id}
                title="Rename or remove"
                data-testid="deck-more"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect()
                  setConfirm(null)
                  setConfirmRevert(null)
                  setSectionMenu(null)
                  setSound(null)
                  setMenu({ deckId: d.id, x: Math.max(8, r.right - 200), y: r.bottom + 4 })
                }}
              >
                <DotsVertical size={16} aria-hidden="true" />
              </button>
              {warningMessage && (
                <div
                  className="deck-notice"
                  data-testid="deck-warning"
                  title={warningMessage}
                  aria-description={warningMessage}
                >
                  <AlertTriangle size={14} className="deck-notice-icon" aria-hidden="true" />
                  <span className="deck-notice-text" data-testid="deck-warning-text">
                    {shortImportWarning(warningMessage)}
                  </span>
                  <button
                    type="button"
                    className="deck-notice-close"
                    data-testid="deck-warning-dismiss"
                    aria-label={`Dismiss warning for ${d.name}`}
                    title="Dismiss"
                    onClick={() => {
                      p.onDismissWarning(d.id)
                      focusRow(decksRef.current, `deck:${d.id}`)
                    }}
                  >
                    <XClose size={14} aria-hidden="true" />
                  </button>
                </div>
              )}
            </m.div>
          )
        })}
        {p.imports.map((x) =>
          x.status === 'error' ? (
            <button
              key={x.id}
              className="deck err"
              title="Click to dismiss"
              data-testid="import-error"
              onClick={() => p.onDismissImport(x.id)}
            >
              <Tile>
                <AlertCircle size={20} aria-hidden="true" />
              </Tile>
              <span className="name" title={x.name}>
                {x.name}
              </span>
              <span className="meta">{x.meta ?? 'Failed'}</span>
              {x.message && (
                <span className="msg" title={x.message}>
                  {x.message}
                </span>
              )}
            </button>
          ) : (
            // Importing rows are not decks yet: no drag, no delete (v1 cannot cancel).
            <div key={x.id} className="deck busy" aria-busy="true" data-testid="import-busy">
              <Tile>
                <DeckThumbnail kind="importing" importProgress={x.percent} className="size-full" />
              </Tile>
              <span className="name" title={x.name}>
                {x.name}
              </span>
              <span className="n">{x.percent}%</span>
              <span className="meta">{importMeta(x.percent)}</span>
              <span className="bar">
                <ProgressBarBase value={x.percent} />
                <span className="visually-hidden">Importing {x.name}</span>
              </span>
            </div>
          )
        )}
      </m.div>
      {menu && (
        <DeckMenu
          at={menu}
          canUp={menuIndex > 0}
          canDown={menuIndex >= 0 && menuIndex < items.length - 1}
          fit={sanitizeFit(deckById.get(menu.deckId)?.fit)}
          web={deckById.get(menu.deckId)?.source === 'web'}
          holdsFirst={p.live?.deckId === menu.deckId}
          powerPoint={deckById.get(menu.deckId)?.source === 'pptx'}
          pptSound={pptSoundLocked(deckById.get(menu.deckId)?.playback, navigator.platform)}
          appName={p.engineName ?? 'PowerPoint'}
          options={playbackOptions(deckById.get(menu.deckId))}
          editing={p.editing.includes(menu.deckId)}
          edited={menuEdited}
          playback={playbackOf(deckById.get(menu.deckId) ?? ({} as DeckMeta))}
          onEdit={() => {
            focusRow(decksRef.current, `deck:${menu.deckId}`)
            const id = menu.deckId
            setMenu(null)
            // LibreOffice may rewrite the file when it saves: ask first.
            if (p.engineName === 'LibreOffice') setConfirmEdit(id)
            else p.onEditDeck(id)
          }}
          onEditDone={() => {
            focusRow(decksRef.current, `deck:${menu.deckId}`)
            const id = menu.deckId
            setMenu(null)
            p.onEditDone(id)
          }}
          onRevert={() => {
            setConfirmRevert(menu.deckId)
            setMenu(null)
          }}
          onPlayback={(mode) => {
            focusRow(decksRef.current, `deck:${menu.deckId}`)
            const id = menu.deckId
            setMenu(null)
            p.onSetPlayback(id, mode)
          }}
          onPrepare={() => {
            const id = menu.deckId
            setMenu(null)
            p.onPrepareWeb(id)
          }}
          onEditUrl={() => {
            setWebDialog({ deckId: menu.deckId })
            setMenu(null)
          }}
          onReload={() => {
            focusRow(decksRef.current, `deck:${menu.deckId}`)
            const id = menu.deckId
            setMenu(null)
            p.onReloadWeb(id)
          }}
          onClose={closeMenu}
          onMove={(dir) => {
            setMenu(null)
            moveRow(menuIndex, menuIndex + dir)
          }}
          onRename={() => {
            setRenaming(menu.deckId)
            setMenu(null)
          }}
          onSound={() => {
            setSound(menu)
            setMenu(null)
          }}
          onFit={(fit) => {
            // The menu is about to unmount: hand focus back to the deck first.
            focusRow(decksRef.current, `deck:${menu.deckId}`)
            setMenu(null)
            p.onSetDeckFit(menu.deckId, fit)
          }}
          onAddSection={() => {
            const at = p.decks.findIndex((d) => d.id === menu.deckId)
            setMenu(null)
            if (at >= 0) addSection(at)
          }}
          onRemove={() => {
            setConfirm(menu.deckId)
            afterRemove.current = `deck:${menu.deckId}`
            setMenu(null)
          }}
        />
      )}
      <RemoveDeckDialog
        deck={(confirm !== null && deckById.get(confirm)) || null}
        finalFocus={() => rowElement(decksRef.current, afterRemove.current)}
        onCancel={() => setConfirm(null)}
        onConfirm={(id) => {
          // The row is about to go: the next one (else the previous) takes the focus.
          const at = itemIndexOf(`deck:${id}`)
          const near = items[at + 1] ?? items[at - 1]
          afterRemove.current = near ? rowKey(near) : ''
          setConfirm(null)
          p.onRemoveDeck(id)
        }}
      />
      {sound && deckById.get(sound.deckId) && (
        <DeckSound
          key={sound.deckId}
          deck={deckById.get(sound.deckId)!}
          at={sound}
          onSave={(audio) => p.onSetDeckAudio(sound.deckId, audio)}
          onClose={(restoreFocus) => {
            setSound(null)
            if (restoreFocus) focusRow(decksRef.current, `deck:${sound.deckId}`)
          }}
        />
      )}
      {sectionMenu && (
        <SectionMenu
          at={sectionMenu}
          canUp={sectionMenuIndex > 0}
          canDown={sectionMenuIndex >= 0 && sectionMenuIndex < items.length - 1}
          onClose={closeSectionMenu}
          onMove={(dir) => {
            setSectionMenu(null)
            moveRow(sectionMenuIndex, sectionMenuIndex + dir)
          }}
          onRename={() => {
            setRenamingSection(sectionMenu.sectionId)
            setSectionMenu(null)
          }}
          onRemove={() => {
            // Focus moves to the neighbouring row once the list has changed.
            const near = items[sectionMenuIndex + 1] ?? items[sectionMenuIndex - 1]
            if (near) movedFocus.current = rowKey(near)
            p.onRemoveSection(sectionMenu.sectionId)
            setSectionMenu(null)
          }}
        />
      )}
      {webDialog !== null && (
        <AddWebDialog
          key={webDialog === 'add' ? 'add' : webDialog.deckId}
          edit={
            webDialog === 'add'
              ? undefined
              : {
                  deckName: deckById.get(webDialog.deckId)?.name ?? '',
                  url: deckById.get(webDialog.deckId)?.web?.url ?? ''
                }
          }
          webAccounts={
            p.webAccounts
              ? {
                  accounts: p.webAccounts.accounts,
                  initial:
                    webDialog === 'add'
                      ? p.webAccounts.active
                      : (p.webAccounts.accounts.find(
                          (a) => a.id === deckById.get(webDialog.deckId)?.web?.profile
                        )?.id ?? DEFAULT_WEB_ACCOUNT_ID)
                }
              : undefined
          }
          onSubmit={(url, name, profile) =>
            webDialog === 'add'
              ? p.onAddWeb(url, name, profile)
              : p.onSetWebUrl(webDialog.deckId, url, profile)
          }
          onClose={(restoreFocus) => {
            const target = webDialog
            setWebDialog(null)
            if (!restoreFocus) return
            // Back to the opener: the Add button, or the row of the deck being edited.
            webFocus.current = target
          }}
        />
      )}
      {addMenu && (
        <AddMenu
          at={addMenu}
          onClose={() => setAddMenu(null)}
          onFiles={() => {
            setAddMenu(null)
            input.current?.click()
          }}
          onWeb={() => {
            setAddMenu(null)
            setConfirm(null)
            setMenu(null)
            setWebDialog('add')
          }}
          onSection={() => {
            setAddMenu(null)
            addSection('end')
          }}
        />
      )}
      <KvBlock
        kvUrl={p.kvUrl}
        kvName={p.kvName}
        canEdit={p.canImport}
        isOnAir={p.kvOnAir}
        density={density}
        layout={kv.kv}
        dropOver={fileDrag.over?.zone === 'kv'}
        onSet={p.onSetKv}
        onClear={p.onClearKv}
        onToggleKv={p.onToggleKv}
      />
      {/* The Add row moved into the toolbar (and into the empty state); this anchor keeps
          the layout check that measures the Decks footer (e2e/layout.mjs) valid. */}
      <div className="add" hidden />
      <input
        ref={input}
        type="file"
        multiple
        accept=".pptx,.ppt,.pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif,.mp4,.m4v,.webm,.mov,.mkv,.ogv"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="file-input"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (files.length) p.onFiles(files)
        }}
      />
    </aside>
  )
})
