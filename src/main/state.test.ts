import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { Library } from './library'
import { AppState } from './state'
import { kvOnAir } from '../shared/program'

let root: string
let src: string

async function addDeck(lib: Library, eventId: string, n: number, name = 'Deck'): Promise<string> {
  const slides = Array.from({ length: n }, (_, i) => {
    const p = path.join(src, `${name}-${i}.png`)
    fs.writeFileSync(p, `png-${i}`)
    return { pngPath: p, notes: `note-${i}` }
  })
  return (await lib.addDeck(eventId, { name, source: 'pdf', width: 1920, height: 1080, slides })).id
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'state-root-'))
  src = fs.mkdtempSync(path.join(os.tmpdir(), 'state-src-'))
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
  fs.rmSync(src, { recursive: true, force: true })
})

describe('AppState', () => {
  it('tells every window that web pages play by themselves, and when they stop', () => {
    const app = new AppState(new Library(root))
    const cb = vi.fn()
    app.onChange(cb)
    app.setWebPageSounds(true)
    app.setWebPageSounds(false)
    expect(cb.mock.calls.map(([s]) => s.webPageSounds)).toEqual([true, false])
  })

  it('starts on the first event with the position on its first ready deck and nothing shown', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d = await addDeck(lib, a.id, 3)
    const app = new AppState(lib)
    expect(app.eventId).toBe(a.id)
    expect(app.state).toMatchObject({ deckId: d, index: 0, shown: null })
  })

  it('zoom actions are committed and broadcast, and the next take resets them', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d = await addDeck(lib, a.id, 3)
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: d })
    const cb = vi.fn()
    app.onChange(cb)
    app.dispatch({ type: 'zoomIn' })
    expect(app.state.zoom.scale).toBeGreaterThan(1)
    expect(cb).toHaveBeenCalledTimes(1)
    app.dispatch({ type: 'zoomPan', dx: 0.2, dy: 0 })
    expect(app.state.zoom.cx).toBeGreaterThan(0.5)
    expect(cb).toHaveBeenCalledTimes(2)
    app.dispatch({ type: 'goto', index: 1 })
    expect(app.state.zoom.scale).toBe(1)
  })

  it('goto on the live slide broadcasts because take changed', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d = await addDeck(lib, a.id, 3)
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: d })
    const cb = vi.fn()
    app.onChange(cb)
    app.dispatch({ type: 'goto', index: 0 })
    expect(cb).toHaveBeenCalledTimes(1)
    expect(app.state.take).toBe(2)
  })

  it('setEvent to another event does not change state.shown', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const b = lib.createEvent('B')
    const da = await addDeck(lib, a.id, 3, 'a')
    const db = await addDeck(lib, b.id, 2, 'b')
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: da })
    app.dispatch({ type: 'next' })
    const shown = app.state.shown
    expect(shown).toMatchObject({ deckId: da, index: 1, file: '002.png' })

    const s = app.setEvent(b.id)
    expect(s.shown).toEqual(shown)
    expect(s).toMatchObject({ deckId: db, index: 0 })
    expect(app.eventId).toBe(b.id)
  })

  it('setEvent to an empty event keeps shown and clears the position', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const b = lib.createEvent('B')
    const da = await addDeck(lib, a.id, 2)
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: da })
    const s = app.setEvent(b.id)
    expect(s.shown).toMatchObject({ deckId: da, index: 0, file: '001.png' })
    expect(s.deckId).toBeNull()
  })

  it('remembers the position per event when switching back', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const b = lib.createEvent('B')
    const da = await addDeck(lib, a.id, 4, 'a')
    await addDeck(lib, b.id, 2, 'b')
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: da })
    app.dispatch({ type: 'goto', index: 2 })
    app.setEvent(b.id)
    const s = app.setEvent(a.id)
    expect(s).toMatchObject({ deckId: da, index: 2 })
  })

  it('setEvent rejects an unknown event', () => {
    const lib = new Library(root)
    lib.createEvent('A')
    const app = new AppState(lib)
    expect(() => app.setEvent('nope')).toThrow()
  })

  it('dispatch next calls onChange once with the new state', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d = await addDeck(lib, a.id, 3)
    const app = new AppState(lib)
    const cb = vi.fn()
    app.onChange(cb)
    const s = app.dispatch({ type: 'next' })
    expect(cb).toHaveBeenCalledTimes(1)
    expect(cb).toHaveBeenCalledWith(s)
    // From STANDBY the first Next takes the current slide live (no skip).
    expect(s).toMatchObject({ deckId: d, index: 0, shown: { deckId: d, index: 0 } })
    expect(app.state).toBe(s)
    const s2 = app.dispatch({ type: 'next' })
    expect(cb).toHaveBeenCalledTimes(2)
    expect(s2).toMatchObject({ deckId: d, index: 1, shown: { deckId: d, index: 1 } })
  })

  it('first Next after switching event takes slide 1 of the new event live', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const b = lib.createEvent('B')
    const da = await addDeck(lib, a.id, 3, 'a')
    const db = await addDeck(lib, b.id, 3, 'b')
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: da })
    app.setEvent(b.id)
    const s = app.dispatch({ type: 'next' })
    expect(s.shown).toMatchObject({ deckId: db, index: 0, file: '001.png' })
  })

  it('does not call onChange when the state does not change', () => {
    const lib = new Library(root)
    lib.createEvent('A')
    const app = new AppState(lib)
    const cb = vi.fn()
    app.onChange(cb)
    app.dispatch({ type: 'next' })
    expect(cb).not.toHaveBeenCalled()
  })

  it('dispatch on an empty event does not throw', () => {
    const lib = new Library(root)
    lib.createEvent('A')
    const app = new AppState(lib)
    expect(() => app.dispatch({ type: 'next' })).not.toThrow()
    expect(() => app.dispatch({ type: 'prev' })).not.toThrow()
    expect(() => app.dispatch({ type: 'toggleBlack' })).not.toThrow()
    expect(app.state.black).toBe(true)
  })

  it('ignores an unknown action type (IPC input)', () => {
    const lib = new Library(root)
    lib.createEvent('A')
    const app = new AppState(lib)
    const before = app.state
    expect(app.dispatch({ type: 'bogus' } as unknown as Parameters<AppState['dispatch']>[0])).toBe(
      before
    )
  })

  it('dispatch with no events at all does not throw', () => {
    const lib = new Library(root)
    const app = new AppState(lib)
    expect(app.eventId).toBeNull()
    expect(() => app.dispatch({ type: 'next' })).not.toThrow()
  })

  it('refresh after a deck is added puts the position on it without showing it', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const app = new AppState(lib)
    const d = await addDeck(lib, a.id, 2)
    const s = app.refresh()
    expect(s).toMatchObject({ deckId: d, index: 0, shown: null })
  })

  it('refresh clears shown when the shown deck was removed', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d1 = await addDeck(lib, a.id, 2, 'one')
    const d2 = await addDeck(lib, a.id, 2, 'two')
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: d1 })
    lib.removeDeck(a.id, d1)
    const s = app.refresh()
    expect(s.shown).toBeNull()
    expect(s.deckId).toBe(d2)
  })

  it('reorderSlides: the live slide stays on the output and the position follows it', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d = await addDeck(lib, a.id, 3)
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: d })
    app.dispatch({ type: 'goto', index: 1 }) // 002.png live
    const cb = vi.fn()
    app.onChange(cb)
    // 002.png moves to the end: [001, 003, 002]
    const s = app.reorderSlides(d, [0, 2, 1])
    expect(s).toMatchObject({
      deckId: d,
      index: 2,
      shown: { deckId: d, index: 2, file: '002.png' }
    })
    expect(lib.slidePath(d, 2)).toBe(path.join(root, 'decks', d, '002.png'))
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('reorderSlides of other slides keeps shown on the same slide and index', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d = await addDeck(lib, a.id, 3)
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: d })
    const before = app.state
    const s = app.reorderSlides(d, [0, 2, 1])
    expect(s).toBe(before)
  })

  it('reorderSlides of a shown deck from another event follows the slide too', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const b = lib.createEvent('B')
    const da = await addDeck(lib, a.id, 3, 'a')
    await addDeck(lib, b.id, 2, 'b')
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: da })
    app.setEvent(b.id)
    const s = app.reorderSlides(da, [2, 1, 0])
    expect(s.shown).toMatchObject({ deckId: da, index: 2, file: '001.png' })
  })

  it('reorderSlides rejects an invalid order and changes nothing', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d = await addDeck(lib, a.id, 3)
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: d })
    const before = app.state
    expect(() => app.reorderSlides(d, [0, 0, 1])).toThrow()
    expect(app.state).toBe(before)
  })

  it('reorder keeps position and shown', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d1 = await addDeck(lib, a.id, 2, 'one')
    const d2 = await addDeck(lib, a.id, 2, 'two')
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: d1 })
    app.dispatch({ type: 'next' })
    const before = app.state
    expect(app.reorder(a.id, [{ deck: d2 }, { deck: d1 }])).toBe(before)
    expect(lib.listEvents()[0].deckIds).toEqual([d2, d1])
  })

  it('removeDeck of the live deck makes the output black', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d1 = await addDeck(lib, a.id, 2, 'one')
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: d1 })
    const s = app.removeDeck(a.id, d1)
    expect(s).toMatchObject({ deckId: null, index: 0, shown: null })
  })

  it('a removed deck leaves the output although its files are still there', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d = await addDeck(lib, a.id, 1)
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: d })
    const folder = path.join(root, 'decks', d)
    fs.cpSync(folder, path.join(src, 'kept'), { recursive: true })
    lib.removeDeck(a.id, d)
    fs.cpSync(path.join(src, 'kept'), folder, { recursive: true })
    expect(app.refresh().shown).toBeNull()
  })

  describe('KV', () => {
    const img = (name: string): string => {
      const p = path.join(src, name)
      fs.writeFileSync(p, 'kv')
      return p
    }

    it('kvUrl follows the active event KV: start, setKv, clearKv', () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const app = new AppState(lib)
      expect(app.state).toMatchObject({ kv: false, kvUrl: null })
      const seen: (string | null)[] = []
      app.onChange((s) => seen.push(s.kvUrl))
      const ev = app.setKv(a.id, img('a.png'))
      expect(app.state.kvUrl).toBe(`slide://kv/${a.id}/${ev.kv}`)
      expect(seen).toEqual([app.state.kvUrl])
      const ev2 = app.setKv(a.id, img('b.png'))
      expect(app.state.kvUrl).toBe(`slide://kv/${a.id}/${ev2.kv}`)
      expect(ev2.kv).not.toBe(ev.kv)
      app.clearKv(a.id)
      expect(app.state.kvUrl).toBeNull()
    })

    it('starts with the KV of the first event', () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const kv = lib.setKv(a.id, img('a.png')).kv
      expect(new AppState(lib).state.kvUrl).toBe(`slide://kv/${a.id}/${kv}`)
    })

    it('setEvent applies the new event KV when the KV is not on air', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      const kvA = lib.setKv(a.id, img('a.png')).kv
      const app = new AppState(lib)
      await addDeck(lib, a.id, 2)
      app.refresh()
      app.dispatch({ type: 'next' }) // LIVE slide, KV not on air
      app.setEvent(b.id)
      expect(app.state.kvUrl).toBeNull()
      app.setEvent(a.id)
      expect(app.state.kvUrl).toBe(`slide://kv/${a.id}/${kvA}`)
    })

    it('setEvent shows the selected event own KV at STANDBY (1 event = 1 KV)', () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      const kvA = lib.setKv(a.id, img('a.png')).kv
      const kvB = lib.setKv(b.id, img('b.png')).kv
      const app = new AppState(lib)
      app.setEvent(b.id)
      expect(app.state.kvUrl).toBe(`slide://kv/${b.id}/${kvB}`)
      app.setEvent(a.id)
      expect(app.state.kvUrl).toBe(`slide://kv/${a.id}/${kvA}`)
    })

    it('setEvent to an event without a KV releases the previous event KV', () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      lib.setKv(a.id, img('a.png'))
      const app = new AppState(lib)
      app.setEvent(b.id)
      expect(app.state).toMatchObject({ kvUrl: null, airEvent: a.id })
      expect(kvOnAir(app.state)).toBe(false)
    })

    it('setEvent keeps a KV pressed while a slide was on air', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      const kvA = lib.setKv(a.id, img('a.png')).kv
      const kvB = lib.setKv(b.id, img('b.png')).kv
      const app = new AppState(lib)
      await addDeck(lib, a.id, 2)
      app.refresh()
      app.dispatch({ type: 'next' }) // A live
      app.dispatch({ type: 'toggleKv' }) // pressed: A's KV on air
      app.setEvent(b.id)
      expect(app.state).toMatchObject({ kv: true, kvUrl: `slide://kv/${a.id}/${kvA}` })
      app.dispatch({ type: 'toggleKv' }) // off: B's KV ready for K
      expect(app.state).toMatchObject({ kv: false, kvUrl: `slide://kv/${b.id}/${kvB}` })
    })

    it('dispatch off the KV applies the active event KV', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      lib.setKv(a.id, img('a.png'))
      const kvB = lib.setKv(b.id, img('b.png')).kv
      await addDeck(lib, a.id, 2)
      const app = new AppState(lib)
      app.dispatch({ type: 'next' })
      app.dispatch({ type: 'toggleKv' }) // forced KV of A
      app.setEvent(b.id)
      const urlA = app.state.kvUrl
      expect(urlA).toContain(a.id)
      app.dispatch({ type: 'toggleKv' }) // off: back to the slide, B's KV applied
      expect(app.state).toMatchObject({ kv: false, kvUrl: `slide://kv/${b.id}/${kvB}` })
    })

    it('setKv/clearKv on another event leave the active event KV alone', () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      const kvA = lib.setKv(a.id, img('a.png')).kv
      const urlA = `slide://kv/${a.id}/${kvA}`
      const app = new AppState(lib)
      app.setEvent(b.id) // B is the event being worked on
      const kvB = app.setKv(b.id, img('b.png')).kv
      expect(app.state.kvUrl).toBe(`slide://kv/${b.id}/${kvB}`)
      app.clearKv(b.id)
      expect(app.state).toMatchObject({ black: true, kvUrl: null })
      app.setKv(a.id, img('a2.png')) // A's own image; B is still active
      expect(app.state.kvUrl).toBeNull()
      app.setEvent(a.id)
      expect(app.state.kvUrl).not.toBe(urlA)
      expect(app.state.kvUrl).toContain(a.id)
    })

    it('clearKv of another event KV at STANDBY leaves the active picture alone', () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      lib.setKv(a.id, img('a.png'))
      const kvB = lib.setKv(b.id, img('b.png')).kv
      const app = new AppState(lib)
      app.setEvent(b.id)
      app.clearKv(a.id) // A is not the event being worked on
      expect(app.state).toMatchObject({
        kv: false,
        black: false,
        kvUrl: `slide://kv/${b.id}/${kvB}`
      })
    })

    it('clearKv of the active KV at STANDBY goes black; with a slide LIVE it just turns off', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      lib.setKv(a.id, img('a.png'))
      await addDeck(lib, a.id, 2)
      const app = new AppState(lib)
      app.clearKv(a.id)
      expect(app.state).toMatchObject({ kv: false, black: true, kvUrl: null })
      app.dispatch({ type: 'toggleBlack' })
      app.setKv(a.id, img('b.png'))
      app.dispatch({ type: 'next' })
      app.dispatch({ type: 'toggleKv' })
      expect(app.state.kv).toBe(true)
      app.clearKv(a.id)
      expect(app.state).toMatchObject({ kv: false, black: false, kvUrl: null })
    })

    it('setKv on another event does not touch the active kvUrl', () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      const app = new AppState(lib)
      app.setKv(b.id, img('b.png'))
      expect(app.eventId).toBe(a.id)
      expect(app.state.kvUrl).toBeNull()
    })

    it('a new event starts without the previous event KV', () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      lib.setKv(a.id, img('a.png'))
      const app = new AppState(lib)
      expect(app.state.kvUrl).toContain(a.id)
      const b = lib.createEvent('B')
      app.setEvent(b.id)
      expect(app.state).toMatchObject({ kv: false, kvUrl: null })
    })

    it('clearKv deletes the stored image so it can never be reused', () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      lib.setKv(a.id, img('a.png'))
      const app = new AppState(lib)
      app.clearKv(a.id)
      expect(app.state.kvUrl).toBeNull()
      expect(fs.readdirSync(path.join(root, 'kv', a.id))).toEqual([])
    })

    it('replacing a KV deletes the previous file', () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const first = lib.setKv(a.id, img('a.png'))
      const second = lib.setKv(a.id, img('a2.png'))
      expect(second.kv).not.toBe(first.kv)
      const files = fs.readdirSync(path.join(root, 'kv', a.id))
      expect(files).toEqual([second.kv])
    })

    it('clearKv turns kv off; KV on and Black are exclusive', () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const app = new AppState(lib)
      app.dispatch({ type: 'toggleKv' })
      expect(app.state.kv).toBe(false) // no KV: no-op
      app.setKv(a.id, img('a.png'))
      app.dispatch({ type: 'toggleKv' }) // STANDBY shows the KV by itself: K goes black
      expect(app.state).toMatchObject({ kv: false, black: true })
      app.dispatch({ type: 'toggleKv' })
      expect(app.state).toMatchObject({ kv: true, black: false })
      app.dispatch({ type: 'toggleBlack' })
      expect(app.state).toMatchObject({ kv: false, black: true })
      app.dispatch({ type: 'toggleKv' })
      expect(app.state).toMatchObject({ kv: true, black: false })
      app.clearKv(a.id)
      expect(app.state).toMatchObject({ kv: false, kvUrl: null })
    })

    it('a refused image changes nothing', () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const app = new AppState(lib)
      expect(() => app.setKv(a.id, img('a.gif'))).toThrow(/KV format/)
      expect(app.state.kvUrl).toBeNull()
    })
  })
})

describe('AppState sections', () => {
  it('nextSection uses the active event sections', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d1 = await addDeck(lib, a.id, 1, 'one')
    const d2 = await addDeck(lib, a.id, 1, 'two')
    lib.addSection(a.id, 1)
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: d1 })
    expect(app.sections()).toHaveLength(1)
    const s = app.dispatch({ type: 'nextSection' })
    expect(s.deckId).toBe(d2)
    expect(s.shown?.deckId).toBe(d2)
  })

  it('nextSection from STANDBY after setEvent takes the first section, not the second', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d1 = await addDeck(lib, a.id, 1, 'one')
    await addDeck(lib, a.id, 1, 'two')
    lib.addSection(a.id, 0)
    lib.addSection(a.id, 1)
    const app = new AppState(lib)
    app.setEvent(a.id)
    expect(app.state).toMatchObject({ deckId: d1, index: 0, shown: null })
    const s = app.dispatch({ type: 'nextSection' })
    expect(s.shown).toMatchObject({ deckId: d1, index: 0 })
    expect(s.deckId).toBe(d1)
  })

  it('nextSection is a no-op after setEvent to an event without sections', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const b = lib.createEvent('B')
    await addDeck(lib, a.id, 1, 'a1')
    await addDeck(lib, a.id, 1, 'a2')
    lib.addSection(a.id, 1)
    const b1 = await addDeck(lib, b.id, 1, 'b1')
    await addDeck(lib, b.id, 1, 'b2')
    const app = new AppState(lib)
    app.setEvent(b.id)
    expect(app.sections()).toEqual([])
    app.dispatch({ type: 'selectDeck', deckId: b1 })
    const before = app.state
    expect(app.dispatch({ type: 'nextSection' })).toBe(before)
  })

  it('reorder moves the live last slide into and out of a section end for auto advance', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d1 = await addDeck(lib, a.id, 1, 'one')
    const d2 = await addDeck(lib, a.id, 1, 'two')
    const d3 = await addDeck(lib, a.id, 1, 'three')
    const { sectionId } = lib.addSection(a.id, 1)
    const app = new AppState(lib, true)
    app.dispatch({ type: 'selectDeck', deckId: d1 })
    const before = app.state
    expect(app.dispatch({ type: 'next' })).toBe(before) // d1 alone in the lead block
    app.reorder(a.id, [{ deck: d2 }, { section: sectionId }, { deck: d1 }, { deck: d3 }])
    expect(app.dispatch({ type: 'next' }).deckId).toBe(d3)
    app.dispatch({ type: 'selectDeck', deckId: d1 })
    app.reorder(a.id, [{ deck: d2 }, { section: sectionId }, { deck: d3 }, { deck: d1 }])
    const end = app.state
    expect(app.dispatch({ type: 'next' })).toBe(end)
  })

  describe('canvas, fit and deck audio', () => {
    it('a fresh state has the default canvas', () => {
      const lib = new Library(root)
      lib.createEvent('A')
      const app = new AppState(lib)
      expect(app.state.canvas).toEqual({ width: 1920, height: 1080, origin: 'default' })
    })

    it('an event canvas override is the canvas while that event owns the output', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      lib.setEventCanvas(b.id, { width: 3840, height: 1080 })
      const app = new AppState(lib)
      const db = await addDeck(lib, b.id, 2, 'b')
      expect(app.state.canvas.origin).toBe('default')
      // Nothing is on air: opening B gives the output B's canvas without a take.
      expect(app.setEvent(b.id).canvas).toEqual({ width: 3840, height: 1080, origin: 'event' })
      expect(app.dispatch({ type: 'selectDeck', deckId: db }).canvas).toEqual({
        width: 3840,
        height: 1080,
        origin: 'event'
      })
      expect(app.setEvent(a.id).canvas.origin).toBe('event')
    })

    it('switching to an event without override keeps the canvas of the event on air', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      lib.setEventCanvas(a.id, { width: 3840, height: 1080 })
      const da = await addDeck(lib, a.id, 2, 'a')
      const app = new AppState(lib)
      expect(app.state.canvas.origin).toBe('event')
      app.dispatch({ type: 'selectDeck', deckId: da })
      expect(app.state.canvas.origin).toBe('event')
      const s = app.setEvent(b.id)
      expect(s.shown?.deckId).toBe(da)
      expect(s.canvas).toEqual({ width: 3840, height: 1080, origin: 'event' })
    })

    it('STANDBY after another event was on air: a canvas picked for the viewed event applies at once', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      lib.setEventCanvas(a.id, { width: 3840, height: 1080 })
      const da = await addDeck(lib, a.id, 2, 'a')
      const app = new AppState(lib)
      app.dispatch({ type: 'selectDeck', deckId: da })
      app.dispatch({ type: 'offAir' })
      expect(app.state).toMatchObject({ shown: null, airEvent: a.id })
      app.setEvent(b.id)
      lib.setEventCanvas(b.id, { width: 1280, height: 720 })
      expect(app.refresh().canvas).toEqual({ width: 1280, height: 720, origin: 'event' })
      // Its saved outputs still wait for a take: the air event does not move at STANDBY.
      expect(app.state.airEvent).toBe(a.id)
      lib.setEventCanvas(b.id, null)
      expect(app.refresh().canvas).toEqual({ width: 1920, height: 1080, origin: 'default' })
    })

    it('STANDBY: opening another event gives the output that event canvas', () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      lib.setEventCanvas(a.id, { width: 3840, height: 1080 })
      lib.setEventCanvas(b.id, { width: 1280, height: 720 })
      const app = new AppState(lib)
      app.setEvent(a.id)
      expect(app.state.canvas).toMatchObject({ width: 3840, height: 1080 })
      expect(app.setEvent(b.id).canvas).toMatchObject({ width: 1280, height: 720 })
      expect(app.setEvent(a.id).canvas).toMatchObject({ width: 3840, height: 1080 })
    })

    it('Black over a live slide keeps the on-air event canvas while another event is viewed', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      lib.setEventCanvas(a.id, { width: 3840, height: 1080 })
      const da = await addDeck(lib, a.id, 2, 'a')
      const app = new AppState(lib)
      app.dispatch({ type: 'selectDeck', deckId: da })
      app.dispatch({ type: 'toggleBlack' })
      expect(app.setEvent(b.id).canvas).toMatchObject({ width: 3840, height: 1080 })
    })

    it('a changed machine canvas plus refresh emits a new state', () => {
      const lib = new Library(root)
      lib.createEvent('A')
      let machine = { width: 1920, height: 1080 }
      const app = new AppState(lib, false, () => machine)
      const cb = vi.fn()
      app.onChange(cb)
      app.refresh()
      expect(cb).not.toHaveBeenCalled()
      machine = { width: 1280, height: 720 }
      app.refresh()
      expect(cb).toHaveBeenCalledTimes(1)
      expect(app.state.canvas).toEqual({ width: 1280, height: 720, origin: 'default' })
    })

    it('a dispatch after the machine canvas changed carries the new canvas', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const d = await addDeck(lib, a.id, 2)
      let machine = { width: 1920, height: 1080 }
      const app = new AppState(lib, false, () => machine)
      machine = { width: 1280, height: 720 }
      app.dispatch({ type: 'selectDeck', deckId: d })
      expect(app.state.canvas.width).toBe(1280)
    })

    it('setDeckAudio on the live deck plus refresh emits the new audio with the same take', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const d = await addDeck(lib, a.id, 2)
      const app = new AppState(lib)
      app.dispatch({ type: 'selectDeck', deckId: d })
      const take = app.state.take
      const cb = vi.fn()
      app.onChange(cb)
      lib.setDeckAudio(a.id, d, { volume: 30, muted: true })
      app.refresh()
      expect(cb).toHaveBeenCalledTimes(1)
      expect(app.state.shown?.audio).toEqual({ volume: 30, muted: true })
      expect(app.state.take).toBe(take)
    })

    it('setDeckFit on the live deck plus refresh emits the new fit with the same take; a second refresh is silent', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const d = await addDeck(lib, a.id, 2)
      const app = new AppState(lib)
      app.dispatch({ type: 'selectDeck', deckId: d })
      const take = app.state.take
      const cb = vi.fn()
      app.onChange(cb)
      lib.setDeckFit(a.id, d, 'fill')
      app.refresh()
      expect(app.state.shown?.fit).toBe('fill')
      expect(app.state.take).toBe(take)
      app.refresh()
      expect(cb).toHaveBeenCalledTimes(1)
    })
  })
})

describe('AppState web decks', () => {
  function addWeb(lib: Library, eventId: string, name = 'Web'): string {
    const p = path.join(src, `${name}-snap.png`)
    fs.writeFileSync(p, 'snap')
    return lib.addWebDeck(eventId, {
      name,
      url: 'https://example.com/',
      snapshotPath: p,
      width: 1920,
      height: 1080
    }).id
  }

  it('Next on a live web deck forwards ArrowRight once and keeps the same state', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const w = addWeb(lib, a.id)
    await addDeck(lib, a.id, 2)
    const forward = vi.fn()
    const app = new AppState(lib, false, undefined, () => true, forward)
    app.dispatch({ type: 'selectDeck', deckId: w })
    expect(app.state.shown).toMatchObject({ deckId: w, web: { deckId: w } })
    const before = app.state
    const cb = vi.fn()
    app.onChange(cb)
    expect(app.dispatch({ type: 'next' })).toBe(before)
    expect(forward).toHaveBeenCalledTimes(1)
    expect(forward).toHaveBeenCalledWith(w, 'ArrowRight')
    expect(app.dispatch({ type: 'prev' })).toBe(before)
    expect(forward).toHaveBeenLastCalledWith(w, 'ArrowLeft')
    expect(forward).toHaveBeenCalledTimes(2)
    expect(cb).not.toHaveBeenCalled()
  })

  it('with Interact on, Next and Prev send no key and never move the position', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const w = addWeb(lib, a.id)
    await addDeck(lib, a.id, 2)
    const forward = vi.fn()
    let interact = false
    const app = new AppState(
      lib,
      false,
      undefined,
      () => true,
      forward,
      () => true,
      (deckId) => interact && deckId === w
    )
    app.dispatch({ type: 'selectDeck', deckId: w })
    const before = app.state
    const cb = vi.fn()
    app.onChange(cb)
    interact = true
    expect(app.dispatch({ type: 'next' })).toBe(before)
    expect(app.dispatch({ type: 'prev' })).toBe(before)
    expect(forward).not.toHaveBeenCalled()
    expect(cb).not.toHaveBeenCalled()
    // Interact off again: the arrows reach the page as before.
    interact = false
    expect(app.dispatch({ type: 'next' })).toBe(before)
    expect(forward).toHaveBeenCalledTimes(1)
    expect(forward).toHaveBeenCalledWith(w, 'ArrowRight')
  })

  it('Next on a frozen web deck does not forward a key', () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const w = addWeb(lib, a.id)
    const forward = vi.fn()
    const app = new AppState(lib, false, undefined, () => true, forward)
    app.dispatch({ type: 'selectDeck', deckId: w })
    app.dispatch({ type: 'toggleFreeze' })
    app.dispatch({ type: 'next' })
    expect(forward).not.toHaveBeenCalled()
  })

  it('taking a web deck that is not ready is refused; once ready it goes live', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d = await addDeck(lib, a.id, 2)
    const w = addWeb(lib, a.id)
    let ready = false
    const app = new AppState(lib, false, undefined, (id) => id === w && ready)
    app.dispatch({ type: 'selectDeck', deckId: d })
    const before = app.state
    expect(app.dispatch({ type: 'selectDeck', deckId: w })).toBe(before)
    expect(app.dispatch({ type: 'nextDeck' })).toBe(before)
    expect(app.state.shown?.deckId).toBe(d)
    ready = true
    expect(app.dispatch({ type: 'nextDeck' }).shown).toMatchObject({ deckId: w })
  })

  it('take of a not-ready web deck is refused, also from Freeze and Black', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d = await addDeck(lib, a.id, 2)
    const w = addWeb(lib, a.id)
    let ready = false
    const app = new AppState(lib, false, undefined, (id) => id === w && ready)
    app.dispatch({ type: 'selectDeck', deckId: d })
    app.dispatch({ type: 'toggleFreeze' })
    const before = app.dispatch({ type: 'toggleBlack' })
    const take = { type: 'take', deckId: w, file: lib.getDeck(w).slides[0].file } as const
    expect(app.dispatch(take)).toBe(before)
    ready = true
    expect(app.dispatch(take)).toMatchObject({ frozen: false, black: false, deckId: w })
    expect(app.state.shown?.web?.deckId).toBe(w)
  })

  it('a frozen preview move onto a not-ready web deck is allowed (nothing goes on air)', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d = await addDeck(lib, a.id, 2)
    const w = addWeb(lib, a.id)
    const app = new AppState(lib, false, undefined, () => false)
    app.dispatch({ type: 'selectDeck', deckId: d })
    app.dispatch({ type: 'toggleFreeze' })
    const s = app.dispatch({ type: 'selectDeck', deckId: w })
    expect(s.deckId).toBe(w)
    expect(s.shown?.deckId).toBe(d)
  })

  it('unfreeze is refused while the frozen web page is not ready; once ready it works', () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const w = addWeb(lib, a.id)
    let ready = true
    const app = new AppState(lib, false, undefined, () => ready)
    app.dispatch({ type: 'selectDeck', deckId: w })
    const frozen = app.dispatch({ type: 'toggleFreeze' })
    expect(frozen.frozen).toBe(true)
    // The page is reloaded while frozen (no HOLD runs) and is not ready when F is pressed again.
    ready = false
    expect(app.dispatch({ type: 'toggleFreeze' })).toBe(frozen)
    expect(app.state.frozen).toBe(true)
    ready = true
    const live = app.dispatch({ type: 'toggleFreeze' })
    expect(live.frozen).toBe(false)
    expect(live.shown?.web?.deckId).toBe(w)
  })

  it('unfreeze of a not-ready web page is allowed while Black hides it', () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const w = addWeb(lib, a.id)
    let ready = true
    const app = new AppState(lib, false, undefined, () => ready)
    app.dispatch({ type: 'selectDeck', deckId: w })
    app.dispatch({ type: 'toggleFreeze' })
    app.dispatch({ type: 'toggleBlack' })
    ready = false
    expect(app.dispatch({ type: 'toggleFreeze' }).frozen).toBe(false)
  })

  it('setWebHold(true) on a live web deck, then toggleKv clears it', () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const w = addWeb(lib, a.id)
    const kv = path.join(src, 'kv.png')
    fs.writeFileSync(kv, 'kv')
    lib.setKv(a.id, kv)
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: w })
    const cb = vi.fn()
    app.onChange(cb)
    expect(app.setWebHold(true).webHold).toBe(true)
    expect(cb).toHaveBeenCalledTimes(1)
    expect(app.dispatch({ type: 'toggleKv' }).webHold).toBe(false)
  })

  it('setWebHold(true) without a web deck on air does nothing', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d = await addDeck(lib, a.id, 2)
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: d })
    const before = app.state
    expect(app.setWebHold(true)).toBe(before)
  })

  it('resumeWeb is refused while the live page is not ready', () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const w = addWeb(lib, a.id)
    let ready = true
    const app = new AppState(lib, false, undefined, () => ready)
    app.dispatch({ type: 'selectDeck', deckId: w })
    app.setWebHold(true)
    ready = false
    expect(app.dispatch({ type: 'resumeWeb' }).webHold).toBe(true)
    ready = true
    expect(app.dispatch({ type: 'resumeWeb' }).webHold).toBe(false)
  })

  it('K or B off after HOLD is refused while the page is not ready (no failed page on air)', () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const w = addWeb(lib, a.id)
    const kv = path.join(src, 'kv.png')
    fs.writeFileSync(kv, 'kv')
    lib.setKv(a.id, kv)
    let ready = true
    const app = new AppState(lib, false, undefined, () => ready)
    app.dispatch({ type: 'selectDeck', deckId: w })
    app.setWebHold(true)
    ready = false
    // K on: leaves the page, clears the hold.
    let s = app.dispatch({ type: 'toggleKv' })
    expect(s.kv).toBe(true)
    expect(s.webHold).toBe(false)
    // K off would show the failed page: refused.
    expect(app.dispatch({ type: 'toggleKv' })).toBe(s)
    // B on from KV is fine (nothing of the page shows), B off would show the page: refused.
    s = app.dispatch({ type: 'toggleBlack' })
    expect(s.black).toBe(true)
    expect(app.dispatch({ type: 'toggleBlack' })).toBe(s)
    // Once the page is ready again, B off shows it.
    ready = true
    s = app.dispatch({ type: 'toggleBlack' })
    expect(s.black).toBe(false)
    expect(s.shown?.web?.deckId).toBe(w)
  })

  it('B off after HOLD without a KV is refused while the page is not ready', () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const w = addWeb(lib, a.id)
    let ready = true
    const app = new AppState(lib, false, undefined, () => ready)
    app.dispatch({ type: 'selectDeck', deckId: w })
    app.setWebHold(true)
    ready = false
    const s = app.dispatch({ type: 'toggleBlack' })
    expect(s.black).toBe(true)
    expect(s.webHold).toBe(false)
    expect(app.dispatch({ type: 'toggleBlack' })).toBe(s)
    // K with no KV image does nothing visible; the page stays off air.
    expect(app.dispatch({ type: 'toggleKv' }).black).toBe(true)
  })

  it('removing the live web deck drops shown and the hold', () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const w = addWeb(lib, a.id)
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: w })
    app.setWebHold(true)
    const s = app.removeDeck(a.id, w)
    expect(s.shown).toBeNull()
    expect(s.webHold).toBe(false)
  })

  it('switching events keeps the live web deck on air', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const b = lib.createEvent('B')
    const w = addWeb(lib, a.id)
    await addDeck(lib, b.id, 1)
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: w })
    const s = app.setEvent(b.id)
    expect(s.shown).toMatchObject({ deckId: w, web: { deckId: w } })
  })

  describe('native engine gate', () => {
    async function addNative(lib: Library, eventId: string): Promise<string> {
      const slides = [2, 0].map((clicks, i) => {
        const p = path.join(src, `nat-${i}.png`)
        fs.writeFileSync(p, `png-${i}`)
        return { pngPath: p, notes: '', clicks }
      })
      return (
        await lib.addDeck(eventId, {
          name: 'Nat',
          source: 'pptx',
          width: 1920,
          height: 1080,
          slides,
          playback: 'native'
        })
      ).id
    }

    it('takes a native deck natively when the engine is ready and steps without a take', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const d = await addNative(lib, a.id)
      const app = new AppState(lib, false, undefined, undefined, undefined, () => true)
      const s = app.dispatch({ type: 'selectDeck', deckId: d })
      expect(s.shown).toMatchObject({ playback: 'native', step: 0 })
      const s2 = app.dispatch({ type: 'next' })
      expect(s2.shown?.step).toBe(1)
      expect(s2.take).toBe(s.take)
    })

    it('falls back to images for a take while the engine is not ready', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const d = await addNative(lib, a.id)
      const app = new AppState(lib, false, undefined, undefined, undefined, () => false)
      const s = app.dispatch({ type: 'selectDeck', deckId: d })
      expect(s.shown).toMatchObject({ playback: 'images', step: 0 })
      expect(app.dispatch({ type: 'next' }).index).toBe(1)
    })

    it('marks a take while the engine is not ready, until the operator moves', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const d = await addNative(lib, a.id)
      const app = new AppState(lib, false, undefined, undefined, undefined, () => false)
      expect(app.dispatch({ type: 'selectDeck', deckId: d }).shown?.fromStart).toBe(true)
      // The same slide once more is no move; another slide is, and the way back too.
      expect(app.dispatch({ type: 'goto', index: 0 }).shown?.fromStart).toBe(true)
      expect(app.dispatch({ type: 'next' }).shown).not.toHaveProperty('fromStart')
      expect(app.dispatch({ type: 'prev' }).shown).not.toHaveProperty('fromStart')
      app.dispatch({ type: 'offAir' })
      expect(app.dispatch({ type: 'selectDeck', deckId: d }).shown?.fromStart).toBe(true)
      expect(app.dispatch({ type: 'nativeFallback', deckId: d }).shown).not.toHaveProperty(
        'fromStart'
      )
    })

    it('resumeNative is refused while the engine is not ready', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const d = await addNative(lib, a.id)
      let ready = true
      const app = new AppState(lib, false, undefined, undefined, undefined, () => ready)
      app.dispatch({ type: 'selectDeck', deckId: d })
      app.dispatch({ type: 'nativeFallback', deckId: d })
      ready = false
      expect(app.dispatch({ type: 'resumeNative', deckId: d }).shown?.playback).toBe('images')
      ready = true
      expect(app.dispatch({ type: 'resumeNative', deckId: d }).shown?.playback).toBe('native')
    })
  })

  describe('air event', () => {
    const img = (n: string): string => {
      const p = path.join(src, n)
      fs.writeFileSync(p, 'kv')
      return p
    }
    const c720 = { width: 1280, height: 720 }

    it('switching events keeps the output canvas and shown; a take moves the air', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      await addDeck(lib, a.id, 2, 'a')
      await addDeck(lib, b.id, 2, 'b')
      lib.setEventCanvas(b.id, c720)
      const app = new AppState(lib)
      app.dispatch({ type: 'next' })
      const before = app.state
      const s = app.setEvent(b.id)
      expect(s.airEvent).toBe(a.id)
      expect(s.shown).toEqual(before.shown)
      expect(s.canvas).toEqual(before.canvas)
      const t = app.dispatch({ type: 'next' })
      expect(t.airEvent).toBe(b.id)
      expect(t.canvas).toMatchObject(c720)
    })

    it('STANDBY: selecting an event with a KV shows that event own image', () => {
      const lib = new Library(root)
      lib.createEvent('A')
      const b = lib.createEvent('B')
      lib.setKv(b.id, img('b.png'))
      const app = new AppState(lib)
      app.setEvent(b.id)
      expect(kvOnAir(app.state)).toBe(true)
      app.dispatch({ type: 'setTransition', transition: 'fade' })
      expect(kvOnAir(app.state)).toBe(true)
    })

    it('STANDBY: a KV from another event does not follow the new event', () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      lib.setKv(a.id, img('a.png'))
      const app = new AppState(lib)
      app.setEvent(b.id)
      expect(kvOnAir(app.state)).toBe(false)
      expect(app.state.kvUrl).toBeNull()
      expect(app.state.airEvent).toBe(a.id)
    })

    it('Black at STANDBY stays black and keeps the air event', () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      const app = new AppState(lib)
      app.dispatch({ type: 'toggleBlack' })
      app.setEvent(b.id)
      expect(app.state).toMatchObject({ black: true, airEvent: a.id })
    })

    it('K in B while A is live puts B on air; K off returns to A', async () => {
      const lib = new Library(root)
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      lib.setKv(b.id, img('b.png'))
      await addDeck(lib, a.id, 2, 'a')
      const app = new AppState(lib)
      app.dispatch({ type: 'next' })
      app.setEvent(b.id)
      app.dispatch({ type: 'toggleKv' })
      expect(app.state).toMatchObject({ kv: true, airEvent: b.id })
      app.dispatch({ type: 'toggleKv' })
      expect(app.state.airEvent).toBe(a.id)
    })

    it('removing the live deck keeps the air event; no events gives null', async () => {
      const lib = new Library(root)
      expect(new AppState(lib).state.airEvent).toBeNull()
      const a = lib.createEvent('A')
      const b = lib.createEvent('B')
      const d = await addDeck(lib, a.id, 2, 'a')
      const app = new AppState(lib)
      app.dispatch({ type: 'selectDeck', deckId: d })
      app.setEvent(b.id)
      const s = app.removeDeck(a.id, d)
      expect(s.shown).toBeNull()
      expect(s.airEvent).toBe(a.id)
    })
  })
})

describe('AppState offAir', () => {
  it('after a take, offAir goes to STANDBY, keeps the air event and shows its KV', async () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const d = await addDeck(lib, a.id, 2)
    const kvPath = path.join(src, 'kv.png')
    fs.writeFileSync(kvPath, 'kv')
    const kv = lib.setKv(a.id, kvPath).kv
    const app = new AppState(lib)
    app.dispatch({ type: 'selectDeck', deckId: d })
    expect(app.state.shown).toMatchObject({ deckId: d, index: 0 })
    const s = app.dispatch({ type: 'offAir' })
    expect(s).toMatchObject({
      shown: null,
      airEvent: a.id,
      kvUrl: `slide://kv/${a.id}/${kv}`
    })
  })

  it('with a web deck live and webReady false, offAir is not refused', () => {
    const lib = new Library(root)
    const a = lib.createEvent('A')
    const snap = path.join(src, 'Web-snap.png')
    fs.writeFileSync(snap, 'snap')
    const w = lib.addWebDeck(a.id, {
      name: 'Web',
      url: 'https://example.com/',
      snapshotPath: snap,
      width: 1920,
      height: 1080
    }).id
    let ready = true
    const app = new AppState(lib, false, undefined, () => ready)
    app.dispatch({ type: 'selectDeck', deckId: w })
    app.setWebHold(true)
    expect(app.state).toMatchObject({ webHold: true, shown: { web: { deckId: w } } })
    ready = false
    expect(app.dispatch({ type: 'offAir' })).toMatchObject({ shown: null, webHold: false })
  })
})
