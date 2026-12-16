// The Preview switch: a position the operator looks at while the show keeps running. It lives in
// the operator window only. Nothing here reaches Program except `putLive`, which sends one `take`.
import { playbackOf } from '../../shared/playback'
import { initialState, kvOnAir, reduce, type Action, type ProgramState } from '../../shared/program'
import type { DeckMeta, SectionMeta } from '../../shared/types'
import type { WebStatus } from '../../shared/web'
import { errorMessage, outputSource, type OutputMedia } from './model'

/** The previewed slide. `index` is where `file` was last seen, for when the slide is deleted. */
export type PreviewPosition = { deckId: string; file: string; index: number }

export type PreviewAction =
  | {
      type:
        | 'enter'
        | 'exit'
        | 'sync'
        | 'next'
        | 'prev'
        | 'nextDeck'
        | 'prevDeck'
        | 'nextSection'
        | 'prevSection'
    }
  | { type: 'deck'; deckId: string }
  | { type: 'section'; sectionId: string }
  | { type: 'slide'; index: number }

export interface PreviewContext {
  decks: DeckMeta[]
  sections: SectionMeta[]
  program: ProgramState
}

function at(deck: DeckMeta, index: number): PreviewPosition | null {
  const slide = deck.slides[index]
  return slide ? { deckId: deck.id, file: slide.file, index } : null
}

/** The slide on air, else the operator position, else the first slide of the event. */
function startAt({ decks, program }: PreviewContext): PreviewPosition | null {
  const { shown } = program
  const air = shown && decks.find((d) => d.id === shown.deckId)
  if (air) {
    const i = air.slides.findIndex((s) => s.file === shown.file)
    if (i >= 0) return at(air, i)
  }
  const operator = decks.find((d) => d.id === program.deckId)
  const here = operator && at(operator, program.index)
  if (here) return here
  const first = decks.find((d) => d.slides.length > 0)
  return first ? at(first, 0) : null
}

/** `pos` in the decks as they are now: the same file, else its nearest neighbour, else a new start. */
function locate(pos: PreviewPosition, ctx: PreviewContext): PreviewPosition | null {
  const deck = ctx.decks.find((d) => d.id === pos.deckId)
  if (!deck || deck.slides.length === 0) return startAt(ctx)
  const i = deck.slides.findIndex((s) => s.file === pos.file)
  if (i === pos.index) return pos
  return at(deck, i >= 0 ? i : Math.min(pos.index, deck.slides.length - 1))
}

function programMove(action: PreviewAction): Action | null {
  switch (action.type) {
    case 'deck':
      return { type: 'selectDeck', deckId: action.deckId }
    case 'section':
      return { type: 'selectSection', sectionId: action.sectionId }
    case 'slide':
      return { type: 'goto', index: action.index }
    case 'next':
    case 'prev':
    case 'nextDeck':
    case 'prevDeck':
    case 'nextSection':
    case 'prevSection':
      return { type: action.type }
    default:
      return null
  }
}

/** Null is Live. Returns the same object when nothing changes. */
export function reducePreview(
  pos: PreviewPosition | null,
  action: PreviewAction,
  ctx: PreviewContext
): PreviewPosition | null {
  if (action.type === 'exit') return null
  if (action.type === 'enter') return pos ?? startAt(ctx)
  if (!pos) return null
  const here = locate(pos, ctx)
  const move = programMove(action)
  if (!here || !move) return here
  // The Program reducer already knows how to move through decks, sections and hidden slides.
  // It runs on a throwaway state, so only the resulting position is kept.
  const scratch: ProgramState = {
    ...initialState,
    deckId: here.deckId,
    index: here.index,
    shown: { deckId: here.deckId, index: here.index, file: here.file }
  }
  const next = reduce(scratch, move, ctx.decks, ctx.sections)
  if (next.deckId === here.deckId && next.index === here.index) return here
  const deck = ctx.decks.find((d) => d.id === next.deckId)
  return (deck && at(deck, next.index)) || here
}

/** What a shortcut does while Preview is on; null means it acts on the show, as in Live. */
export function previewKey(key: string, action: Action): PreviewAction | null {
  // PageUp and PageDown are what presentation clickers send.
  if (key === 'PageDown' || key === 'PageUp') return null
  switch (action.type) {
    case 'next':
    case 'prev':
    case 'nextDeck':
    case 'prevDeck':
    case 'nextSection':
    case 'prevSection':
      return { type: action.type }
    default:
      return null
  }
}

export const PUT_LIVE_REFUSED = 'The slide could not be put live. The audience sees what it saw.'

export interface PreviewController {
  get(): PreviewPosition | null
  /** The decks and Program state the next action is resolved against. */
  setContext(context: PreviewContext): void
  subscribe(changed: () => void): () => void
  run(action: PreviewAction): void
  putLive(): void
}

export function createPreviewController(deps: {
  dispatch(action: Action): Promise<ProgramState>
  onError(message: string | null): void
}): PreviewController {
  let pos: PreviewPosition | null = null
  let context: PreviewContext = { decks: [], sections: [], program: initialState }
  let taking = false
  const listeners = new Set<() => void>()
  const run = (action: PreviewAction): void => {
    const next = reducePreview(pos, action, context)
    if (next === pos) return
    pos = next
    for (const cb of listeners) cb()
  }
  return {
    get: () => pos,
    setContext(next) {
      context = next
    },
    subscribe(changed) {
      listeners.add(changed)
      return () => listeners.delete(changed)
    },
    run,
    putLive() {
      if (!pos || taking) return
      const { deckId, file } = pos
      taking = true
      deps
        .dispatch({ type: 'take', deckId, file })
        .then(
          (s) => {
            const onAir =
              s.shown?.deckId === deckId && s.shown.file === file && !s.frozen && !s.black && !s.kv
            if (onAir) run({ type: 'exit' })
            deps.onError(onAir ? null : PUT_LIVE_REFUSED)
          },
          (e: unknown) => deps.onError(errorMessage(e))
        )
        .finally(() => {
          taking = false
        })
    }
  }
}

export function putLiveView(
  program: ProgramState,
  pos: PreviewPosition,
  deck: DeckMeta | undefined,
  webStatuses: Record<string, WebStatus>
): { label: string; disabled: boolean } {
  const same = program.shown?.deckId === pos.deckId && program.shown.file === pos.file
  if (same && !program.frozen && !program.black && !kvOnAir(program)) {
    return { label: 'On air', disabled: true }
  }
  if (deck?.source === 'web' && webStatuses[deck.id] !== 'ready') {
    return { label: 'Web page not ready', disabled: true }
  }
  const ends = [
    program.black && 'Black off',
    program.kv && 'KV off',
    program.frozen && 'unfreeze'
  ].filter(Boolean)
  return { label: ['Put live', ...ends].join(', '), disabled: false }
}

/** The notice's first line: what the audience sees. `short` fits a narrow Program panel. */
export function audienceSentence(program: ProgramState, decks: DeckMeta[], short: boolean): string {
  const { shown } = program
  if (program.black) return 'The audience sees black.'
  if (kvOnAir(program)) return 'The audience sees the key visual.'
  if (!shown) return 'Nothing is on air.'
  const deck = decks.find((d) => d.id === shown.deckId)
  if (shown.web)
    return short || !deck ? 'Audience sees the web page.' : `The audience still sees ${deck.name}.`
  const slide = `slide ${shown.index + 1}`
  if (short) return `Audience sees ${slide}.`
  return deck
    ? `The audience still sees ${deck.name}, ${slide}.`
    : `The audience still sees ${slide}.`
}

/**
 * The previewed slide as a still picture: a PDF page or the slide's PNG. Never a video, a web
 * capture or the PowerPoint window, so looking at a slide starts nothing.
 */
export function previewMedia(
  deck: DeckMeta,
  pos: PreviewPosition,
  version: number
): OutputMedia | null {
  const vector = playbackOf(deck) === 'vector' && !deck.slides[pos.index]?.video
  return outputSource(
    {
      ...initialState,
      shown: {
        deckId: deck.id,
        index: pos.index,
        file: pos.file,
        fit: deck.fit,
        playback: vector ? 'vector' : 'images'
      }
    },
    version
  )
}

/** One line under the picture for what a still cannot show. */
export function previewNote(deck: DeckMeta, index: number): string | null {
  if (deck.source === 'web') return 'Snapshot. Use Prepare to work in the page.'
  const slide = deck.slides[index]
  if (slide?.video) {
    const d = slide.duration
    if (typeof d !== 'number' || !(d > 0)) return 'Video. It plays once it is live.'
    const s = Math.round(d)
    return `Video, ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}. It plays once it is live.`
  }
  if (slide?.clicks) return "Animations don't play here."
  return null
}
