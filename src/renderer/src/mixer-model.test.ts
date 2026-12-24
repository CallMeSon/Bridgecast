import { describe, expect, it } from 'vitest'
import type { DeckMeta } from '../../shared/types'
import { buildStrips, faderStep } from './mixer-model'

const deck = (id: string, extra: Partial<DeckMeta> = {}): DeckMeta => ({
  id,
  name: id,
  source: 'pptx',
  width: 1920,
  height: 1080,
  slides: [{ file: '001.png', notes: '' }],
  ...extra
})

describe('buildStrips', () => {
  const three = [deck('a'), deck('b'), deck('c')]

  it('keeps library order and marks only the on-air deck', () => {
    const s = buildStrips(three, 'b', 'pipe')
    expect(s.map((x) => x.deckId)).toEqual(['a', 'b', 'c'])
    expect(s.map((x) => x.onAir)).toEqual([false, true, false])
  })

  it('no strip is on air when the shown deck is not in the event', () => {
    expect(buildStrips(three, 'other', 'pipe').every((x) => !x.onAir)).toBe(true)
    expect(buildStrips(three, null, 'pipe').every((x) => !x.onAir)).toBe(true)
  })

  it('a deck with an older save and no audio field gets volume 100, muted false', () => {
    const [s] = buildStrips([deck('a')], null, 'pipe')
    expect(s.volume).toBe(100)
    expect(s.muted).toBe(false)
  })

  it('hasSound is true for native, video, media and web decks only', () => {
    const [native, video, media, web, plain, pdf] = buildStrips(
      [
        deck('n', { playback: 'native' }),
        deck('v', { slides: [{ file: '1.png', notes: '', video: '1.mp4' }] }),
        deck('m', { source: 'media' }),
        deck('w', { source: 'web' }),
        deck('p'),
        deck('f', { source: 'pdf', playback: 'vector' })
      ],
      null,
      'pipe'
    )
    expect([native, video, media, web].map((x) => x.hasSound)).toEqual([true, true, true, true])
    expect([plain, pdf].map((x) => x.hasSound)).toEqual([false, false])
  })

  it('boostBlocked is true only for a native deck while the route is fallback or device', () => {
    const native = [deck('n', { playback: 'native' })]
    expect(buildStrips(native, null, 'fallback')[0].boostBlocked).toBe(true)
    expect(buildStrips(native, null, 'device')[0].boostBlocked).toBe(true)
    expect(buildStrips(native, null, 'pipe')[0].boostBlocked).toBe(false)
    expect(buildStrips(native, null, 'monitor')[0].boostBlocked).toBe(false)
    expect(buildStrips([deck('x')], null, 'fallback')[0].boostBlocked).toBe(false)
  })

  it('boostBlocked covers a web deck while this PC is where its boost would be heard', () => {
    const decks = [deck('w', { source: 'web' }), deck('x')]
    expect(buildStrips(decks, null, 'none', true).map((s) => s.boostBlocked)).toEqual([true, false])
    expect(buildStrips(decks, null, 'none', false)[0].boostBlocked).toBe(false)
  })

  it('empty deck list gives an empty strip list', () => {
    expect(buildStrips([], 'a', 'pipe')).toEqual([])
  })
})

describe('faderStep', () => {
  it('steps 1 with arrows and 10 with pages, clamped', () => {
    expect(faderStep(100, 'ArrowUp', 400)).toBe(101)
    expect(faderStep(100, 'PageUp', 400)).toBe(110)
    expect(faderStep(395, 'PageUp', 400)).toBe(400)
    expect(faderStep(3, 'PageDown', 400)).toBe(0)
    expect(faderStep(100, 'ArrowDown', 400)).toBe(99)
    expect(faderStep(0, 'ArrowDown', 400)).toBe(0)
    expect(faderStep(100, 'ArrowUp', 100)).toBe(100)
  })
})
