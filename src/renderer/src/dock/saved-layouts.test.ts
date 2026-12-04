import { describe, expect, it } from 'vitest'
import { presetLayout, signature } from './panels'
import {
  BACKUP_KEY,
  checkName,
  hasSource,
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
  it('returns an empty writable store for nothing', () => {
    expect(parseStore(null)).toEqual(empty)
  })

  it('keeps an unreadable value as backup', () => {
    expect(BACKUP_KEY).toBe('dock-layouts.bak')
    const unreadable = [
      '',
      '{',
      '5',
      'null',
      '[]',
      '{"layouts":[]}',
      '{"version":"2","layouts":[]}',
      '{"version":0,"layouts":[]}',
      '{"version":1,"layouts":5}'
    ]
    for (const raw of unreadable) {
      expect(parseStore(raw)).toEqual({ ...empty, backup: raw })
    }
    const r = saveAs(parseStore('{'), 'New', 1, () => 'c')
    expect('store' in r && r.store.backup).toBe('{')
  })

  it('is read only for a newer format', () => {
    const newer = parseStore('{"version":2,"layouts":[{"id":"a","name":"Show"}]}')
    expect(newer).toEqual({ layouts: [], readOnly: true })
    const error = { error: 'Saved layouts were made by a newer version.' }
    expect(saveAs(newer, 'New', 1, () => 'c')).toEqual(error)
    expect(rename(newer, 'a', 'New')).toEqual(error)
    expect(() => serializeStore(newer)).toThrow()
    expect(remove(newer, 'a')).toBe(newer)
    expect(update(newer, 'a', 1)).toBe(newer)
  })

  it('sets aside entries without a string id and name, keeps bad layouts as broken', () => {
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

  it('writes entries it cannot read back after the valid ones', () => {
    const bad = { name: 'No id', layout: 1 }
    const parsed = parseStore(JSON.stringify({ version: 1, layouts: [bad] }))
    expect(parsed).toEqual({ ...empty, skipped: [bad] })
    const r = saveAs(parsed, 'New', 2, () => 'c')
    if (!('store' in r)) throw new Error(r.error)
    expect(JSON.parse(serializeStore(r.store)).layouts).toEqual([
      { id: 'c', name: 'New', layout: 2 },
      bad
    ])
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

describe('hasSource', () => {
  it('recognizes presets and saved layouts, rejects missing or unreadable stores', () => {
    expect(hasSource(store, 'default')).toBe(true)
    expect(hasSource(store, 'audio')).toBe(true)
    expect(hasSource(store, 'a')).toBe(true)
    expect(hasSource(store, 'gone')).toBe(false)
    const newer = parseStore('{"version":2,"layouts":[{"id":"a","name":"Future","layout":{}}]}')
    expect(hasSource(newer, 'a')).toBe(false)
    expect(hasSource(newer, 'default')).toBe(true)
    expect(hasSource(parseStore('{not json'), 'a')).toBe(false)
  })
})
