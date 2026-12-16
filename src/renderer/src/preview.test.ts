import { describe, expect, it, vi, type Mock } from 'vitest'
import { initialState, type Action, type ProgramState } from '../../shared/program'
import type { DeckMeta, SlideMeta } from '../../shared/types'
import { keyToAction } from './model'
import {
  PUT_LIVE_REFUSED,
  audienceSentence,
  createPreviewController,
  previewKey,
  previewMedia,
  previewNote,
  putLiveView,
  reducePreview,
  type PreviewAction,
  type PreviewContext,
  type PreviewController,
  type PreviewPosition
} from './preview'

const slide = (n: number, patch: Partial<SlideMeta> = {}): SlideMeta =>
  ({ file: `00${n}.png`, ...patch }) as SlideMeta
const deck = (id: string, slides: SlideMeta[], patch: Partial<DeckMeta> = {}): DeckMeta =>
  ({ id, name: id.toUpperCase(), slides, ...patch }) as DeckMeta

const decks = [
  deck('a', [slide(1), slide(2), slide(3, { hidden: true }), slide(4)]),
  deck('b', [slide(1), slide(2)])
]
const sections = [{ id: 's', name: 'Talk 2', at: 1 }] as unknown as PreviewContext['sections']
const onAir: ProgramState = {
  ...initialState,
  deckId: 'a',
  index: 1,
  shown: { deckId: 'a', index: 1, file: '002.png' },
  take: 3
}
const ctx: PreviewContext = { decks, sections: [], program: onAir }
const at = (deckId: string, index: number): PreviewPosition => ({
  deckId,
  index,
  file: decks.find((d) => d.id === deckId)!.slides[index].file
})
const run = (
  pos: PreviewPosition | null,
  action: PreviewAction,
  over: Partial<PreviewContext> = {}
): PreviewPosition | null => reducePreview(pos, action, { ...ctx, ...over })

describe('reducePreview', () => {
  it('starts at the slide on air', () => {
    expect(run(null, { type: 'enter' })).toEqual(at('a', 1))
  })

  it('starts at the operator position at STANDBY, else at the first slide', () => {
    const standby = { ...initialState, deckId: 'b', index: 1 }
    expect(run(null, { type: 'enter' }, { program: standby })).toEqual(at('b', 1))
    expect(run(null, { type: 'enter' }, { program: initialState })).toEqual(at('a', 0))
    expect(run(null, { type: 'enter' }, { program: initialState, decks: [] })).toBeNull()
  })

  it('moves inside the deck, skips hidden slides and stops at the ends', () => {
    expect(run(at('a', 1), { type: 'next' })).toEqual(at('a', 3))
    expect(run(at('a', 3), { type: 'prev' })).toEqual(at('a', 1))
    const last = at('a', 3)
    expect(run(last, { type: 'next' })).toBe(last)
  })

  it('does not cross decks with auto advance on', () => {
    const last = at('a', 3)
    expect(run(last, { type: 'next' }, { program: { ...onAir, autoAdvance: true } })).toBe(last)
  })

  it('does not step through the animations of a native slide', () => {
    const native = [
      deck('n', [slide(1, { clicks: 3 }), slide(2)], { playback: 'native', source: 'pptx' })
    ]
    const start = { deckId: 'n', index: 0, file: '001.png' }
    expect(run(start, { type: 'next' }, { decks: native })?.index).toBe(1)
  })

  it('moves by deck, section and slide', () => {
    expect(run(at('a', 1), { type: 'nextDeck' })).toEqual(at('b', 0))
    expect(run(at('b', 1), { type: 'prevDeck' })).toEqual(at('a', 0))
    expect(run(at('a', 1), { type: 'deck', deckId: 'b' })).toEqual(at('b', 0))
    expect(run(at('a', 1), { type: 'slide', index: 3 })).toEqual(at('a', 3))
    expect(run(at('a', 1), { type: 'section', sectionId: 'nope' }, { sections })).toEqual(
      at('a', 1)
    )
  })

  it('does nothing in Live', () => {
    expect(run(null, { type: 'next' })).toBeNull()
    expect(run(null, { type: 'sync' })).toBeNull()
  })

  it('follows its slide through a reorder', () => {
    const moved = [deck('a', [slide(2), slide(1)]), decks[1]]
    expect(run(at('a', 1), { type: 'sync' }, { decks: moved })).toEqual({
      deckId: 'a',
      file: '002.png',
      index: 0
    })
  })

  it('takes the nearest slide when its slide is deleted', () => {
    const shorter = [deck('a', [slide(1), slide(2), slide(3)]), decks[1]]
    expect(run(at('a', 3), { type: 'sync' }, { decks: shorter })?.file).toBe('003.png')
  })

  it('goes back to the slide on air when its deck is deleted, and to Live when none is left', () => {
    expect(run(at('b', 1), { type: 'sync' }, { decks: [decks[0]] })).toEqual(at('a', 1))
    expect(run(at('b', 1), { type: 'sync' }, { decks: [] })).toBeNull()
  })
})

describe('previewKey', () => {
  const target = null
  const owner = (key: string, shiftKey = false): string => {
    const action = keyToAction({ key, shiftKey, target })!
    return previewKey(key, action)?.type ?? `show:${action.type}`
  }

  it.each([
    [' ', false, 'next'],
    ['ArrowRight', false, 'next'],
    ['ArrowDown', false, 'next'],
    ['ArrowLeft', false, 'prev'],
    ['ArrowUp', false, 'prev'],
    ['d', false, 'nextDeck'],
    ['D', true, 'prevDeck'],
    ['n', false, 'nextSection'],
    ['N', true, 'prevSection'],
    ['PageDown', false, 'show:next'],
    ['PageUp', false, 'show:prev'],
    ['b', false, 'show:toggleBlack'],
    ['.', false, 'show:toggleBlack'],
    ['k', false, 'show:toggleKv'],
    ['f', false, 'show:toggleFreeze']
  ])('%j (shift %s) is %s', (key, shift, expected) => {
    expect(owner(key, shift)).toBe(expected)
  })
})

describe('the boundary to Program', () => {
  // One sample per member of the union: a new action without one is a compile error.
  const samples: Record<PreviewAction['type'], PreviewAction> = {
    enter: { type: 'enter' },
    exit: { type: 'exit' },
    sync: { type: 'sync' },
    next: { type: 'next' },
    prev: { type: 'prev' },
    nextDeck: { type: 'nextDeck' },
    prevDeck: { type: 'prevDeck' },
    nextSection: { type: 'nextSection' },
    prevSection: { type: 'prevSection' },
    deck: { type: 'deck', deckId: 'b' },
    section: { type: 'section', sectionId: 's' },
    slide: { type: 'slide', index: 0 }
  }
  const states: [string, ProgramState][] = [
    ['live', onAir],
    ['frozen', { ...onAir, frozen: true }],
    ['black', { ...onAir, black: true }],
    ['KV', { ...onAir, kv: true, kvUrl: 'kv://x' }],
    ['standby', initialState]
  ]

  it.each(states)('no preview action dispatches anything (%s)', (_name, program) => {
    const before = structuredClone(program)
    const dispatch = vi.fn()
    const c = createPreviewController({
      dispatch,
      onError: () => {}
    })
    c.setContext({ decks, sections, program })
    for (const action of Object.values(samples)) {
      c.run({ type: 'enter' })
      c.run(action)
    }
    expect(dispatch).not.toHaveBeenCalled()
    expect(program).toEqual(before)
  })

  const controller = (
    reply: ProgramState | Error
  ): {
    c: PreviewController
    dispatch: Mock<(a: Action) => Promise<ProgramState>>
    onError: Mock
  } => {
    const dispatch = vi.fn<(a: Action) => Promise<ProgramState>>(() =>
      reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply)
    )
    const onError = vi.fn()
    const c = createPreviewController({ dispatch, onError })
    c.setContext(ctx)
    c.run({ type: 'enter' })
    c.run({ type: 'deck', deckId: 'b' })
    return { c, dispatch, onError }
  }
  const settle = (): Promise<void> => new Promise((r) => setTimeout(r))

  it('Put live makes exactly one call, with take, and returns to Live', async () => {
    const { c, dispatch } = controller({
      ...onAir,
      deckId: 'b',
      index: 0,
      shown: { deckId: 'b', index: 0, file: '001.png' }
    })
    c.putLive()
    c.putLive()
    await settle()
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch).toHaveBeenCalledWith({ type: 'take', deckId: 'b', file: '001.png' })
    expect(c.get()).toBeNull()
  })

  it('stays in Preview and says so when a gate refuses the take', async () => {
    const { c, onError } = controller(onAir)
    c.putLive()
    await settle()
    expect(c.get()).toEqual(at('b', 0))
    expect(onError).toHaveBeenCalledWith(PUT_LIVE_REFUSED)
  })

  it('stays in Preview when the call fails', async () => {
    const { c, onError } = controller(new Error('no window'))
    c.putLive()
    await settle()
    expect(c.get()).not.toBeNull()
    expect(onError).toHaveBeenCalledWith('no window')
  })
})

describe('putLiveView', () => {
  const view = (patch: Partial<ProgramState>, pos = at('a', 1)): string =>
    putLiveView({ ...onAir, ...patch }, pos, decks[0], {}).label

  it.each<[string, Partial<ProgramState>, PreviewPosition]>([
    ['On air', {}, at('a', 1)],
    ['Put live', {}, at('a', 3)],
    ['Put live, Black off', { black: true }, at('a', 1)],
    ['Put live, KV off', { kv: true, kvUrl: 'kv://x' }, at('a', 3)],
    ['Put live, unfreeze', { frozen: true }, at('a', 1)],
    ['Put live, Black off, unfreeze', { black: true, frozen: true }, at('a', 3)]
  ])('%s', (label, patch, pos) => {
    expect(view(patch, pos)).toBe(label)
  })

  it('is disabled for a web page that is not ready', () => {
    const web = deck('w', [slide(1)], { source: 'web' })
    const pos = { deckId: 'w', file: '001.png', index: 0 }
    expect(putLiveView(onAir, pos, web, { w: 'loading' })).toEqual({
      label: 'Web page not ready',
      disabled: true
    })
    expect(putLiveView(onAir, pos, web, { w: 'ready' }).disabled).toBe(false)
  })
})

describe('audienceSentence', () => {
  it.each<[Partial<ProgramState>, boolean, string]>([
    [{}, false, 'The audience still sees A, slide 2.'],
    [{}, true, 'Audience sees slide 2.'],
    [{ black: true }, false, 'The audience sees black.'],
    [{ kv: true, kvUrl: 'kv://x' }, false, 'The audience sees the key visual.'],
    [{ shown: null }, false, 'Nothing is on air.'],
    [{ shown: { deckId: 'other', index: 4, file: 'x' } }, false, 'The audience still sees slide 5.']
  ])('%j short=%s', (patch, short, text) => {
    expect(audienceSentence({ ...onAir, ...patch }, decks, short)).toBe(text)
  })
})

describe('previewMedia', () => {
  const pos = { deckId: 'x', index: 0, file: '001.png' }

  it.each([
    ['a native PowerPoint slide', deck('x', [slide(1)], { playback: 'native', source: 'pptx' })],
    ['a web page', deck('x', [slide(1)], { source: 'web' })],
    ['a video slide', deck('x', [slide(1, { video: '001.mp4' })], { source: 'media' })]
  ])('is a still picture for %s', (_name, d) => {
    expect(previewMedia(d, pos, 0)?.kind).toBe('image')
  })

  it('draws a vector PDF page', () => {
    expect(
      previewMedia(deck('x', [slide(1)], { source: 'pdf', playback: 'vector' }), pos, 0)?.kind
    ).toBe('pdf')
  })
})

describe('previewNote', () => {
  it.each([
    [deck('x', [slide(1)], { source: 'web' }), 'Snapshot. Use Prepare to work in the page.'],
    [
      deck('x', [slide(1, { video: 'v.mp4', duration: 75 })]),
      'Video, 1:15. It plays once it is live.'
    ],
    [deck('x', [slide(1, { clicks: 2 })]), "Animations don't play here."],
    [deck('x', [slide(1)]), null]
  ])('%#', (d, text) => {
    expect(previewNote(d, 0)).toBe(text)
  })
})
