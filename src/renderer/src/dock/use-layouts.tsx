// The Layout dialog's data: the store (read once), its writes, and the dialogs for switching,
// saving, renaming and deleting. Switching only applies a layout: it never touches the Program.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LayoutDialog } from '../components/LayoutDialog'
import type { PreviewSlot, ViewMenuProps } from '../components/ViewMenu'
import type { DockHandle, DockSnapshot, DockSource } from './DockArea'
import {
  isBroken,
  BACKUP_KEY,
  LAYOUTS_KEY,
  parseStore,
  remove,
  rename,
  saveAs,
  serializeStore,
  sourceLabel,
  update,
  type Store
} from './saved-layouts'
import { PRESETS } from './panels'
import { slotRects, timelineOf, type Timeline } from './templates'

type Dialog =
  | { kind: 'name'; mode: 'save' | 'rename'; error?: string; then?: () => void }
  | { kind: 'switch'; target: string }
  | { kind: 'delete'; id: string }

const NO_SAVE = 'Could not save the layout.'

function load(): Store {
  try {
    return parseStore(localStorage.getItem(LAYOUTS_KEY))
  } catch {
    return { layouts: [], readOnly: false }
  }
}

export function useLayouts(p: {
  dock: React.RefObject<DockHandle | null>
  source: DockSource
  note(text: string): void
}): {
  menu: Pick<
    ViewMenuProps,
    | 'layouts'
    | 'sourceName'
    | 'onSwitch'
    | 'onSaveAs'
    | 'onSaveChanges'
    | 'onRename'
    | 'onDelete'
    | 'slots'
    | 'timeline'
    | 'onTimeline'
    | 'onOpen'
    | 'onCancel'
  >
  dialog: React.ReactNode
} {
  const { dock, source, note } = p
  const [store, setStore] = useState(load)
  const [dialog, setDialog] = useState<Dialog | null>(null)

  /** Writes the store; false (and a note) when the browser storage refuses. */
  const persist = useCallback(
    (next: Store): boolean => {
      try {
        // An unreadable stored value is kept once, before the first write over it.
        if (next.backup !== undefined && localStorage.getItem(BACKUP_KEY) === null) {
          localStorage.setItem(BACKUP_KEY, next.backup)
        }
        localStorage.setItem(LAYOUTS_KEY, serializeStore(next))
      } catch {
        note(NO_SAVE)
        return false
      }
      setStore(next)
      return true
    },
    [note]
  )

  const saved = (id: string): Store['layouts'][number] | undefined =>
    store.layouts.find((l) => l.id === id)
  const activeSaved = saved(source.id)
  const close = (): void => setDialog(null)
  // The preview follows the screen while the dialog is open.
  const [screen, setScreen] = useState<{ slots: PreviewSlot[]; timeline: Timeline | null }>({
    slots: [],
    timeline: null
  })
  const opened = useRef<DockSnapshot | null>(null)
  const unwatch = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => unwatch.current?.(), [])
  const look = (): void => {
    const layout = dock.current?.api()?.toJSON()
    if (layout) setScreen({ slots: slotRects(layout), timeline: timelineOf(layout) })
  }

  /** Applies the target layout and makes it the source. */
  const go = (target: string): Promise<void> => dock.current?.switchTo(target) ?? Promise.resolve()

  const choose = (target: string): void => {
    if (target === source.id) return
    const entry = saved(target)
    if (entry && isBroken(entry)) return setDialog({ kind: 'delete', id: target })
    if (dock.current?.source().modified) return setDialog({ kind: 'switch', target })
    void go(target)
  }

  /** Names the screen's layout; `after` runs once saved. Returns the refusal text. */
  const saveNew = (name: string, after?: () => void): string | undefined => {
    const api = dock.current?.api()
    if (!api || dock.current?.busy()) return NO_SAVE
    const made = saveAs(store, name, api.toJSON(), () => crypto.randomUUID())
    if ('error' in made) return made.error
    // A failed write keeps the dialog open with the name typed in.
    if (!persist(made.store)) return NO_SAVE
    dock.current?.setSource(made.id)
    after?.()
    return undefined
  }

  const menu = useMemo<ReturnType<typeof useLayouts>['menu']>(
    () => ({
      layouts: {
        items: [
          ...PRESETS.map((l) => ({
            id: l.id as string,
            name: l.name as string,
            kind: 'preset' as const,
            broken: false
          })),
          ...store.layouts.map((l) => ({
            id: l.id,
            name: l.name,
            kind: 'saved' as const,
            broken: isBroken(l)
          }))
        ],
        activeId: source.id,
        modified: source.modified,
        readOnly: store.readOnly
      },
      sourceName: sourceLabel(store, source.id, source.modified),
      onSwitch: choose,
      onSaveAs: () => {
        if (!dock.current?.busy()) setDialog({ kind: 'name', mode: 'save' })
      },
      onSaveChanges: () => {
        const api = dock.current?.api()
        if (!api || !activeSaved || dock.current?.busy()) return
        if (persist(update(store, activeSaved.id, api.toJSON()))) {
          dock.current?.setSource(activeSaved.id)
        }
      },
      onRename: () => setDialog({ kind: 'name', mode: 'rename' }),
      onDelete: (id) => setDialog({ kind: 'delete', id }),
      ...screen,
      onTimeline: (to) => void dock.current?.setTimeline(to),
      onOpen: () => {
        opened.current = dock.current?.snapshot() ?? null
        unwatch.current?.()
        unwatch.current = dock.current?.onLayout(look)
        look()
      },
      onCancel: () => {
        const snap = opened.current
        if (!snap) return
        // A layout deleted while the dialog was open cannot be the source again.
        const gone = !PRESETS.some((l) => l.id === snap.sourceId) && !saved(snap.sourceId)
        void dock.current?.restore(gone ? { ...snap, sourceId: 'default', baseline: null } : snap)
      }
    }),
    // choose, persist and the refs only read current values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, source.id, source.modified, screen]
  )

  let view: React.ReactNode = null
  if (dialog?.kind === 'name') {
    const renaming = dialog.mode === 'rename'
    view = (
      <LayoutDialog
        key="name"
        kind="name"
        title={renaming ? 'Rename layout' : 'Save layout as'}
        initial={renaming ? activeSaved?.name : ''}
        confirmLabel={renaming ? 'Rename' : 'Save'}
        error={dialog.error}
        onConfirm={(name = '') => {
          let error: string | undefined
          if (renaming && activeSaved) {
            const done = rename(store, activeSaved.id, name)
            if ('error' in done) error = done.error
            else if (!persist(done.store)) error = NO_SAVE
          } else error = saveNew(name, dialog.then)
          if (error) setDialog({ ...dialog, error })
          else close()
        }}
        onCancel={close}
      />
    )
  } else if (dialog?.kind === 'switch') {
    const { target } = dialog
    view = (
      <LayoutDialog
        key="switch"
        kind="confirm"
        title="Save the changes to this layout?"
        message="This layout has changes that are not saved."
        confirmLabel="Save as..."
        extraLabel="Discard"
        onConfirm={() => setDialog({ kind: 'name', mode: 'save', then: () => void go(target) })}
        onExtra={() => {
          close()
          void go(target)
        }}
        onCancel={close}
      />
    )
  } else if (dialog?.kind === 'delete') {
    const entry = saved(dialog.id)
    if (!entry) view = null
    else {
      const broken = isBroken(entry)
      view = (
        <LayoutDialog
          key="delete"
          kind="confirm"
          title="Delete layout"
          message={`${broken ? 'This layout cannot be used. ' : ''}Delete the layout ${entry.name}?`}
          confirmLabel="Delete"
          onConfirm={() => {
            if (persist(remove(store, entry.id)) && entry.id === source.id) {
              // The screen stays as it is; it no longer matches any saved layout.
              dock.current?.setSource('default', { modified: true })
            }
            close()
          }}
          onCancel={close}
        />
      )
    }
  }
  return { menu, dialog: view }
}
