import type { DeckMeta, Playback, SectionMeta } from './types'
import { playbackOf } from './playback'
import { segmentsOf } from './sections'
import { ZOOM_OFF, ZOOM_STEP, clampZoom, zoomBy, panBy, centreOn, type Zoom } from './zoom'
import { DEFAULT_CANVAS, sanitizeFit, type DeckFit, type ResolvedCanvas } from './canvas'
import { DEFAULT_DECK_AUDIO, sanitizeDeckAudio, type DeckAudio } from './audio-levels'
import { mediaEnded, mediaPosition, startClock, type MediaClock } from './media'

/**
 * The slide on the output. `file` is the slide's image in its deck and never
 * changes for that slide; `index` is where it currently sits in the deck. After
 * the deck's slides are reordered `shown` follows the slide (same file, new
 * index), so the output keeps showing the same image.
 */
export interface ShownSlide {
  deckId: string
  index: number
  file: string
  /** The slide's MP4 in its deck, when it is a video slide. */
  video?: string
  /**
   * How the slide's deck fills the canvas and how loud its video plays. Copied
   * from the deck when the slide goes live and refreshed by `locateShown`, so
   * changing them never changes `take`. Absent on state from before they existed.
   */
  fit?: DeckFit
  audio?: DeckAudio
  /** Set when the slide is the page of a web deck. */
  web?: { deckId: string }
  /** Animation step inside the slide (0 or absent = nothing built yet); only native playback has steps. */
  step?: number
  /**
   * How the slide plays: the deck's mode, or 'images' while a native deck has
   * fallen back (engine not ready or failed). Absent on state from before it existed.
   */
  playback?: Playback
  /**
   * The deck went on air before its slide show was ready and nobody has moved since: the slide
   * show starts this slide from its beginning, so that its animations can play.
   */
  fromStart?: true
}

export interface ProgramState {
  deckId: string | null
  index: number
  shown: ShownSlide | null
  frozen: boolean
  black: boolean
  /**
   * The event's KV image is on the output (operator pressed KV). Never on with
   * `black`. While STANDBY the KV also shows by itself, without this flag.
   */
  kv: boolean
  /**
   * URL of the active event's KV image, or null. Set by main from the event's
   * KV, never by the reducer.
   */
  kvUrl: string | null
  transition: 'cut' | 'fade'
  /**
   * Next on the last slide goes on to the next deck (and Prev on the first
   * slide back to the previous one). Off: navigation stays inside the live
   * deck, so a speaker's clicker cannot run into the next presentation.
   */
  autoAdvance: boolean
  /**
   * Counts every take (a slide put live, also the one already live), so a video
   * slide replays on a repeated take. Not changed by freeze, black, KV, etc.
   */
  take: number
  /**
   * The live web page lost its connection and the output holds its last good
   * frame. Set by main, never by the reducer; cleared by taking another deck,
   * KV, black or `resumeWeb`.
   */
  webHold: boolean
  /** This session's web pages play on this PC by themselves (WebView2). Set by main. */
  webPageSounds: boolean
  /**
   * The canvas of the active event (its override, else the machine default).
   * Set by main, never by the reducer.
   */
  canvas: ResolvedCanvas
  /**
   * The event the output belongs to: the event of the slide on air, of the KV
   * on air, or (at STANDBY) of the last one. Set by main, never by the reducer.
   */
  airEvent: string | null
  /** Zoom of the live picture; reset by every take and Off air. Set only by the zoom actions. */
  zoom: Zoom
  /**
   * The media player clock while a media deck's video is on air (`shown`); absent otherwise.
   * A new take starts it from 0; only the media actions change it after that.
   */
  media?: MediaClock
}

export type Action =
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'goto'; index: number }
  | { type: 'selectDeck'; deckId: string }
  /** Put one slide, by deck and file, on air (Put live). Ends Black, KV and Freeze. */
  | { type: 'take'; deckId: string; file: string }
  | { type: 'toggleFreeze' }
  | { type: 'toggleBlack' }
  | { type: 'toggleKv' }
  /** The output goes to STANDBY on purpose (Off air); the operator position stays. */
  | { type: 'offAir' }
  | { type: 'setTransition'; transition: 'cut' | 'fade' }
  | { type: 'setAutoAdvance'; on: boolean }
  | { type: 'nextSection' }
  | { type: 'prevSection' }
  | { type: 'selectSection'; sectionId: string }
  | { type: 'nextDeck' }
  | { type: 'prevDeck' }
  | { type: 'resumeWeb' }
  | { type: 'enginePosition'; deckId: string; index: number; step: number }
  | { type: 'nativeFallback'; deckId: string }
  | { type: 'resumeNative'; deckId: string }
  | { type: 'zoomIn' }
  | { type: 'zoomOut' }
  | { type: 'zoomPan'; dx: number; dy: number }
  | { type: 'zoomTo'; cx: number; cy: number }
  | { type: 'zoomSet'; scale: number; cx: number; cy: number }
  | { type: 'zoomReset' }
  /** Media player (the media deck on air): play, pause, jump, start over, loop. */
  | { type: 'mediaPlay' }
  | { type: 'mediaPause' }
  | { type: 'mediaSeek'; at: number }
  | { type: 'mediaRestart' }
  | { type: 'mediaLoop'; on: boolean }

type DeckLike = Pick<DeckMeta, 'id' | 'slides' | 'fit' | 'audio'> &
  Partial<Pick<DeckMeta, 'source' | 'web' | 'playback'>>

/**
 * The KV image is on the output: not black, there is a KV, and it was pressed
 * (kv) or nothing is shown (STANDBY shows the KV by itself).
 */
export function kvOnAir(s: ProgramState): boolean {
  return !s.black && s.kvUrl !== null && (s.kv || s.shown === null)
}

/**
 * Whether the zoom is drawn: only on a live slide. KV on air and STANDBY show unzoomed (the
 * zoom value itself stays and returns with the picture); under black there is nothing to see.
 */
export function zoomApplies(s: ProgramState): boolean {
  return s.shown !== null && !kvOnAir(s)
}

export const initialState: ProgramState = {
  deckId: null,
  index: 0,
  shown: null,
  frozen: false,
  black: false,
  kv: false,
  kvUrl: null,
  transition: 'cut',
  autoAdvance: false,
  take: 0,
  webHold: false,
  webPageSounds: false,
  canvas: { ...DEFAULT_CANVAS, origin: 'default' },
  airEvent: null,
  zoom: ZOOM_OFF
}

/** The page on air is heard on this PC's default device without a copy from Bridgecast. */
export function webPagePlaysItself(s: ProgramState): boolean {
  return s.webPageSounds && !!s.shown?.web
}

/**
 * `next`, whose native deck has no slide show yet, as still images. Only a take marks the slide
 * `fromStart`: after a move inside the deck the operator keeps the finished slide they saw.
 */
export function playAsImages(prev: ProgramState, next: ProgramState): ProgramState {
  const shown = next.shown!
  const before = prev.shown
  const fresh =
    !shown.step &&
    (before?.deckId !== shown.deckId ||
      (before.fromStart === true && before.index === shown.index))
  const images: ShownSlide = { ...shown, playback: 'images', step: 0 }
  if (fresh) images.fromStart = true
  return { ...next, shown: images }
}

/** `shown` without its `fromStart` mark (the same object when it has none). */
function withoutStart(shown: ShownSlide): ShownSlide {
  if (!shown.fromStart) return shown
  const rest = { ...shown }
  delete rest.fromStart
  return rest
}

/** Move the operator position (index must exist in deck); `shown` follows unless frozen. */
function moveTo(
  state: ProgramState,
  deck: DeckLike,
  index: number,
  step = 0,
  /** A step inside the live slide is not a new take. */
  newTake = true
): ProgramState {
  const slide = deck.slides[index]
  const playback = playbackOf(deck as DeckMeta)
  const shown: ShownSlide = {
    deckId: deck.id,
    index,
    file: slide.file,
    fit: sanitizeFit(deck.fit),
    audio: sanitizeDeckAudio(deck.audio),
    step: playback === 'native' ? step : 0,
    playback
  }
  if (slide.video) shown.video = slide.video
  if (deck.source === 'web') shown.web = { deckId: deck.id }
  // Taking a deck other than the one on air ends a web hold.
  const leaves = !state.frozen && state.shown?.deckId !== deck.id
  return {
    ...state,
    webHold: leaves ? false : state.webHold,
    deckId: deck.id,
    index,
    shown: state.frozen ? state.shown : shown,
    take: state.frozen || !newTake ? state.take : state.take + 1,
    zoom: state.frozen || !newTake ? state.zoom : ZOOM_OFF
  }
}

/**
 * Index into `segmentsOf(decks, sections)` of the segment holding `deckId`, or -1
 * (no deck, or a deck that is not in `decks`).
 */
export function segmentOfDeck<D extends DeckLike>(
  decks: D[],
  sections: SectionMeta[],
  deckId: string | null
): number {
  if (deckId === null) return -1
  return segmentsOf(decks, sections).findIndex((seg) => seg.decks.some((d) => d.id === deckId))
}

function step(
  state: ProgramState,
  decks: DeckLike[],
  sections: SectionMeta[],
  dir: 1 | -1
): ProgramState {
  // Auto advance runs on through the decks of the live deck's section only.
  const segment = segmentsOf(decks, sections).find((seg) =>
    seg.decks.some((d) => d.id === state.deckId)
  )
  const flat: { deck: DeckLike; index: number }[] = []
  const source =
    state.autoAdvance && segment ? segment.decks : decks.filter((x) => x.id === state.deckId)
  for (const d of source) {
    for (let i = 0; i < d.slides.length; i++) flat.push({ deck: d, index: i })
  }
  const pos = flat.findIndex((p) => p.deck.id === state.deckId && p.index === state.index)
  if (pos < 0) return state
  // Hidden slides are skipped in every mode (the current one may be hidden: it was reached by goto).
  let n = pos + dir
  while (flat[n]?.deck.slides[flat[n].index].hidden) n += dir
  const target = flat[n]
  if (!target) return state
  // Going back lands on a native slide fully built.
  const built = dir === -1 ? clicksOf(target.deck.slides[target.index]) : 0
  return moveTo(state, target.deck, target.index, built)
}

function clicksOf(slide: { clicks?: number } | undefined): number {
  const c = slide?.clicks
  return typeof c === 'number' && Number.isInteger(c) && c > 0 ? c : 0
}

/** The live slide of the operator deck plays natively, so Next/Prev may step inside it. */
function nativeLive(state: ProgramState, decks: DeckLike[]): DeckLike | null {
  const shown = state.shown
  if (state.frozen || !shown || shown.playback !== 'native') return null
  if (shown.deckId !== state.deckId || shown.index !== state.index) return null
  return decks.find((d) => d.id === shown.deckId) ?? null
}

function stepInside(state: ProgramState, decks: DeckLike[], dir: 1 | -1): ProgramState | null {
  const deck = nativeLive(state, decks)
  if (!deck || !state.shown) return null
  const cur = state.shown.step ?? 0
  const clicks = clicksOf(deck.slides[state.index])
  const to = cur + dir
  if (to < 0 || to > clicks) return null
  return moveTo(state, deck, state.index, to, false)
}

/**
 * Puts slide 0 of the first deck with slides in the segment `from + dir`, `from + 2 * dir`, …
 * live (forward from a pending take: `from` itself first). Same state object when there is
 * no such segment.
 */
function jumpSection(
  state: ProgramState,
  decks: DeckLike[],
  sections: SectionMeta[],
  dir: 1 | -1
): ProgramState {
  // Without sections there is nothing to jump between.
  if (sections.length === 0) return state
  const segments = segmentsOf(decks, sections)
  const from =
    state.deckId === null
      ? -1
      : segments.findIndex((seg) => seg.decks.some((d) => d.id === state.deckId))
  // Nothing of these decks is on air yet (STANDBY with a valid position): going
  // forward starts at the position's own segment, so its first slide is not skipped.
  const start = dir === 1 && from >= 0 && pendingTake(state, decks) ? from : from + dir
  for (let i = start; i >= 0 && i < segments.length; i += dir) {
    const deck = segments[i].decks.find((d) => d.slides.length > 0)
    if (deck) return moveTo(state, deck, 0)
  }
  return state
}

/**
 * Where `shown` is now in its deck: the same slide file, at whatever index it
 * has after a reorder, with the deck's current fit and audio; null when the deck
 * or that slide is gone. Returns the same object when nothing changed, and never
 * touches `take` (it is not part of `shown`), so a fit or volume change does not
 * replay a video slide.
 */
export function locateShown(
  shown: ShownSlide | null,
  deck: DeckLike | undefined
): ShownSlide | null {
  if (!shown || !deck || deck.id !== shown.deckId) return null
  const index =
    deck.slides[shown.index]?.file === shown.file
      ? shown.index
      : deck.slides.findIndex((s) => s.file === shown.file)
  if (index < 0) return null
  const fit = sanitizeFit(deck.fit)
  const audio = sanitizeDeckAudio(deck.audio)
  const had = shown.audio ?? DEFAULT_DECK_AUDIO
  if (
    index === shown.index &&
    (shown.fit ?? 'fit') === fit &&
    had.volume === audio.volume &&
    had.muted === audio.muted
  ) {
    return shown
  }
  return { ...shown, index, fit, audio }
}

function isPermutation(order: number[], n: number): boolean {
  return (
    Array.isArray(order) &&
    order.length === n &&
    new Set(order).size === n &&
    order.every((i) => Number.isInteger(i) && i >= 0 && i < n)
  )
}

/**
 * The slides of `deckId` were reordered: `order[newIndex] = oldIndex`. The
 * operator position and `shown` stay on the same slides (their indices are
 * remapped); nothing else changes.
 */
export function followSlideOrder(
  state: ProgramState,
  deckId: string,
  order: number[]
): ProgramState {
  const remap = (i: number): number => {
    const n = order.indexOf(i)
    return n < 0 ? i : n
  }
  let maxIndex = -1
  if (state.deckId === deckId) maxIndex = Math.max(maxIndex, state.index)
  if (state.shown?.deckId === deckId) maxIndex = Math.max(maxIndex, state.shown.index)
  if (maxIndex < 0 || !isPermutation(order, order.length) || maxIndex >= order.length) return state
  const index = state.deckId === deckId ? remap(state.index) : state.index
  const shown =
    state.shown && state.shown.deckId === deckId
      ? { ...state.shown, index: remap(state.shown.index) }
      : state.shown
  if (index === state.index && shown?.index === state.shown?.index) return state
  return { ...state, index, shown }
}

/**
 * True when the output shows nothing from these decks (STANDBY, or a slide left
 * over from another event) while the operator position is valid and not frozen.
 * Then Next/Prev first take the current position live instead of stepping, so
 * the slide at the position is never skipped. Shared with the renderer so the
 * "Slide berikutnya" panel shows what Next will actually put live.
 */
export function pendingTake(state: ProgramState, decks: DeckLike[]): boolean {
  if (state.frozen || state.deckId === null) return false
  const shown = state.shown
  if (shown && decks.some((d) => d.id === shown.deckId)) return false
  const deck = decks.find((d) => d.id === state.deckId)
  return (
    !!deck && Number.isInteger(state.index) && state.index >= 0 && state.index < deck.slides.length
  )
}

/** True when the operator deck is a web deck and the output follows the operator (not frozen). */
function onLiveWebDeck(state: ProgramState, decks: DeckLike[]): boolean {
  if (state.frozen) return false
  return decks.some((d) => d.id === state.deckId && d.source === 'web')
}

/**
 * The arrow key to forward to the page for a Next/Prev action: only while the
 * output shows a web deck that is also the operator deck and not frozen.
 */
export function webKey(
  state: ProgramState,
  decks: DeckLike[],
  action: Action
): 'ArrowRight' | 'ArrowLeft' | null {
  if (action.type !== 'next' && action.type !== 'prev') return null
  if (!state.shown?.web || state.shown.deckId !== state.deckId) return null
  if (!onLiveWebDeck(state, decks)) return null
  return action.type === 'next' ? 'ArrowRight' : 'ArrowLeft'
}

/**
 * Slide 0 of the next (or previous) deck with slides, in event order; same state at the ends.
 * Forward from a pending take (nothing of these decks on air, e.g. after an event switch):
 * the position's own deck first, the deck Next would take.
 */
function stepDeck(state: ProgramState, decks: DeckLike[], dir: 1 | -1): ProgramState {
  const from = decks.findIndex((d) => d.id === state.deckId)
  if (from < 0) return state
  if (dir === 1 && pendingTake(state, decks)) return moveTo(state, decks[from], 0)
  for (let i = from + dir; i >= 0 && i < decks.length; i += dir) {
    if (decks[i].slides.length > 0) return moveTo(state, decks[i], 0)
  }
  return state
}

function takeSlide(
  state: ProgramState,
  decks: DeckLike[],
  deckId: string,
  file: string
): ProgramState {
  const deck = decks.find((d) => d.id === deckId)
  const index = deck ? deck.slides.findIndex((s) => s.file === file) : -1
  if (!deck || index < 0) return state
  const clear = { frozen: false, black: false, kv: false }
  const revealed = state.black || kvOnAir(state)
  // Already the slide behind Black, KV or Freeze: reveal it without a new take, so a video
  // does not replay and an animation does not reset.
  if (state.shown?.deckId === deckId && state.shown.file === file) {
    const same =
      state.deckId === deckId && state.index === index && !state.frozen && !state.black && !state.kv
    if (same) return state
    return { ...state, ...clear, deckId, index, webHold: revealed ? false : state.webHold }
  }
  return moveTo({ ...state, ...clear }, deck, index)
}

/** Apply a zoom change: refused (same object) at STANDBY or when nothing changes. */
function withZoom(state: ProgramState, next: Zoom): ProgramState {
  if (state.shown === null) return state
  const z = clampZoom(next)
  const c = state.zoom
  if (z.scale === c.scale && z.cx === c.cx && z.cy === c.cy) return state
  return { ...state, zoom: z }
}

/**
 * The reducer. `now` (ms since epoch) stamps the media clock; main passes its own time, never
 * one from the renderer. Returns the same object when the action changes nothing.
 */
export function reduce(
  state: ProgramState,
  action: Action,
  decks: DeckLike[],
  sections: SectionMeta[] = [],
  now = Date.now()
): ProgramState {
  if (typeof action.type === 'string' && action.type.startsWith('media'))
    return reduceMedia(state, action, now)
  const next = reduceCore(state, action, decks, sections)
  return next ? withMedia(state, next, decks, now) : next
}

/** A media deck's slide is on air: its clock starts on each new take and goes with the slide. */
function withMedia(
  prev: ProgramState,
  next: ProgramState,
  decks: DeckLike[],
  now: number
): ProgramState {
  const shown = next.shown
  const deck = shown ? decks.find((d) => d.id === shown.deckId) : undefined
  const isMedia = deck?.source === 'media' && !!shown?.video
  if (!isMedia) {
    if (!next.media) return next
    const rest = { ...next }
    delete rest.media
    return rest
  }
  if (next.media && next.take === prev.take) return next
  const duration = deck.slides[shown.index]?.duration
  return { ...next, media: startClock(now, typeof duration === 'number' ? duration : 0) }
}

function reduceMedia(state: ProgramState, action: Action, now: number): ProgramState {
  const m = state.media
  if (!m) return state
  const pos = mediaPosition(m, now)
  const end = m.duration > 0 ? m.duration : Infinity
  switch (action.type) {
    case 'mediaPlay':
      if (m.playing && !mediaEnded(m, now)) return state
      return {
        ...state,
        media: mediaEnded(m, now)
          ? { ...m, playing: true, at: 0, since: now, seek: m.seek + 1 }
          : { ...m, playing: true, at: pos, since: now }
      }
    case 'mediaPause':
      if (!m.playing) return state
      return { ...state, media: { ...m, playing: false, at: pos, since: now } }
    case 'mediaSeek': {
      if (typeof action.at !== 'number' || !Number.isFinite(action.at)) return state
      const at = Math.min(Math.max(0, action.at), end)
      return { ...state, media: { ...m, at, since: now, seek: m.seek + 1 } }
    }
    case 'mediaRestart':
      return { ...state, media: { ...m, playing: true, at: 0, since: now, seek: m.seek + 1 } }
    case 'mediaLoop':
      if (typeof action.on !== 'boolean' || action.on === m.loop) return state
      // Rebased at the current position, so turning loop on after the end does not jump.
      return { ...state, media: { ...m, loop: action.on, at: pos, since: now } }
    default:
      return state
  }
}

function reduceCore(
  state: ProgramState,
  action: Action,
  decks: DeckLike[],
  sections: SectionMeta[]
): ProgramState {
  switch (action.type) {
    case 'next':
    case 'prev':
      if (pendingTake(state, decks)) {
        return moveTo(
          state,
          decks.find((d) => d.id === state.deckId)!,
          state.index
        )
      }
      // A live web page owns its own navigation: Next/Prev never move the position.
      if (onLiveWebDeck(state, decks)) return state
      return (
        stepInside(state, decks, action.type === 'next' ? 1 : -1) ??
        step(state, decks, sections, action.type === 'next' ? 1 : -1)
      )
    case 'enginePosition': {
      // The engine is the truth for where the slideshow is: correct, never a new take.
      const shown = state.shown
      const deck = decks.find((d) => d.id === action.deckId)
      if (!shown || !deck || shown.deckId !== action.deckId || shown.playback !== 'native') {
        return state
      }
      if (!Number.isInteger(action.index) || !Number.isInteger(action.step)) return state
      const slide = deck.slides[action.index]
      if (!slide) return state
      const step = Math.max(0, Math.min(action.step, clicksOf(slide)))
      if (shown.index === action.index && (shown.step ?? 0) === step) return state
      const moved: ShownSlide = { ...shown, index: action.index, file: slide.file, step }
      if (slide.video) moved.video = slide.video
      else delete moved.video
      const own = !state.frozen && state.deckId === action.deckId
      return {
        ...state,
        shown: moved,
        index: own ? action.index : state.index
      }
    }
    case 'nativeFallback': {
      if (state.shown?.deckId !== action.deckId) return state
      // After a failure the slide show comes back with the slide as it was seen: finished.
      const shown = withoutStart(state.shown)
      if (shown.playback === 'native') {
        return { ...state, shown: { ...shown, playback: 'images', step: 0 } }
      }
      return shown === state.shown ? state : { ...state, shown }
    }
    case 'resumeNative': {
      const shown = state.shown
      const deck = decks.find((d) => d.id === action.deckId)
      if (!shown || !deck || shown.deckId !== action.deckId) return state
      if (shown.playback !== 'images' || playbackOf(deck as DeckMeta) !== 'native') return state
      return {
        ...state,
        shown: {
          ...withoutStart(shown),
          playback: 'native',
          step: shown.fromStart ? 0 : clicksOf(deck.slides[shown.index])
        }
      }
    }
    case 'nextDeck':
    case 'prevDeck':
      return stepDeck(state, decks, action.type === 'nextDeck' ? 1 : -1)
    case 'resumeWeb':
      return state.webHold ? { ...state, webHold: false } : state
    case 'goto': {
      const deck = decks.find((d) => d.id === state.deckId)
      if (!deck || !Number.isInteger(action.index)) return state
      if (action.index < 0 || action.index >= deck.slides.length) return state
      return moveTo(state, deck, action.index)
    }
    case 'selectDeck': {
      const deck = decks.find((d) => d.id === action.deckId)
      if (!deck || deck.slides.length === 0) return state
      return moveTo(state, deck, 0)
    }
    case 'take':
      return takeSlide(state, decks, action.deckId, action.file)
    case 'nextSection':
    case 'prevSection':
      return jumpSection(state, decks, sections, action.type === 'nextSection' ? 1 : -1)
    case 'selectSection': {
      if (sections.length === 0) return state
      const seg = segmentsOf(decks, sections).find((x) => x.section?.id === action.sectionId)
      const deck = seg?.decks.find((d) => d.slides.length > 0)
      return deck ? moveTo(state, deck, 0) : state
    }
    case 'toggleFreeze': {
      // Freezing only means something while a slide is on air.
      if (!state.frozen) return state.shown === null ? state : { ...state, frozen: true }
      // Unfreeze: the output stays on the slide that was held, and the operator
      // position returns to it, so Next goes on from what is on air. A live
      // slide outside these decks (or STANDBY): only the freeze is cleared.
      const live = locateShown(
        state.shown,
        decks.find((d) => d.id === state.shown?.deckId)
      )
      if (!live) return { ...state, frozen: false }
      return { ...state, frozen: false, deckId: live.deckId, index: live.index, shown: live }
    }
    case 'toggleBlack':
      return { ...state, black: !state.black, kv: state.black ? state.kv : false, webHold: false }
    case 'toggleKv':
      // Off: the KV on air goes away. At STANDBY the KV shows by itself, so the
      // output only really leaves it when it goes black.
      if (kvOnAir(state)) {
        return {
          ...state,
          kv: false,
          black: state.shown === null ? true : state.black,
          webHold: false
        }
      }
      if (state.kvUrl === null) return state.kv ? { ...state, kv: false, webHold: false } : state
      return { ...state, kv: true, black: false, webHold: false }
    case 'offAir':
      // STANDBY, never Black: the operator position and the air event stay.
      if (
        state.shown === null &&
        !state.black &&
        !state.kv &&
        !state.frozen &&
        !state.webHold &&
        state.zoom.scale === 1
      ) {
        return state
      }
      return {
        ...state,
        shown: null,
        frozen: false,
        black: false,
        kv: false,
        webHold: false,
        zoom: ZOOM_OFF
      }
    case 'zoomIn':
      return withZoom(state, zoomBy(state.zoom, ZOOM_STEP))
    case 'zoomOut':
      return withZoom(state, zoomBy(state.zoom, 1 / ZOOM_STEP))
    case 'zoomReset':
      return withZoom(state, ZOOM_OFF)
    case 'zoomPan':
      if (!Number.isFinite(action.dx) || !Number.isFinite(action.dy)) return state
      return withZoom(state, panBy(state.zoom, action.dx, action.dy))
    case 'zoomTo':
      if (!Number.isFinite(action.cx) || !Number.isFinite(action.cy)) return state
      return withZoom(state, centreOn(state.zoom, action.cx, action.cy))
    case 'zoomSet':
      if (![action.scale, action.cx, action.cy].every(Number.isFinite)) return state
      return withZoom(state, { scale: action.scale, cx: action.cx, cy: action.cy })
    case 'setTransition':
      return { ...state, transition: action.transition }
    case 'setAutoAdvance':
      return typeof action.on === 'boolean' ? { ...state, autoAdvance: action.on } : state
    case 'mediaPlay':
    case 'mediaPause':
    case 'mediaSeek':
    case 'mediaRestart':
    case 'mediaLoop':
      return state
  }
}

/**
 * Re-validate after the decks changed (added, removed, reordered): `shown`
 * follows its slide or is dropped (output goes black) when the slide is gone;
 * the operator position is clamped, or moved to the first ready deck.
 */
export function reconcile(state: ProgramState, decks: DeckLike[]): ProgramState {
  const shown = state.shown
    ? locateShown(
        state.shown,
        decks.find((x) => x.id === state.shown!.deckId)
      )
    : null

  let deckId = state.deckId
  let index = state.index
  const cur = decks.find((d) => d.id === deckId)
  if (!cur || cur.slides.length === 0) {
    const first = decks.find((d) => d.slides.length > 0)
    deckId = first ? first.id : null
    index = 0
  } else if (index >= cur.slides.length) {
    index = cur.slides.length - 1
  } else if (index < 0) {
    index = 0
  }

  // A freeze with nothing on air or no operator deck has nothing to preview.
  const frozen = state.frozen && shown !== null && cur !== undefined
  if (
    deckId === state.deckId &&
    index === state.index &&
    shown === state.shown &&
    frozen === state.frozen
  )
    return state
  const next = { ...state, deckId, index, shown, frozen }
  // The media deck on air is gone: its clock goes with it.
  if (!shown) delete next.media
  return next
}
