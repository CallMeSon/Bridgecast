import { describe, expect, it } from 'vitest'
import { presetLayout, signature } from './panels'
import {
  checkName,
  isBroken,
  parseStore,
  parseWorking,
  remove,
  rename,
  saveAs,
  serializeStore,
  sourceLabel,
  update,
  type Store
} from './saved-layouts'

const empty: Store = { layouts: [], readOnly: false }
const store: Store = {
  layouts: [
    { id: 'a', name: 'Show', layout: 1 },
    { id: 'b', name: 'Rehearsal', layout: 2 }
  ],
  readOnly: false
}
const frozen = JSON.stringify(store)

describe('checkName', () => {
  it('trims', () => {
    expect(checkName('  Show  ', [])).toEqual({ ok: true, name: 'Show' })
  })

  it('refuses empty and blank', () => {
    for (const name of ['', '   ']) {
      expect(checkName(name, [])).toEqual({ ok: false, error: 'Enter a name.' })
    }
  })

  it('allows 40 characters and refuses 41', () => {
    expect(checkName('x'.repeat(40), []).ok).toBe(true)
    expect(checkName('x'.repeat(41), [])).toEqual({
      ok: false,
      error: 'Use 40 characters or fewer.'
    })
  })

  it('refuses taken names and preset names, ignoring case', () => {
    const taken = { ok: false, error: 'A layout with this name already exists.' }
    expect(checkName('SHOW', ['Show'])).toEqual(taken)
    for (const name of ['Default', 'audio', ' COMPACT ']) {
      expect(checkName(name, [])).toEqual(taken)
    }
  })
})

describe('operations', () => {
  it('saveAs adds a trimmed entry without touching the input', () => {
    const r = saveAs(store, ' New ', 3, () => 'c')
    expect(r).toEqual({
      id: 'c',
      store: { layouts: [...store.layouts, { id: 'c', name: 'New', layout: 3 }], readOnly: false }
    })
    expect(JSON.stringify(store)).toBe(frozen)
  })

  it('saveAs refuses a duplicate name', () => {
    expect(saveAs(store, 'show', 3, () => 'c')).toEqual({
      error: 'A layout with this name already exists.'
    })
  })

  it('rename allows its own name in another case but not another layout name', () => {
    const r = rename(store, 'a', 'SHOW')
    expect('store' in r && r.store.layouts.map((l) => l.name)).toEqual(['SHOW', 'Rehearsal'])
    expect(rename(store, 'a', 'rehearsal')).toEqual({
      error: 'A layout with this name already exists.'
    })
    expect(JSON.stringify(store)).toBe(frozen)
  })

  it('remove and update return new stores', () => {
    expect(remove(store, 'a').layouts).toEqual([store.layouts[1]])
    expect(update(store, 'b', 9).layouts).toEqual([
      store.layouts[0],
      { id: 'b', name: 'Rehearsal', layout: 9 }
    ])
    expect(JSON.stringify(store)).toBe(frozen)
  })
})

describe('parseStore', () => {
  it('returns an empty writable store for nothing and garbage', () => {
    for (const raw of [null, '', '{', '5', 'null', '[]', '{"version":1,"layouts":5}']) {
      expect(parseStore(raw)).toEqual(empty)
    }
  })

  it('is read only for a newer format', () => {
    const newer = parseStore('{"version":2,"layouts":[{"id":"a","name":"Show"}]}')
    expect(newer).toEqual({ layouts: [], readOnly: true })
    expect(saveAs(newer, 'New', 1, () => 'c')).toHaveProperty('error')
    expect(rename(newer, 'a', 'New')).toHaveProperty('error')
    expect(remove(newer, 'a')).toBe(newer)
    expect(update(newer, 'a', 1)).toBe(newer)
  })

  it('skips entries without a string id and name, keeps bad layouts as broken', () => {
    const raw = JSON.stringify({
      version: 1,
      layouts: [
        null,
        { name: 'No id' },
        { id: 'x', name: 5 },
        { id: 'a', name: 'Bad', layout: 'junk' }
      ]
    })
    const { layouts } = parseStore(raw)
    expect(layouts).toEqual([{ id: 'a', name: 'Bad', layout: 'junk' }])
    expect(isBroken(layouts[0])).toBe(true)
    expect(isBroken({ id: 'b', name: 'Good', layout: presetLayout('default', 1440, 900) })).toBe(
      false
    )
  })

  it('round trips', () => {
    expect(parseStore(serializeStore(store))).toEqual(store)
    expect(JSON.parse(serializeStore(store)).version).toBe(1)
  })
})

describe('parseWorking', () => {
  const layout = presetLayout('default', 1440, 900)
  const baseline = signature(layout)

  it('returns null for garbage', () => {
    for (const raw of [null, '', '{', '5', 'null', '[]', '{}', '{"sourceId":1,"layout":{}}']) {
      expect(parseWorking(raw)).toBeNull()
    }
  })

  it('keeps a valid value, including a null baseline', () => {
    for (const b of [baseline, null]) {
      const working = { sourceId: 'default', layout, baseline: b }
      expect(parseWorking(JSON.stringify(working))).toEqual(working)
    }
  })

  it('turns an invalid baseline into null', () => {
    const bad = [
      undefined,
      5,
      {},
      { ...baseline, shape: 1 },
      { ...baseline, sizes: ['1'] },
      { ...baseline, popouts: null }
    ]
    for (const b of bad) {
      const raw = JSON.stringify({ sourceId: 'a', layout: 1, baseline: b })
      expect(parseWorking(raw)).toEqual({ sourceId: 'a', layout: 1, baseline: null })
    }
  })
})

describe('sourceLabel', () => {
  it('names presets and saved layouts, marks modified, falls back to Default', () => {
    expect(sourceLabel(store, 'compact', false)).toBe('Compact')
    expect(sourceLabel(store, 'a', false)).toBe('Show')
    expect(sourceLabel(store, 'default', true)).toBe('Default (modified)')
    expect(sourceLabel(store, 'gone', false)).toBe('Default')
  })
})
