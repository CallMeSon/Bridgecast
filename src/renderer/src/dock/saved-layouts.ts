// Saved layouts and the stored working layout. No DOM: the caller reads and writes localStorage.
import { PRESETS, repairLayout, type Signature } from './panels'

export const LAYOUTS_KEY = 'dock-layouts'
export const WORKING_KEY = 'dock-working'
export const BACKUP_KEY = 'dock-layouts.bak'
export const FORMAT = 1

export interface SavedLayout {
  id: string
  name: string
  layout: unknown
}

export interface Store {
  layouts: SavedLayout[]
  // Written by a newer format: the caller must not overwrite the stored value.
  readOnly: boolean
  // Stored entries this version cannot read: written back so they are not lost.
  skipped?: unknown[]
  // The whole stored value when unreadable: write it to BACKUP_KEY before the first write.
  backup?: string
}

export interface Working {
  sourceId: string
  layout: unknown
  // null: nothing to compare with, so the layout counts as modified.
  baseline: Signature | null
}

export const NEWER = 'Saved layouts were made by a newer version.'

export function checkName(
  name: string,
  taken: readonly string[]
): { ok: true; name: string } | { ok: false; error: string } {
  const trimmed = name.trim()
  if (!trimmed) return { ok: false, error: 'Enter a name.' }
  if (trimmed.length > 40) return { ok: false, error: 'Use 40 characters or fewer.' }
  const lower = trimmed.toLowerCase()
  if ([...PRESETS.map((p) => p.name), ...taken].some((n) => n.toLowerCase() === lower)) {
    return { ok: false, error: 'A layout with this name already exists.' }
  }
  return { ok: true, name: trimmed }
}

const parseObject = (raw: string | null): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(raw ?? 'null')
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const isEntry = (v: unknown): v is SavedLayout => {
  const entry = v as Partial<SavedLayout> | null
  return typeof entry?.id === 'string' && typeof entry.name === 'string'
}

export function parseStore(raw: string | null): Store {
  const value = parseObject(raw)
  if (typeof value?.version === 'number' && value.version > FORMAT) {
    return { layouts: [], readOnly: true }
  }
  if (value?.version !== FORMAT || !Array.isArray(value.layouts)) {
    return { layouts: [], readOnly: false, ...(raw !== null && { backup: raw }) }
  }
  const entries: unknown[] = value.layouts
  const skipped = entries.filter((e) => !isEntry(e))
  return {
    layouts: entries.filter(isEntry),
    readOnly: false,
    ...(skipped.length > 0 && { skipped })
  }
}

export function serializeStore(store: Store): string {
  if (store.readOnly) throw new Error(NEWER)
  const layouts = [...store.layouts, ...(store.skipped ?? [])]
  return JSON.stringify({ version: FORMAT, layouts })
}

export function saveAs(
  store: Store,
  name: string,
  layout: unknown,
  newId: () => string
): { store: Store; id: string } | { error: string } {
  if (store.readOnly) return { error: NEWER }
  const checked = checkName(
    name,
    store.layouts.map((l) => l.name)
  )
  if (!checked.ok) return { error: checked.error }
  const id = newId()
  const layouts = [...store.layouts, { id, name: checked.name, layout }]
  return { store: { ...store, layouts }, id }
}

const change = (store: Store, id: string, patch: Partial<SavedLayout>): Store => ({
  ...store,
  layouts: store.layouts.map((l) => (l.id === id ? { ...l, ...patch } : l))
})

export function rename(
  store: Store,
  id: string,
  name: string
): { store: Store } | { error: string } {
  if (store.readOnly) return { error: NEWER }
  const checked = checkName(
    name,
    store.layouts.filter((l) => l.id !== id).map((l) => l.name)
  )
  if (!checked.ok) return { error: checked.error }
  return { store: change(store, id, { name: checked.name }) }
}

export function remove(store: Store, id: string): Store {
  if (store.readOnly) return store
  return { ...store, layouts: store.layouts.filter((l) => l.id !== id) }
}

export function update(store: Store, id: string, layout: unknown): Store {
  return store.readOnly ? store : change(store, id, { layout })
}

export function isBroken(entry: SavedLayout): boolean {
  return !repairLayout(entry.layout).ok
}

const isNumbers = (v: unknown): boolean => Array.isArray(v) && v.every((n) => typeof n === 'number')

const isSignature = (v: unknown): v is Signature => {
  const s = v as Partial<Signature> | null | undefined
  return typeof s?.shape === 'string' && isNumbers(s.sizes) && isNumbers(s.popouts)
}

// The layout is not checked here: repairLayout does that, and sourceId must survive a bad one.
export function parseWorking(raw: string | null): Working | null {
  const value = parseObject(raw)
  if (typeof value?.sourceId !== 'string' || !('layout' in value)) return null
  const { sourceId, layout, baseline } = value
  return { sourceId, layout, baseline: isSignature(baseline) ? baseline : null }
}

export function hasSource(store: Store, id: string): boolean {
  return PRESETS.some((p) => p.id === id) || store.layouts.some((l) => l.id === id)
}

export function sourceLabel(store: Store, sourceId: string, modified: boolean): string {
  const name = [...PRESETS, ...store.layouts].find((l) => l.id === sourceId)?.name ?? 'Default'
  return modified ? `${name} (modified)` : name
}
