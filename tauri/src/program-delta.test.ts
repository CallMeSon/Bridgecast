import { describe, expect, it } from 'vitest'
import { initialState, type ProgramState } from '../../src/shared/program'
import {
  ProgramDeltaReceiver,
  applyDeltaFieldsUnsafe,
  type ProgramDeltaWire,
  type ProgramFullWire
} from './program-delta'

function makeBase(): ProgramState {
  return {
    ...initialState,
    deckId: 'deck-1',
    index: 0,
    shown: {
      deckId: 'deck-1',
      index: 0,
      file: '001.png',
      fit: 'fit',
      audio: { volume: 100, muted: false },
      step: 0,
      playback: 'images'
    },
    take: 1,
    airEvent: 'ev-1'
  }
}

describe('ProgramDeltaReceiver (real tauri-api.ts receiver)', () => {
  const full0: ProgramFullWire = { kind: 'full', v: 1, state: makeBase() }
  const d2: ProgramDeltaWire = {
    kind: 'delta',
    base: 1,
    v: 2,
    set: { index: 1, take: 2 },
    shownSet: { index: 1, file: '002.png' }
  }
  const d3: ProgramDeltaWire = {
    kind: 'delta',
    base: 2,
    v: 3,
    set: { black: true }
  }
  const d4: ProgramDeltaWire = {
    kind: 'delta',
    base: 3,
    v: 4,
    set: { index: 2, take: 3 },
    shownSet: { index: 2, file: '003.png' }
  }

  it('reconstructs state in order and handles field removal (unset / shownUnset)', () => {
    const rx = new ProgramDeltaReceiver()
    expect(rx.applyWire(full0).kind).toBe('ok')
    expect(rx.applyWire(d2).kind).toBe('ok')
    const r3 = rx.applyWire(d3)
    expect(r3.kind).toBe('ok')
    const r4 = rx.applyWire(d4)
    expect(r4.kind).toBe('ok')
    if (r4.kind === 'ok') {
      expect(r4.state.black).toBe(true)
      expect(r4.state.shown?.file).toBe('003.png')
    }
    const unsetRes = rx.applyWire({
      kind: 'delta',
      base: 4,
      v: 5,
      set: { media: { playing: true, at: 0, since: 1, loop: false, seek: 0, duration: 10 } }
    })
    expect(unsetRes.kind).toBe('ok')
    const dropMedia = rx.applyWire({ kind: 'delta', base: 5, v: 6, unset: ['media'] })
    expect(dropMedia.kind).toBe('ok')
    if (dropMedia.kind === 'ok') {
      expect('media' in dropMedia.state).toBe(false)
    }
  })

  it('late-joining window: unguarded delta corrupts state; guarded receiver triggers resync', () => {
    const corrupted = applyDeltaFieldsUnsafe(initialState, d4)
    expect(corrupted.black).toBe(false)
    expect(corrupted.shown).toBeNull()

    const rx = new ProgramDeltaReceiver()
    expect(rx.applyWire(d4)).toEqual({ kind: 'resync', reason: 'late' })
    expect(rx.current().state).toBeNull()

    // Authoritative getSession() resyncs cleanly.
    const latest: ProgramState = {
      ...makeBase(),
      index: 2,
      take: 3,
      black: true,
      shown: { ...makeBase().shown!, index: 2, file: '003.png' }
    }
    expect(rx.applySession(latest, 4)).toBe(true)
    expect(rx.current().state?.black).toBe(true)
    expect(rx.current().state?.shown?.file).toBe('003.png')
  })

  it('missed one message: unguarded delta puts live slide on air instead of BLACK; guarded receiver resyncs', () => {
    const after2 = applyDeltaFieldsUnsafe(makeBase(), d2)
    // d3 (black = true) missed; applying d4 directly leaves black = false!
    const corrupted = applyDeltaFieldsUnsafe(after2, d4)
    expect(corrupted.shown?.file).toBe('003.png')
    expect(corrupted.black).toBe(false)

    const rx = new ProgramDeltaReceiver()
    rx.applyWire(full0)
    rx.applyWire(d2)
    expect(rx.applyWire(d4)).toEqual({ kind: 'resync', reason: 'gap' })
    // Does not mutate state to a corrupt hybrid while awaiting resync.
    expect(rx.current().state?.shown?.file).toBe('002.png')
  })

  it('out-of-order messages: unguarded delta reverts to older slide; guarded receiver refuses regression', () => {
    const after1 = makeBase()
    const after4 = applyDeltaFieldsUnsafe(after1, d4)
    const regressed = applyDeltaFieldsUnsafe(after4, d2)
    expect(regressed.shown?.file).toBe('002.png')

    const rx = new ProgramDeltaReceiver()
    rx.applyWire(full0)
    // d4 arrives before d2 -> gap detected -> resync to v4 -> late d2 is dropped as stale.
    expect(rx.applyWire(d4)).toEqual({ kind: 'resync', reason: 'gap' })
    const latest: ProgramState = {
      ...makeBase(),
      index: 2,
      take: 3,
      black: true,
      shown: { ...makeBase().shown!, index: 2, file: '003.png' }
    }
    rx.applySession(latest, 4)
    expect(rx.applyWire(d2)).toEqual({ kind: 'stale' })
    expect(rx.applySession(makeBase(), 1)).toBe(false)
    expect(rx.current().state?.shown?.file).toBe('003.png')
  })
})
