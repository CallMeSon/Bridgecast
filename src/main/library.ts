import * as fs from 'fs'
import * as path from 'path'
import { createHash, randomUUID } from 'crypto'
import {
  DECK_NAME_MAX,
  KV_FILE_RE,
  KV_MAX_BYTES,
  KV_MIME,
  type DeckMeta,
  type EventMeta,
  type EventSummary,
  type Playback,
  type SectionMeta,
  type SlideMeta
} from '../shared/types'
import { CANVAS_INVALID, isDeckFit, sanitizeCanvas } from '../shared/canvas'
import {
  sanitizeEventOutputs,
  type EventOutputs,
  type NewEventOptions
} from '../shared/event-outputs'
import { canNative, isPlayback } from '../shared/playback'
import { sanitizeDeckAudio } from '../shared/audio-levels'
import { sanitizeSections, splitOrder, type OrderItem } from '../shared/sections'
import { isPageZoom, sanitizeWebUrl } from '../shared/web'
import type { ImportedDeck } from './import/types'
import { thumbFileName } from './slide-protocol'
import { MEDIA_FILE_RE } from '../shared/media'
import { isUuid } from './uuid'
import { writeThumbnail } from './thumbnail'

type DeckInput = {
  name: string
  source: 'pptx' | 'pdf' | 'folder' | 'image'
  width: number
  height: number
  slides: {
    pngPath: string
    notes: string
    videoPath?: string
    clicks?: number
    hidden?: boolean
  }[]
  /** The working file; stored as source.<ext> (and as original.<ext> unless `originalPath` is set). */
  sourcePath?: string
  /**
   * The file the user imported, when `sourcePath` is a conversion of it (Linux: PowerPoint to
   * .odp). Stored as original.<ext>, never modified. `source.pristine` then holds the hash of the
   * converted file, so the deck is not "edited" just because it differs from the original.
   */
  originalPath?: string
  /** PDF export of a PowerPoint file; stored as source.pdf. */
  pdfPath?: string
  playback?: Playback
  /** The import found no animation, transition or media (`ImportedDeck.isStatic`). */
  isStatic?: boolean
}

type WebDeckInput = {
  name: string
  url: string
  /** PNG of the page (or a placeholder) stored as the deck's one slide. */
  snapshotPath: string
  width: number
  height: number
}

const NOT_WEB = 'This deck is not a web page. Choose a web deck from the list.'

/** The cleaned URL, or the user-facing error (`sanitizeWebUrl`) thrown. */
function cleanWebUrl(url: unknown): string {
  const res = sanitizeWebUrl(typeof url === 'string' ? url : '')
  if ('error' in res) throw new Error(res.error)
  return res.url
}

const slideName = (i: number, ext = 'png'): string => `${String(i + 1).padStart(3, '0')}.${ext}`

function writeJsonAtomic(file: string, data: unknown): void {
  const tmp = `${file}.${randomUUID()}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
    fs.renameSync(tmp, file)
  } catch (err) {
    fs.rmSync(tmp, { force: true })
    throw err
  }
}

/** Files a deck's slide show can be made from (`.odp`: a PowerPoint file converted for LibreOffice). */
/** A PPTX or PPT file name (not `.odp`). */
export const PPTX_RE = /\.pptx?$/i

const POWERPOINT_EXTS = ['.pptx', '.ppt', '.odp']

const PRISTINE = 'source.pristine'

function sha256File(file: string): string {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

/** Like `sha256File`, read in pieces off the main loop (imports of large files). */
async function sha256Stream(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** Imported files are copied off the main loop: heartbeats, takes and sound run on it. */
const copy = (src: string, dest: string): Promise<void> => fs.promises.copyFile(src, dest)

/** Pause between two thumbnails of a new deck (each one decodes and encodes on the main loop). */
const THUMB_GAP_MS = 50

/** True when both files have the same bytes (size first, then 1 MB at a time). */
function sameFile(a: string, b: string): boolean {
  const sa = fs.statSync(a)
  const sb = fs.statSync(b)
  if (sa.size !== sb.size) return false
  const fa = fs.openSync(a, 'r')
  const fb = fs.openSync(b, 'r')
  try {
    const ba = Buffer.alloc(1 << 20)
    const bb = Buffer.alloc(1 << 20)
    for (;;) {
      const na = fs.readSync(fa, ba, 0, ba.length, null)
      const nb = fs.readSync(fb, bb, 0, bb.length, null)
      if (na !== nb) return false
      if (na === 0) return true
      if (!ba.subarray(0, na).equals(bb.subarray(0, nb))) return false
    }
  } finally {
    fs.closeSync(fa)
    fs.closeSync(fb)
  }
}

export { DECK_NAME_MAX }

/** Copy of an event that shares no arrays with the stored one. */
function copyEvent(ev: EventMeta): EventMeta {
  const copy: EventMeta = { ...ev, deckIds: [...ev.deckIds] }
  if (ev.sections) copy.sections = ev.sections.map((s) => ({ ...s }))
  if (ev.canvas) copy.canvas = { ...ev.canvas }
  if (ev.outputs) copy.outputs = { ...ev.outputs }
  return copy
}

/**
 * Windows refuses to delete a folder while something still has a file in it open: a page's last
 * picture, a virus scanner. Tried again for half a second at most, as the app waits for it.
 * (`maxRetries` of rmSync does not cover EBUSY.)
 */
function removeFolder(dir: string): void {
  for (let left = 4; ; left--) {
    try {
      return fs.rmSync(dir, { recursive: true, force: true })
    } catch (e) {
      if (left === 0) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 125)
    }
  }
}

/** Writes a thumbnail image of `src` to `dest`; throws on failure. */
export type ThumbWriter = (src: string, dest: string) => void

export class Library {
  private events: EventMeta[]
  /** Decks whose old edit.* could not be deleted (still open in PowerPoint); see `discardEdit`. */
  private staleEdits = new Set<string>()
  /** Parsed deck.json by id, dropped by every write. Callers get the cached object: copy to change. */
  private deckCache = new Map<string, DeckMeta>()
  /** deck.json parses since start (tests and the e2e soak read it). */
  deckReads = 0
  /** Thumbnails being generated, by thumbnail path (one job per file). */
  private thumbJobs = new Map<string, Promise<boolean>>()

  constructor(
    private root: string,
    private makeThumb: ThumbWriter = writeThumbnail,
    /** Deletes a file; replaceable in tests to simulate a file PowerPoint holds open. */
    private removeFile: (file: string) => void = (f) => fs.rmSync(f, { force: true })
  ) {
    fs.mkdirSync(path.join(root, 'decks'), { recursive: true })
    this.events = this.loadEvents()
  }

  private get eventsFile(): string {
    return path.join(this.root, 'events.json')
  }

  private deckDir(deckId: string): string {
    if (!isUuid(deckId)) {
      throw new Error('The deck ID is not valid. Reload the deck list, then choose a deck from it.')
    }
    return path.join(this.root, 'decks', deckId)
  }

  private loadEvents(): EventMeta[] {
    if (!fs.existsSync(this.eventsFile)) return []
    try {
      const events = JSON.parse(fs.readFileSync(this.eventsFile, 'utf8')) as EventMeta[]
      for (const ev of events) {
        if (ev.sections) {
          ev.sections = sanitizeSections(ev.sections, ev.deckIds.length)
            .map((s) => ({ ...s, name: s.name.trim() }))
            .filter((s) => s.name !== '')
        }
        // An older or damaged file must not break loading: drop what is not a valid canvas.
        if ('canvas' in ev) {
          const canvas = sanitizeCanvas(ev.canvas)
          if (canvas) ev.canvas = canvas
          else delete ev.canvas
        }
        if ('outputs' in ev) {
          const outputs = sanitizeEventOutputs(ev.outputs)
          if (outputs) ev.outputs = outputs
          else delete ev.outputs
        }
        const e = ev as { createdAt?: unknown; lastOpened?: unknown; archived?: unknown }
        for (const k of ['createdAt', 'lastOpened'] as const) {
          const v = e[k]
          if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) delete e[k]
        }
        if (e.archived !== true) delete e.archived
        if (typeof ev.kvName !== 'string') delete ev.kvName
      }
      return events
    } catch {
      throw new Error(
        'events.json is damaged and cannot be read. Restore it from a backup, or delete the file to start over.'
      )
    }
  }

  private saveEvents(): void {
    writeJsonAtomic(this.eventsFile, this.events)
  }

  private findEvent(eventId: string): EventMeta {
    const ev = this.events.find((e) => e.id === eventId)
    if (!ev)
      throw new Error('Event not found. Choose another event from the menu, or create a new one.')
    return ev
  }

  private readDeck(deckId: string): DeckMeta {
    const cached = this.deckCache.get(deckId)
    if (cached) return cached
    const file = path.join(this.deckDir(deckId), 'deck.json')
    if (!fs.existsSync(file))
      throw new Error('Deck not found. Reload the deck list, or import the deck again.')
    const deck = JSON.parse(fs.readFileSync(file, 'utf8')) as DeckMeta
    this.deckReads++
    // Fields added after the first release: keep only valid values, never throw on old or damaged files.
    const { fit, audio, web, playback, importStatic } = deck
    delete deck.playback
    delete deck.importStatic
    if (typeof importStatic === 'boolean') deck.importStatic = importStatic
    if (isPlayback(playback) && (playback !== 'native' || canNative(deck))) deck.playback = playback
    if (Array.isArray(deck.slides)) {
      for (const s of deck.slides) {
        const c = (s as { clicks?: unknown }).clicks
        const h = (s as { hidden?: unknown }).hidden
        delete s.clicks
        delete s.hidden
        if (typeof c === 'number' && Number.isInteger(c) && c > 0) s.clicks = c
        if (h === true) s.hidden = true
      }
    }
    delete deck.fit
    delete deck.audio
    delete deck.web
    if (isDeckFit(fit)) deck.fit = fit
    if (typeof audio === 'object' && audio !== null && !Array.isArray(audio)) {
      deck.audio = sanitizeDeckAudio(audio)
    }
    if (
      typeof web === 'object' &&
      web !== null &&
      typeof (web as { url?: unknown }).url === 'string'
    ) {
      const zoom = (web as { zoom?: unknown }).zoom
      deck.web = { url: (web as { url: string }).url }
      if (isPageZoom(zoom) && zoom !== 1) deck.web.zoom = zoom
    }
    this.deckCache.set(deckId, deck)
    return deck
  }

  private writeDeck(deck: DeckMeta): void {
    // The next read parses (and cleans) what is on disk, also after a failed write.
    this.deckCache.delete(deck.id)
    writeJsonAtomic(path.join(this.deckDir(deck.id), 'deck.json'), deck)
  }

  /** `options` (New event dialog): the event's own canvas and its outputs; both optional. */
  createEvent(name: string, now = Date.now(), options: NewEventOptions = {}): EventMeta {
    const trimmed = name.trim()
    if (!trimmed) throw new Error('Event name is empty. Type a name for the event.')
    const ev: EventMeta = {
      id: randomUUID(),
      name: trimmed,
      deckIds: [],
      createdAt: now,
      lastOpened: now
    }
    if (options.canvas != null) {
      const canvas = sanitizeCanvas(options.canvas)
      if (!canvas) throw new Error(CANVAS_INVALID)
      ev.canvas = canvas
    }
    const outputs = sanitizeEventOutputs(options.outputs)
    if (outputs) ev.outputs = outputs
    this.events.push(ev)
    this.saveEvents()
    return copyEvent(ev)
  }

  listEvents(): EventMeta[] {
    return this.events.map(copyEvent)
  }

  /**
   * Deck folders whose id is in no event's `deckIds`: the deck is on disk but invisible in the UI.
   * Two copies of the app used to overwrite `events.json` with their own in-memory list, which
   * dropped deck ids the other copy had added. Each returned item says where it belongs.
   */
  orphanDecks(): { deckId: string; name: string; eventId: string | null }[] {
    const known = new Set(this.events.flatMap((e) => e.deckIds))
    const dir = path.join(this.root, 'decks')
    const orphans: { deckId: string; name: string; eventId: string | null }[] = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !isUuid(entry.name) || known.has(entry.name)) continue
      try {
        const deck = this.readDeck(entry.name)
        // The owner event must still exist, otherwise the deck stays orphaned (its event was
        // removed and the files are only kept, never resurrected into another event).
        const owner = deck.eventId && this.events.some((e) => e.id === deck.eventId)
        orphans.push({
          deckId: entry.name,
          name: deck.name,
          eventId: owner ? deck.eventId! : null
        })
      } catch {
        // A folder with no readable deck.json is not a deck the app can offer back.
      }
    }
    return orphans.sort((a, b) => a.name.localeCompare(b.name))
  }

  /**
   * Puts an orphaned deck back in its event, at the end. Returns false when the event no longer
   * exists; a deck the event already lists is left alone and counts as restored.
   */
  restoreDeck(deckId: string, eventId: string): boolean {
    const ev = this.events.find((e) => e.id === eventId)
    if (!ev) return false
    if (ev.deckIds.includes(deckId)) return true
    this.readDeck(deckId) // throws when the folder is not a deck
    ev.deckIds.push(deckId)
    this.saveEvents()
    return true
  }

  touchEvent(eventId: string, now = Date.now()): EventMeta {
    const ev = this.findEvent(eventId)
    ev.lastOpened = now
    this.saveEvents()
    return copyEvent(ev)
  }

  setArchived(eventId: string, archived: boolean): EventMeta {
    const ev = this.findEvent(eventId)
    if (archived) ev.archived = true
    else delete ev.archived
    this.saveEvents()
    return copyEvent(ev)
  }

  /**
   * Removes the event, its deck folders (slides, originals) and its KV folder. A deck another
   * event also lists (a restore or a hand-edited events.json can do that) keeps its folder.
   */
  deleteEvent(eventId: string): void {
    const ev = this.findEvent(eventId)
    this.events = this.events.filter((e) => e.id !== eventId)
    this.saveEvents()
    for (const id of ev.deckIds) {
      if (this.eventOfDeck(id) !== null) continue
      this.deckCache.delete(id)
      removeFolder(this.deckDir(id))
    }
    removeFolder(this.kvDir(ev.id))
  }

  eventOfDeck(deckId: string): string | null {
    return this.events.find((e) => e.deckIds.includes(deckId))?.id ?? null
  }

  eventSummaries(): EventSummary[] {
    return this.events.map((ev) => {
      const decks: DeckMeta[] = []
      for (const id of ev.deckIds) {
        try {
          decks.push(this.readDeck(id))
        } catch {
          // A deck folder removed by hand must not break Home.
        }
      }
      const withSlide = decks.find((d) => d.slides.length > 0)
      return {
        id: ev.id,
        deckCount: decks.length,
        deckNames: decks.map((d) => d.name),
        hasWeb: decks.some((d) => d.source === 'web'),
        first: withSlide
          ? {
              deckId: withSlide.id,
              file: withSlide.slides[0].file,
              web: withSlide.source === 'web'
            }
          : null
      }
    })
  }

  getDecks(eventId: string): DeckMeta[] {
    return this.findEvent(eventId).deckIds.map((id) => this.readDeck(id))
  }

  async addDeck(eventId: string, d: DeckInput): Promise<DeckMeta> {
    this.findEvent(eventId) // fail early, before copying large files
    const id = randomUUID()
    const dir = this.deckDir(id)
    fs.mkdirSync(dir, { recursive: true })
    try {
      const slides: SlideMeta[] = []
      for (const [i, s] of d.slides.entries()) {
        const file = slideName(i)
        await copy(s.pngPath, path.join(dir, file))
        const meta: SlideMeta = { file, notes: s.notes }
        if (s.clicks) meta.clicks = s.clicks
        if (s.hidden) meta.hidden = true
        if (s.videoPath) {
          // The video shares its number with the poster (003.png / 003.mp4).
          meta.video = slideName(i, 'mp4')
          await copy(s.videoPath, path.join(dir, meta.video))
        }
        slides.push(meta)
      }
      if (d.sourcePath) {
        const ext = path.extname(d.sourcePath).toLowerCase()
        const orig = d.originalPath ?? d.sourcePath
        await copy(orig, path.join(dir, `original${path.extname(orig).toLowerCase()}`))
        await copy(d.sourcePath, path.join(dir, `source${ext}`))
        if (d.originalPath) {
          fs.writeFileSync(path.join(dir, PRISTINE), await sha256Stream(d.sourcePath))
        }
      }
      if (d.pdfPath) await copy(d.pdfPath, path.join(dir, 'source.pdf'))
      return this.commitDeck(eventId, id, d, slides)
    } catch (err) {
      fs.rmSync(dir, { recursive: true, force: true })
      throw err
    }
  }

  /** Lists a deck whose files are in place; leaves the event as it was when saving fails. */
  private commitDeck(
    eventId: string,
    id: string,
    d: Omit<DeckInput, 'source' | 'slides'> & { source: DeckMeta['source'] },
    slides: SlideMeta[],
    web?: { url: string }
  ): DeckMeta {
    const ev = this.findEvent(eventId) // the event may have been deleted during a copy
    const deck: DeckMeta = {
      id,
      name: d.name,
      source: d.source,
      width: d.width,
      height: d.height,
      slides,
      eventId
    }
    if (web) deck.web = web
    if (d.playback) deck.playback = d.playback
    if (typeof d.isStatic === 'boolean') deck.importStatic = d.isStatic
    this.writeDeck(deck)
    ev.deckIds.push(id)
    try {
      this.saveEvents()
    } catch (err) {
      ev.deckIds = ev.deckIds.filter((x) => x !== id)
      throw err
    }
    void this.generateThumbs(deck)
    return deck
  }

  /**
   * Adds a web deck: one slide `001.png` (the page snapshot, refreshed later by
   * `updateWebSnapshot`) and the page URL, cleaned by `sanitizeWebUrl`.
   */
  addWebDeck(eventId: string, d: WebDeckInput): DeckMeta {
    const url = cleanWebUrl(d.url)
    this.findEvent(eventId)
    const id = randomUUID()
    const dir = this.deckDir(id)
    fs.mkdirSync(dir, { recursive: true })
    try {
      // One small placeholder picture: copied at once, so the caller gets the deck.
      fs.copyFileSync(d.snapshotPath, path.join(dir, slideName(0)))
      return this.commitDeck(
        eventId,
        id,
        { name: d.name, source: 'web', width: d.width, height: d.height },
        [{ file: slideName(0), notes: '' }],
        { url }
      )
    } catch (err) {
      fs.rmSync(dir, { recursive: true, force: true })
      throw err
    }
  }

  /** Changes the page of a web deck; the URL is cleaned like a new one. */
  setWebUrl(eventId: string, deckId: string, url: string): DeckMeta {
    const current = this.deckInEvent(eventId, deckId)
    if (current.source !== 'web') throw new Error(NOT_WEB)
    const deck = { ...current, web: { ...current.web, url: cleanWebUrl(url) } }
    this.writeDeck(deck)
    return deck
  }

  /** Page zoom of a web deck; 1 (the default) is not stored. */
  setWebZoom(eventId: string, deckId: string, zoom: number): DeckMeta {
    const current = this.deckInEvent(eventId, deckId)
    if (current.source !== 'web' || !current.web) throw new Error(NOT_WEB)
    if (!isPageZoom(zoom)) throw new Error('Choose a page zoom from the list.')
    const web: { url: string; zoom?: number } = { url: current.web.url }
    if (zoom !== 1) web.zoom = zoom
    const deck = { ...current, web }
    this.writeDeck(deck)
    return deck
  }

  /**
   * Replaces the snapshot (`001.png`) of a web deck and its thumbnail. The file
   * name stays, so a renderer showing it must reload the image itself.
   */
  updateWebSnapshot(deckId: string, pngPath: string): void {
    const deck = this.readDeck(deckId)
    if (deck.source !== 'web' || !deck.slides[0]) throw new Error(NOT_WEB)
    const dir = this.deckDir(deckId)
    const file = deck.slides[0].file
    const tmp = path.join(dir, `${file}.${randomUUID()}.tmp`)
    try {
      fs.copyFileSync(pngPath, tmp)
      fs.renameSync(tmp, path.join(dir, file))
    } catch (err) {
      fs.rmSync(tmp, { force: true })
      throw err
    }
    // Drop the old thumbnail and any finished job for it, so the next request makes a new one.
    const thumb = this.thumbPath(deckId, file)
    this.thumbJobs.delete(thumb)
    fs.rmSync(thumb, { force: true })
    void this.ensureThumb(deckId, file)
  }

  /**
   * Adds a one-slide media deck: the poster (`001.png`) and the video copied next to it. The copy
   * is async so a multi-GB file never blocks the main process.
   */
  async addMediaDeck(
    eventId: string,
    d: {
      name: string
      width: number
      height: number
      posterPath: string
      videoPath: string
      duration: number
    }
  ): Promise<DeckMeta> {
    const ext = path.extname(d.videoPath).slice(1).toLowerCase()
    if (!MEDIA_FILE_RE.test(d.videoPath)) {
      throw new Error(
        'This file type is not supported. Choose an MP4, M4V, MOV, WebM, MKV or OGV video.'
      )
    }
    this.findEvent(eventId) // fail early, before copying a large file
    const id = randomUUID()
    const dir = this.deckDir(id)
    fs.mkdirSync(dir, { recursive: true })
    try {
      const file = slideName(0)
      const video = slideName(0, ext)
      await fs.promises.copyFile(d.posterPath, path.join(dir, file))
      await fs.promises.copyFile(d.videoPath, path.join(dir, video))
      const deck: DeckMeta = {
        id,
        name: d.name,
        source: 'media',
        width: d.width,
        height: d.height,
        slides: [{ file, notes: '', video, duration: d.duration }]
      }
      this.writeDeck(deck)
      const ev = this.findEvent(eventId) // the event may have been deleted during the copy
      ev.deckIds.push(id)
      this.saveEvents()
      void this.generateThumbs(deck)
      return deck
    } catch (err) {
      fs.rmSync(dir, { recursive: true, force: true })
      throw err
    }
  }

  /** Sets the order of decks and sections. `items` must be exactly the event's decks and sections, once each. */
  reorder(eventId: string, items: OrderItem[]): void {
    const ev = this.findEvent(eventId)
    const sections = ev.sections ?? []
    const keys = Array.isArray(items)
      ? items.map((it) =>
          typeof it === 'object' && it !== null
            ? 'deck' in it
              ? `d:${String(it.deck)}`
              : `s:${String((it as { section: unknown }).section)}`
            : ''
        )
      : []
    const expected = new Set([
      ...ev.deckIds.map((id) => `d:${id}`),
      ...sections.map((x) => `s:${x.id}`)
    ])
    const valid =
      Array.isArray(items) &&
      keys.length === expected.size &&
      new Set(keys).size === keys.length &&
      keys.every((k) => expected.has(k))
    if (!valid) {
      throw new Error('The deck list changed meanwhile. It has been reloaded; try the move again.')
    }
    const next = splitOrder(items, sections)
    const prevIds = ev.deckIds
    const prevSections = ev.sections
    ev.deckIds = next.deckIds
    if (ev.sections) ev.sections = next.sections
    try {
      this.saveEvents()
    } catch (err) {
      ev.deckIds = prevIds
      ev.sections = prevSections
      if (prevSections === undefined) delete ev.sections
      throw err
    }
  }

  /** Validates a section name like a deck name; returns the trimmed name. */
  private sectionName(name: unknown): string {
    const trimmed = typeof name === 'string' ? name.trim() : ''
    if (!trimmed) throw new Error('Section name is empty. Type a name, for example "Opening".')
    if (/[\p{Cc}\p{Cf}]/u.test(trimmed)) {
      throw new Error('Section name contains unsupported characters. Retype the name.')
    }
    if ([...trimmed].length > DECK_NAME_MAX) {
      throw new Error(`Section name is too long. Use ${DECK_NAME_MAX} characters or fewer.`)
    }
    return trimmed
  }

  private findSection(ev: EventMeta, sectionId: string): SectionMeta {
    const sec = ev.sections?.find((x) => x.id === sectionId)
    if (!sec) throw new Error('Section not found. Reload the app, then try again.')
    return sec
  }

  /**
   * Adds a divider before `deckIds[at]` (`at === length` appends), after sections already at
   * `at`. `'end'` means after the last deck as stored now, whatever the caller last saw.
   */
  addSection(
    eventId: string,
    position: number | 'end',
    name?: string
  ): { event: EventMeta; sectionId: string } {
    const ev = this.findEvent(eventId)
    const at = position === 'end' ? ev.deckIds.length : position
    if (!Number.isInteger(at) || at < 0 || at > ev.deckIds.length) {
      throw new Error('The section position is not valid. Reload the app, then try again.')
    }
    const sections = ev.sections ?? []
    const clean = name === undefined ? `Section ${sections.length + 1}` : this.sectionName(name)
    const section: SectionMeta = { id: randomUUID(), name: clean, at }
    // Array order is display order: insert after every section at or before `at`.
    const next = [...sections]
    let i = next.length
    while (i > 0 && next[i - 1].at > at) i--
    next.splice(i, 0, section)
    this.commitSections(ev, next)
    return { event: copyEvent(ev), sectionId: section.id }
  }

  renameSection(eventId: string, sectionId: string, name: string): EventMeta {
    const ev = this.findEvent(eventId)
    const sec = this.findSection(ev, sectionId)
    const clean = this.sectionName(name)
    this.commitSections(
      ev,
      (ev.sections ?? []).map((x) => (x === sec ? { ...x, name: clean } : x))
    )
    return copyEvent(ev)
  }

  removeSection(eventId: string, sectionId: string): EventMeta {
    const ev = this.findEvent(eventId)
    this.findSection(ev, sectionId)
    this.commitSections(
      ev,
      (ev.sections ?? []).filter((x) => x.id !== sectionId)
    )
    return copyEvent(ev)
  }

  /** Stores `sections` on the event and saves; restores the previous value if saving fails. */
  private commitSections(ev: EventMeta, sections: SectionMeta[]): void {
    const previous = ev.sections
    ev.sections = sections
    try {
      this.saveEvents()
    } catch (err) {
      ev.sections = previous
      if (previous === undefined) delete ev.sections
      throw err
    }
  }

  reorderSlides(deckId: string, order: number[]): void {
    const deck = this.readDeck(deckId)
    const n = deck.slides.length
    const valid =
      order.length === n &&
      new Set(order).size === n &&
      order.every((i) => Number.isInteger(i) && i >= 0 && i < n)
    if (!valid) {
      throw new Error(
        'The slide order is not valid: it must list every slide exactly once. Reload the app, then try again.'
      )
    }
    // File PNG tetap; hanya urutan di deck.json yang berubah (satu rename atomik).
    const slides = order.map((from) => deck.slides[from])
    this.writeDeck({ ...deck, slides })
  }

  /** Display name only (e.g. "Sesi 1 - Pengenalan materi"); slides and files stay. */
  renameDeck(eventId: string, deckId: string, name: string): DeckMeta {
    const ev = this.findEvent(eventId)
    if (!ev.deckIds.includes(deckId)) {
      throw new Error(
        'Deck not found in this event. Reload the deck list, then choose a deck from it.'
      )
    }
    const trimmed = typeof name === 'string' ? name.trim() : ''
    if (!trimmed)
      throw new Error('Deck name is empty. Type a name, for example "Session 1: Opening".')
    if (/[\p{Cc}\p{Cf}]/u.test(trimmed)) {
      throw new Error('Deck name contains unsupported characters. Retype the name.')
    }
    if ([...trimmed].length > DECK_NAME_MAX) {
      throw new Error(`Deck name is too long. Use ${DECK_NAME_MAX} characters or fewer.`)
    }
    const deck = { ...this.readDeck(deckId), name: trimmed }
    this.writeDeck(deck)
    return deck
  }

  /** Deck belonging to the event, or the standard "not found in this event" error. */
  private deckInEvent(eventId: string, deckId: string): DeckMeta {
    const ev = this.findEvent(eventId)
    if (!ev.deckIds.includes(deckId)) {
      throw new Error(
        'Deck not found in this event. Reload the deck list, then choose a deck from it.'
      )
    }
    return this.readDeck(deckId)
  }

  /** How this deck's slides fill the canvas. Rejects anything but fit, fill or stretch. */
  setDeckFit(eventId: string, deckId: string, fit: unknown): DeckMeta {
    const current = this.deckInEvent(eventId, deckId)
    if (!isDeckFit(fit)) {
      throw new Error('The display mode is not valid. Choose Fit, Fill or Stretch.')
    }
    const deck = { ...current, fit }
    this.writeDeck(deck)
    return deck
  }

  /** How this deck plays. Rejects unknown modes, and `native` for anything but a PowerPoint deck. */
  setPlayback(eventId: string, deckId: string, p: unknown): DeckMeta {
    const current = this.deckInEvent(eventId, deckId)
    if (!isPlayback(p) || (p === 'native' && !canNative(current))) {
      throw new Error('The playback mode is not valid for this deck.')
    }
    const deck = { ...current, playback: p }
    this.writeDeck(deck)
    return deck
  }

  /** Sound level of this deck's videos; stored sanitized (volume 0–400, muted flag). */
  setDeckAudio(eventId: string, deckId: string, audio: unknown): DeckMeta {
    const current = this.deckInEvent(eventId, deckId)
    const deck = { ...current, audio: sanitizeDeckAudio(audio) }
    this.writeDeck(deck)
    return deck
  }

  /** Canvas override for one event; `null` removes it so the machine default applies again. */
  setEventCanvas(eventId: string, canvas: unknown | null): EventMeta {
    const ev = this.findEvent(eventId)
    if (canvas === null) {
      delete ev.canvas
    } else {
      const clean = sanitizeCanvas(canvas)
      if (!clean) throw new Error(CANVAS_INVALID)
      ev.canvas = clean
    }
    this.saveEvents()
    return copyEvent(ev)
  }

  /**
   * Updates the outputs an event remembers (the operator switched one in the Output panel while
   * the event owned the output). An event without saved outputs is left alone: returns false.
   */
  patchEventOutputs(eventId: string, patch: Partial<EventOutputs>): boolean {
    const ev = this.events.find((e) => e.id === eventId)
    if (!ev?.outputs) return false
    const next = sanitizeEventOutputs({ ...ev.outputs, ...patch })
    if (!next) return false
    ev.outputs = next
    this.saveEvents()
    return true
  }

  removeDeck(eventId: string, deckId: string): void {
    const ev = this.findEvent(eventId)
    if (!ev.deckIds.includes(deckId)) {
      throw new Error(
        'Deck not found in this event. Reload the deck list, then choose a deck from it.'
      )
    }
    const index = ev.deckIds.indexOf(deckId)
    ev.deckIds = ev.deckIds.filter((id) => id !== deckId)
    if (ev.sections) {
      ev.sections = ev.sections.map((x) => (x.at > index ? { ...x, at: x.at - 1 } : x))
    }
    this.saveEvents()
    this.deckCache.delete(deckId)
    try {
      removeFolder(this.deckDir(deckId))
    } catch (e) {
      throw new Error(
        `The deck was removed, but its files could not be deleted. Close any program that has them open. (${e instanceof Error ? e.message : String(e)})`
      )
    }
  }

  private kvDir(eventId: string): string {
    // Event ids are uuids we generated; refuse anything else before using it as a folder name.
    if (!isUuid(eventId)) {
      throw new Error(
        'The event ID is not valid. Reload the app, then choose an event from the menu.'
      )
    }
    return path.join(this.root, 'kv', eventId)
  }

  /**
   * Set the event's KV (key visual, shown on the output while STANDBY or on
   * demand). The image is copied under a new random name every time, so a
   * cached copy of the previous KV can never show up; the previous file is
   * removed. Returns the updated event.
   */
  setKv(eventId: string, srcPath: string): EventMeta {
    const ev = this.findEvent(eventId)
    const src = String(srcPath)
    if (src.startsWith('\\\\') || src.startsWith('//')) {
      throw new Error('Choose a KV image from a disk on this computer, not from the network.')
    }
    const ext = path.extname(src).slice(1).toLowerCase()
    if (!Object.prototype.hasOwnProperty.call(KV_MIME, ext)) {
      throw new Error('This KV format is not supported. Choose a PNG, JPG, or WebP image.')
    }
    let stat: fs.Stats
    try {
      stat = fs.lstatSync(src)
    } catch {
      throw new Error('KV file not found. Choose the KV image again.')
    }
    if (stat.isSymbolicLink()) {
      throw new Error('A KV image cannot be a shortcut or link. Choose the image file itself.')
    }
    if (!stat.isFile())
      throw new Error('The selection is not a file. Choose a KV image file (PNG, JPG, or WebP).')
    if (stat.size > KV_MAX_BYTES) {
      throw new Error('The KV file is too large. Use an image of 50 MB or less.')
    }
    const dir = this.kvDir(eventId)
    const file = `${randomUUID()}.${ext}`
    const target = path.join(dir, file)
    const { kv: previous, kvName: previousName } = ev
    try {
      fs.mkdirSync(dir, { recursive: true })
      fs.copyFileSync(src, target)
      if (fs.statSync(target).size > KV_MAX_BYTES) {
        throw new Error('The KV file is too large. Use an image of 50 MB or less.')
      }
      ev.kv = file
      ev.kvName = path.basename(src)
      this.saveEvents()
    } catch (err) {
      ev.kv = previous
      ev.kvName = previousName
      if (previous === undefined) delete ev.kv
      if (previousName === undefined) delete ev.kvName
      fs.rmSync(target, { force: true })
      throw err
    }
    this.removeKvFile(eventId, previous)
    return copyEvent(ev)
  }

  /** Delete a stored KV file, but only if its name is one we generated (never follow a damaged events.json). */
  private removeKvFile(eventId: string, file: string | undefined): void {
    if (file === undefined || !KV_FILE_RE.test(file)) return
    fs.rmSync(path.join(this.kvDir(eventId), file), { force: true })
    fs.rmSync(this.kvThumbPath(eventId, file), { force: true })
  }

  private kvThumbPath(eventId: string, file: string): string {
    return path.join(this.kvDir(eventId), 'thumbs', `${file}.jpg`)
  }

  /**
   * A small JPEG of the event's KV for the library tile (a 4K KV decodes to ~33 MB), made on
   * first request; the full image when it cannot be made.
   */
  async kvThumbFilePath(eventId: string, file: string): Promise<string> {
    const full = this.kvFilePath(eventId, file)
    const dest = this.kvThumbPath(eventId, file)
    return (await this.ensureThumbAt(full, dest)) ? dest : full
  }

  /** Remove the event's KV (file and fields). No-op without a KV. Returns the updated event. */
  clearKv(eventId: string): EventMeta {
    const ev = this.findEvent(eventId)
    const { kv: previous, kvName } = ev
    if (previous !== undefined) {
      delete ev.kv
      delete ev.kvName
      try {
        this.saveEvents()
      } catch (err) {
        ev.kv = previous
        if (kvName !== undefined) ev.kvName = kvName
        throw err
      }
      this.removeKvFile(eventId, previous)
    }
    return copyEvent(ev)
  }

  /** Path of the event's KV image; only the stored file name resolves (no traversal). */
  kvFilePath(eventId: string, file: string): string {
    const ev = this.findEvent(eventId)
    if (typeof file !== 'string' || !ev.kv || file !== ev.kv || !KV_FILE_RE.test(file)) {
      throw new Error('KV not found. Choose a KV image for this event.')
    }
    return path.join(this.kvDir(eventId), file)
  }

  getDeck(deckId: string): DeckMeta {
    return this.readDeck(deckId)
  }

  /**
   * Path of a slide image by its file name. Files never change for a slide
   * (a reorder only changes their order in deck.json), so a URL built from the
   * file always shows the same image.
   */
  slideFilePath(deckId: string, file: string): string {
    if (file === 'source.pdf') {
      const pdf = path.join(this.deckDir(deckId), file)
      if (!fs.existsSync(pdf)) throw new Error('PDF not found. Import the deck again.')
      return pdf
    }
    const deck = this.readDeck(deckId)
    if (!deck.slides.some((s) => s.file === file)) {
      throw new Error('Slide not found. Choose a slide that exists in this deck.')
    }
    return path.join(this.deckDir(deckId), file)
  }

  /** Path of a slide's video by file name; only a video some slide of the deck lists resolves. */
  videoFilePath(deckId: string, file: string): string {
    const deck = this.readDeck(deckId)
    if (!deck.slides.some((s) => s.video === file)) {
      throw new Error('Video not found. Choose a slide that exists in this deck.')
    }
    return path.join(this.deckDir(deckId), file)
  }

  /** Generates all thumbnails of a new deck in the background, yielding between slides. */
  private async generateThumbs(deck: DeckMeta): Promise<void> {
    for (const s of deck.slides) {
      await new Promise<void>((r) => setTimeout(r, THUMB_GAP_MS))
      await this.ensureThumb(deck.id, s.file)
    }
  }

  /** Thumbnail path for a slide file (may not exist yet). */
  private thumbPath(deckId: string, file: string): string {
    return path.join(this.deckDir(deckId), 'thumbs', thumbFileName(file))
  }

  /**
   * Path of the slide's thumbnail, created on first request and cached on disk
   * (existing decks get theirs lazily). Falls back to the full-size slide when
   * generation fails, so the strip always has an image.
   */
  async thumbFilePath(deckId: string, file: string): Promise<string> {
    const full = this.slideFilePath(deckId, file)
    return (await this.ensureThumb(deckId, file)) ? this.thumbPath(deckId, file) : full
  }

  private ensureThumb(deckId: string, file: string): Promise<boolean> {
    return this.ensureThumbAt(path.join(this.deckDir(deckId), file), this.thumbPath(deckId, file))
  }

  private ensureThumbAt(src: string, dest: string): Promise<boolean> {
    if (fs.existsSync(dest)) return Promise.resolve(true)
    let job = this.thumbJobs.get(dest)
    if (!job) {
      job = (async () => {
        try {
          // Never recreate a deck (or KV) folder that was removed in the meantime.
          if (!fs.existsSync(src)) return false
          fs.mkdirSync(path.dirname(dest), { recursive: true })
          this.makeThumb(src, dest)
          return true
        } catch {
          return false
        }
      })()
      const mine = job
      this.thumbJobs.set(dest, mine)
      // Only forget this job: a newer one for the same file (snapshot replaced) stays.
      void mine.then(() => {
        if (this.thumbJobs.get(dest) === mine) this.thumbJobs.delete(dest)
      })
    }
    return job
  }

  slidePath(deckId: string, index: number): string {
    const deck = this.readDeck(deckId)
    const slide = deck.slides[index]
    if (!slide) throw new Error('Slide not found. Choose a slide number that exists in this deck.')
    return path.join(this.deckDir(deckId), slide.file)
  }

  /** Path of the deck's PowerPoint working copy (`source.pptx` or `source.ppt`), the file the slide show opens. */
  sourceFilePath(deckId: string): string {
    const dir = this.deckDir(deckId)
    for (const ext of POWERPOINT_EXTS) {
      const file = path.join(dir, `source${ext}`)
      if (fs.existsSync(file)) return file
    }
    throw new Error('The PowerPoint file of this deck was not found. Import the deck again.')
  }

  /** The PowerPoint file `base.<ext>` in the deck folder (`original`, `source` or `edit`), if there is one. */
  private deckFile(deckId: string, base: string): string | null {
    for (const ext of POWERPOINT_EXTS) {
      const file = path.join(this.deckDir(deckId), `${base}${ext}`)
      if (fs.existsSync(file)) return file
    }
    return null
  }

  /** The deck's file differs from the imported one (it was edited in PowerPoint). */
  isEdited(deckId: string): boolean {
    const original = this.deckFile(deckId, 'original')
    if (!original) return false
    const dir = path.dirname(original)
    const pristine = path.join(dir, PRISTINE)
    if (fs.existsSync(pristine)) {
      // The working file is a conversion of the original: edited when it no longer is that conversion.
      try {
        return sha256File(this.sourceFilePath(deckId)) !== fs.readFileSync(pristine, 'utf8').trim()
      } catch {
        return true
      }
    }
    const source = path.join(dir, `source${path.extname(original)}`)
    if (!fs.existsSync(source)) return true
    return !sameFile(original, source)
  }

  /**
   * Path of the imported file (`original.*`, never changed), to import again as the deck's new
   * version. The copy over `source.*` happens inside `replaceDeckFiles` when that import succeeds,
   * so a failed import keeps the edited version with matching slides.
   */
  revertDeck(deckId: string): string {
    const original = this.deckFile(deckId, 'original')
    if (!original) {
      throw new Error('The imported file of this deck was not found. Import the deck again.')
    }
    if (!this.isEdited(deckId)) {
      throw new Error('This deck has not been edited, so there is nothing to undo.')
    }
    return original
  }

  /**
   * Prepares the working copy `edit.<ext>` from `source.<ext>`. An earlier working copy that
   * holds changes is kept (`fresh: false`), so unsaved work from a former session is not lost.
   */
  beginEdit(deckId: string): { file: string; fresh: boolean } {
    const source = this.sourceFilePath(deckId)
    const ext = path.extname(source)
    const dir = this.deckDir(deckId)
    const file = path.join(dir, `edit${ext}`)
    for (const other of POWERPOINT_EXTS) {
      if (other !== ext) fs.rmSync(path.join(dir, `edit${other}`), { force: true })
    }
    const stale = this.isEditStale(deckId)
    if (!stale && fs.existsSync(file)) return { file, fresh: false }
    try {
      // A stale copy (old edits that could not be deleted) is overwritten from the file in use.
      fs.copyFileSync(source, file)
    } catch {
      if (stale) {
        throw new Error('Close the PowerPoint window that has the old edit open, then try again.')
      }
      fs.rmSync(file, { force: true })
      throw new Error(
        'The working copy could not be prepared. Close the deck in PowerPoint, then try again.'
      )
    }
    this.clearEditStale(deckId)
    return { file, fresh: true }
  }

  private staleMarker(deckId: string): string {
    return path.join(this.deckDir(deckId), 'edit.stale')
  }

  /** The working copy holds edits that were discarded but could not be deleted. */
  private isEditStale(deckId: string): boolean {
    return this.staleEdits.has(deckId) || fs.existsSync(this.staleMarker(deckId))
  }

  private clearEditStale(deckId: string): void {
    this.staleEdits.delete(deckId)
    fs.rmSync(this.staleMarker(deckId), { force: true })
  }

  /** The working copy exists and differs from the file in use. */
  editChanged(deckId: string): boolean {
    const edit = this.deckFile(deckId, 'edit')
    if (!edit || this.isEditStale(deckId)) return false
    const source = this.sourceFilePath(deckId)
    return !sameFile(edit, source)
  }

  /**
   * Removes the working copy. A copy PowerPoint still holds open cannot be deleted: the deck is
   * then marked stale (in memory and in `edit.stale`, which survives a restart and goes with the
   * deck folder), so the next `beginEdit` overwrites it instead of showing discarded edits again.
   */
  discardEdit(deckId: string): void {
    const dir = this.deckDir(deckId)
    let failed = false
    for (const ext of POWERPOINT_EXTS) {
      try {
        this.removeFile(path.join(dir, `edit${ext}`))
      } catch {
        failed = true // still open in PowerPoint
      }
    }
    if (!failed) {
      this.clearEditStale(deckId)
      return
    }
    this.staleEdits.add(deckId)
    try {
      fs.writeFileSync(this.staleMarker(deckId), 'stale', 'utf8')
    } catch {
      /* the in-memory marker still covers this run */
    }
  }

  /**
   * Replaces the deck's slides (PNGs, notes, clicks, hidden), `source.*` and `source.pdf` with a
   * new import of the edited (or imported) file. Name, fit, audio and `original.*` stay.
   * All new files are built next to the deck first and swapped in at the end; if anything fails
   * the old files and `deck.json` are put back, so the deck is never half replaced.
   * Playback stays, except `vector` becomes `native` when the new version is not static.
   * The files are copied off the main loop; `canSwap` is asked right before they replace the old
   * ones (the deck may have gone on air meanwhile). Returns null when it says no.
   */
  async replaceDeckFiles(
    deckId: string,
    imported: ImportedDeck,
    canSwap: () => boolean = () => true
  ): Promise<DeckMeta | null> {
    if (this.readDeck(deckId).source !== 'pptx') {
      throw new Error('Only a PowerPoint deck can be replaced from a PowerPoint file.')
    }
    if (!Array.isArray(imported.slides) || imported.slides.length === 0) {
      throw new Error('The new version has no slides. Save the file with at least one slide.')
    }
    const ext = path.extname(String(imported.sourcePath)).toLowerCase()
    if (!POWERPOINT_EXTS.includes(ext)) {
      throw new Error('The new version is not a PowerPoint file. Save it as PPTX or PPT.')
    }
    const dir = this.deckDir(deckId)
    const tag = randomUUID()
    const stage = path.join(dir, `.new-${tag}`)
    const backup = path.join(dir, `.old-${tag}`)
    let keepBackup = false
    try {
      fs.mkdirSync(stage)
      const slides: SlideMeta[] = []
      for (const [i, s] of imported.slides.entries()) {
        const file = slideName(i)
        await copy(s.pngPath, path.join(stage, file))
        const meta: SlideMeta = { file, notes: typeof s.notes === 'string' ? s.notes : '' }
        if (typeof s.clicks === 'number' && Number.isInteger(s.clicks) && s.clicks > 0) {
          meta.clicks = s.clicks
        }
        if (s.hidden === true) meta.hidden = true
        slides.push(meta)
      }
      await copy(imported.sourcePath, path.join(stage, `source${ext}`))
      if (imported.converted) {
        fs.writeFileSync(path.join(stage, PRISTINE), await sha256Stream(imported.sourcePath))
      }
      if (imported.pdfPath) await copy(imported.pdfPath, path.join(stage, 'source.pdf'))
      if (!canSwap()) return null
      // Read only now: a rename or fit change made during the copy stays.
      const current = this.readDeck(deckId)

      const deck: DeckMeta = {
        ...current,
        width: imported.width,
        height: imported.height,
        slides
      }
      delete deck.playback
      delete deck.importStatic
      if (typeof imported.isStatic === 'boolean') deck.importStatic = imported.isStatic
      if (current.playback !== undefined) {
        // Only the import default (a static deck imported as vector) follows the deck to native
        // once it has animation; a mode the operator chose, and older decks, stay as they are.
        const defaultVector = current.playback === 'vector' && current.importStatic === true
        deck.playback = defaultVector && imported.isStatic === false ? 'native' : current.playback
      }

      // Swap: old files into the backup folder, new ones in, then deck.json. A failure undoes it.
      const old = fs
        .readdirSync(dir)
        .filter((n) => /^\d{3}\.(png|mp4)$/.test(n) || n.startsWith('source.') || n === 'thumbs')
      const moved: string[] = []
      const placed: string[] = []
      fs.mkdirSync(backup)
      try {
        for (const n of old) {
          fs.renameSync(path.join(dir, n), path.join(backup, n))
          moved.push(n)
        }
        for (const n of fs.readdirSync(stage)) {
          fs.renameSync(path.join(stage, n), path.join(dir, n))
          placed.push(n)
        }
        this.writeDeck(deck)
      } catch (err) {
        for (const n of placed) fs.rmSync(path.join(dir, n), { recursive: true, force: true })
        for (const n of moved) {
          try {
            fs.renameSync(path.join(backup, n), path.join(dir, n))
          } catch {
            keepBackup = true // never delete the only copy of a file
          }
        }
        throw err
      }
      this.dropThumbJobs(deckId)
      void this.generateThumbs(deck)
      return deck
    } finally {
      fs.rmSync(stage, { recursive: true, force: true })
      if (!keepBackup) fs.rmSync(backup, { recursive: true, force: true })
    }
  }

  /** Forgets thumbnail jobs of a deck whose slide files were replaced. */
  private dropThumbJobs(deckId: string): void {
    const prefix = path.join(this.deckDir(deckId), 'thumbs')
    for (const key of [...this.thumbJobs.keys()]) {
      if (key.startsWith(prefix)) this.thumbJobs.delete(key)
    }
  }
}
