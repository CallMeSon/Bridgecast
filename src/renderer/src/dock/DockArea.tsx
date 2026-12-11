// The console's panel host. dockview does docking, tabs, sizes and serialisation; this file
// applies the start layout and keeps Program locked.
import { memo, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import {
  DockviewReact,
  type DockviewApi,
  type DockviewGroupPanel,
  type DockviewReadyEvent,
  type DockviewTheme,
  type DockviewWillShowOverlayLocationEvent,
  type DockviewWillDropEvent,
  type SerializedDockview
} from 'dockview-react'
import { installTabKeys, operatorWindows } from '../operator-windows'
import { createLayoutSaver } from './layout-saver'
import { HeaderActions } from './HeaderActions'
import { NoCloseTab, PANEL_COMPONENTS } from './panel-components'
import {
  forgetOrigins,
  isGrid,
  isOpening,
  keepSizes,
  mirrorRootState,
  startSize
} from './popout-window'
import {
  legacyActiveTab,
  legacySizes,
  panelState,
  placementFor,
  presetLayout,
  PRESETS,
  repairLayout,
  sameIds,
  sameLayout,
  signature,
  type PanelId,
  type PresetId,
  type Signature
} from './panels'
import { rebaselineAfterResize } from './resize'
import {
  dropAllowed,
  openPosition,
  setTimeline,
  slotRects,
  timelineOf,
  type Timeline
} from './templates'
import { hasSource, LAYOUTS_KEY, parseStore, parseWorking, WORKING_KEY } from './saved-layouts'

export interface DockSource {
  id: string
  modified: boolean
}

/** The screen as it was, to put back (the Layout dialog's Cancel). */
export interface DockSnapshot {
  layout: SerializedDockview
  sourceId: string
  baseline: Signature | null
}

export interface DockHandle {
  api(): DockviewApi | null
  /** Width and height of the dock area (presets are sized for it). */
  size(): [number, number]
  /** Shows a panel; a closed one reopens at its default place. */
  openPanel(id: PanelId): void
  closePanel(id: PanelId): void
  /** Moves the Slide strip under the Program or to the full-width bottom row. */
  setTimeline(to: Timeline): Promise<void>
  snapshot(): DockSnapshot | null
  restore(snap: DockSnapshot): Promise<void>
  /** Any change of what is on screen (the Layout dialog's preview). */
  onLayout(cb: () => void): () => void
  /** Puts a (repaired) layout on screen; the screen then counts as unmodified. */
  apply(layout: SerializedDockview): Promise<void>
  /** Which layout the screen started from, and whether it moved away from it. */
  source(): DockSource
  /**
   * Names the layout the screen now shows and rebaselines from it. `modified: true` instead
   * leaves no baseline: the screen shows as modified until the next apply or setSource.
   */
  setSource(id: string, opts?: { modified?: boolean }): void
  onSourceChange(cb: (source: DockSource) => void): () => void
  /**
   * Shows a start layout (a preset or a saved one) and makes it the source, as one step. A layout
   * that is missing, broken or refused by dockview gives Default and a note instead.
   */
  switchTo(id: string): Promise<void>
  /** Puts the source layout back (switchTo of the current source). */
  reset(): Promise<void>
  /** True while a step of the layout chain runs (a save then would store the wrong screen). */
  busy(): boolean
}

const SAVE_DELAY_MS = 400
const PLACEHOLDER_WIDTH = 256
// A window resize can change proportions (minimum sizes): it does not count as a change.
const RESIZE_SETTLE_MS = 500

const THEME: DockviewTheme = { name: 'bridgecast', className: 'dockview-theme-bridgecast' }

const stored = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

interface GridNode {
  children?: GridNode[]
  _cachedPriority?: string
}

// A window resize goes to Program, so the other panels keep their size (as the three columns
// did). dockview 8.10.0 (pinned) has no public option for a group's splitview priority: these
// are private fields, and layout.mjs checks the result.
// A change in dockview's internals only skips the tweak: the console still works.
function growProgram(api: DockviewApi): void {
  try {
    const group = api.getPanel('program')?.group
    if (!group) return
    ;(group as unknown as { _priority: string })._priority = 'high'
    // Branches cache their children's priority.
    const forget = (node: GridNode): void => {
      node._cachedPriority = undefined
      node.children?.forEach(forget)
    }
    forget(
      (api as unknown as { component: { gridview: { root: GridNode } } }).component.gridview.root
    )
  } catch (e) {
    console.warn('Program priority tweak skipped', e)
  }
}

// Keeps the screen a template after a change: a side column that lost its last panel keeps an
// empty placeholder, and a placeholder goes once its column has a real cell again. Public calls
// only, never fromJSON: that would close the pop-out windows.
function keepTemplate(api: DockviewApi, widths: Record<'left' | 'right', number>): void {
  try {
    const program = api.getPanel('program')?.group
    if (!program) return
    const rects = slotRects(api.toJSON())
    const stage = rects.find((r) => r.views.includes('program'))
    if (!stage) return
    for (const side of ['left', 'right'] as const) {
      const cells = rects.filter((r) =>
        side === 'left' ? r.x + r.w / 2 < stage.x : r.x + r.w / 2 > stage.x + stage.w
      )
      if (cells.length === 0) {
        // Full-width timeline: the root is a column, so the window edge would span it.
        const full = timelineOf(api.toJSON()) === 'full'
        // The placeholder is as wide as the column was: the other columns keep their size.
        const group = keepSizes(api, () =>
          api.addGroup({
            id: `slot-${side}`,
            direction: side,
            ...(full && { referenceGroup: program })
          })
        )
        group.api.setSize({ width: widths[side] })
        continue
      }
      const empties = cells.filter((r) => r.views.length === 0)
      if (empties.length === 0 || empties.length === cells.length) {
        widths[side] = Math.round(Math.max(...cells.map((r) => r.w)) * api.width)
        continue
      }
      // A real cell is back beside the placeholder: it takes the column at its old width.
      keepSizes(api, () => {
        for (const empty of empties) {
          const group = api.getGroup(empty.groupId)
          if (group) api.removeGroup(group)
        }
      })
      const real = cells.find((r) => r.views.length > 0)!
      api.getGroup(real.groupId)?.api.setSize({ width: widths[side] })
    }
  } catch (e) {
    console.warn('layout template not kept', e)
  }
}

// Only the main window's shape is limited: a pop-out window is not part of the template.
function veto(
  api: DockviewApi,
  e: DockviewWillShowOverlayLocationEvent | DockviewWillDropEvent
): void {
  const data = e.getData()
  if (!data?.groupId || e.group?.api.location.type === 'popout') return
  const allowed = dropAllowed(api.toJSON(), {
    sourceGroupId: data.groupId,
    panelId: data.panelId,
    kind: e.kind,
    position: e.position,
    targetGroupId: e.group?.id
  })
  if (!allowed) e.preventDefault()
}

// A pop-out the new layout also has would be dropped by fromJSON (its restore races the close of the
// old window): close them first, their panels dock back, then the layout opens its own.
async function closePopouts(api: DockviewApi): Promise<void> {
  // Also wait for a pop-out the operator is still opening: it would stay as a blank window.
  for (let i = 0; i < 200 && (isOpening() || api.getPopouts().length > 0); i++) {
    api.getPopouts().forEach((p) => p.window.close())
    await new Promise((r) => setTimeout(r, 25))
  }
}

async function applyTo(api: DockviewApi, layout: SerializedDockview): Promise<void> {
  // dockview reuses group ids: an origin from the old layout could name an unrelated group.
  forgetOrigins()
  await closePopouts(api)
  api.fromJSON(layout, { reuseExistingPanels: true })
  growProgram(api)
  await api.popoutRestorationPromise
}

// signature() throws on what is not a layout: only dockview's own output goes in, and a failure
// still must not take the console down.
function liveSignature(api: DockviewApi): Signature | null {
  try {
    return signature(api.toJSON())
  } catch {
    return null
  }
}

/** The layout a source id stands for (a preset sized for w x h, or a repaired saved one), or null. */
function sourceLayout(id: string, w: number, h: number): SerializedDockview | null {
  if (PRESETS.some((p) => p.id === id)) return presetLayout(id as PresetId, w, h)
  const entry = parseStore(stored(LAYOUTS_KEY)).layouts.find((l) => l.id === id)
  const repaired = entry && repairLayout(entry.layout)
  return repaired?.ok ? repaired.layout : null
}

const e2eOn = (): boolean =>
  new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('e2e') === '1'

export const DockArea = memo(function DockArea({
  handleRef,
  onOpenPanels,
  onNotice
}: {
  handleRef: React.Ref<DockHandle>
  onOpenPanels(ids: ReadonlySet<PanelId>): void
  /** A short note for the operator (a pop-out that could not open). */
  onNotice(text: string): void
}): React.JSX.Element {
  const apiRef = useRef<DockviewApi | null>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const disposeRef = useRef<(() => void) | null>(null)
  // What the screen started from. baseline null: nothing to compare with, so it is modified.
  const state = useRef({
    ready: false,
    sourceId: 'default',
    baseline: null as Signature | null,
    // Size of the dock host when the baseline was taken, and the last user action since then.
    baselineSize: [0, 0] as [number, number],
    touchedAt: -1,
    // A window resize in progress: when it began, and whether the layout was unmodified then.
    resizeWin: null as { start: number; end: number; cleanBefore: boolean } | null,
    restoreGen: 0,
    // Layout changes run one after the other (a pop-out opens later than fromJSON returns).
    chain: Promise.resolve() as Promise<unknown>,
    pending: 0,
    announced: { id: 'default', modified: false } as DockSource,
    listeners: new Set<(s: DockSource) => void>(),
    layoutListeners: new Set<() => void>(),
    // The last width of each side column, for the placeholder that replaces an emptied one.
    widths: { left: PLACEHOLDER_WIDTH, right: PLACEHOLDER_WIDTH },
    openPanels: null as ReadonlySet<PanelId> | null,
    // Set below: the handle and onReady need each other.
    announce: (): void => {},
    reportOpenPanels: (() => {}) as (force?: boolean) => void,
    save: (): void => {}
  }).current

  // One failed step never blocks the next.
  const enqueue = <T,>(fn: () => Promise<T>): Promise<T> => {
    state.pending++
    const run = state.chain.then(fn)
    state.chain = run.catch(() => {}).finally(() => state.pending--)
    return run
  }

  const size = (): [number, number] => [hostRef.current!.clientWidth, hostRef.current!.clientHeight]

  // The live layout becomes what "modified" is measured against.
  const takeBaseline = (): void => {
    const api = apiRef.current
    state.baseline = api ? liveSignature(api) : null
    state.baselineSize = size()
    state.touchedAt = -1
  }

  const isModified = (): boolean => {
    const api = apiRef.current
    const live = api && liveSignature(api)
    return !live || !state.baseline || !sameLayout(live, state.baseline)
  }

  const handle = useMemo<DockHandle>(() => {
    // Tells the listeners when the source or its modified state changed.
    const announce = (): void => {
      const now = { id: state.sourceId, modified: isModified() }
      if (now.id === state.announced.id && now.modified === state.announced.modified) return
      state.announced = now
      state.listeners.forEach((cb) => cb(now))
    }
    const rebaseline = (): void => takeBaseline()
    const applyLayout = async (layout: SerializedDockview, to = state.sourceId): Promise<void> => {
      if (!apiRef.current) return
      const before = state.openPanels
      await applyTo(apiRef.current, layout)
      state.sourceId = to
      rebaseline()
      announce()
      // Keep the first call after a layout switch even if the open panel set matches.
      if (state.openPanels === before) state.reportOpenPanels(true)
      state.save()
    }
    const switchTo = (id: string): Promise<void> =>
      enqueue(async () => {
        const [w, h] = size()
        try {
          const layout = sourceLayout(id, w, h)
          if (!layout) throw new Error('no source layout')
          await applyLayout(layout, id)
        } catch (e) {
          console.warn('layout not applied, using Default', e)
          onNotice('That layout could not be used. Default is on screen.')
          try {
            await applyLayout(presetLayout('default', w, h), 'default')
          } catch (e2) {
            console.warn('Default layout not applied', e2)
          }
        }
      })
    state.announce = announce
    return {
      api: () => apiRef.current,
      size,
      openPanel: (id) => {
        const api = apiRef.current
        if (!api) return
        const panel = api.getPanel(id)
        if (panel) {
          panel.api.setActive()
          // A pop-out may be covered by the main window.
          if (panel.api.location.type === 'popout') panel.api.getWindow().focus()
          return
        }
        // A closed panel never reopens inside a pop-out window.
        const open = new Set(
          api.panels.filter((p) => isGrid(api, p.id)).map((p) => p.id as PanelId)
        )
        const { contentComponent, ...panel0 } = panelState(id)
        const size = startSize(api, id)
        // The slot it belongs to, following the default layout.
        const at = openPosition(api.toJSON(), id, placementFor(id, open))
        keepSizes(api, () =>
          api.addPanel({
            ...panel0,
            component: contentComponent!,
            position: at ? { referenceGroup: at.group, direction: at.direction } : undefined,
            initialWidth: size.width,
            initialHeight: size.height
          })
        )
      },
      closePanel: (id) => {
        const api = apiRef.current
        const panel = api?.getPanel(id)
        if (api && panel) keepSizes(api, () => panel.api.close())
      },
      setTimeline: (to) =>
        enqueue(async () => {
          const api = apiRef.current
          const program = api?.getPanel('program')?.group
          if (!api || !program) return
          if (!timelineOf(api.toJSON())) {
            // The strip sits in a side column (or is closed): bring it under the Program first.
            if (!api.getPanel('strip')) handle.openPanel('strip')
            api.getPanel('strip')?.api.moveTo({ group: program, position: 'bottom' })
          }
          const now = api.toJSON()
          if (timelineOf(now) !== to) await applyTo(api, setTimeline(now, to))
        }),
      snapshot: () =>
        apiRef.current && {
          layout: apiRef.current.toJSON(),
          sourceId: state.sourceId,
          baseline: state.baseline
        },
      restore: (snap) =>
        enqueue(async () => {
          const api = apiRef.current
          if (!api) return
          // Nothing moved: leave the pop-out windows alone.
          if (JSON.stringify(api.toJSON()) !== JSON.stringify(snap.layout)) {
            await applyTo(api, snap.layout)
          }
          state.sourceId = snap.sourceId
          state.baseline = snap.baseline
          state.baselineSize = size()
          announce()
          state.save()
        }),
      onLayout: (cb) => {
        state.layoutListeners.add(cb)
        return () => void state.layoutListeners.delete(cb)
      },
      apply: (layout) => enqueue(() => applyLayout(layout)),
      source: () => ({ id: state.sourceId, modified: state.ready ? isModified() : false }),
      setSource: (id, opts) => {
        state.sourceId = id
        if (opts?.modified) state.baseline = null
        else rebaseline()
        announce()
        state.save()
      },
      switchTo,
      reset: () => switchTo(state.sourceId),
      busy: () => state.pending > 0,
      onSourceChange: (cb) => {
        state.listeners.add(cb)
        return () => void state.listeners.delete(cb)
      }
    }
    // state and isModified only read refs: the handle never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useImperativeHandle(handleRef, () => handle, [handle])
  // The tab key rules (see tabKeyPolicy) on the main window and on every pop-out.
  useEffect(() => operatorWindows.each(installTabKeys), [])

  // All the wiring of a ready dockview. onReady runs it once; the effect below runs it again
  // when StrictMode's simulated unmount (dev only) disposed it.
  const wire = (api: DockviewApi): void => {
    disposeRef.current?.()
    apiRef.current = api
    state.openPanels = null
    const reportOpenPanels = (force = false): void => {
      const next = new Set(api.panels.map((p) => p.id as PanelId))
      if (!force && state.openPanels && sameIds(state.openPanels, next)) return
      state.openPanels = next
      onOpenPanels(next)
    }
    state.reportOpenPanels = reportOpenPanels
    api.onWillShowOverlay((e) => veto(api, e))
    api.onWillDrop((e) => veto(api, e))
    api.onWillDragPanel((e) => {
      if (e.panel.id === 'program') e.nativeEvent.preventDefault()
    })
    api.onWillDragGroup((e) => {
      if (e.group.panels.some((p) => p.id === 'program')) e.nativeEvent.preventDefault()
    })

    const saver = createLayoutSaver({
      write: (json) => {
        try {
          localStorage.setItem(WORKING_KEY, json)
        } catch {
          // Storage full or blocked: the layout is just not remembered.
        }
      },
      delayMs: SAVE_DELAY_MS
    })
    const persist = (): void => {
      if (!state.ready) return
      saver.save(() =>
        JSON.stringify({ sourceId: state.sourceId, layout: api.toJSON(), baseline: state.baseline })
      )
    }
    state.save = persist

    // A resize of the dock that only changed proportions is not a change: the new ones become
    // the baseline (see resize.ts). Works whether dockview or the window reports it first.
    const settle = (): void => {
      const live = liveSignature(api)
      const win = state.resizeWin
      const [w, h] = size()
      if (
        live &&
        rebaselineAfterResize({
          hasBaseline: state.baseline !== null,
          cleanBefore: win ? win.cleanBefore : !state.announced.modified,
          hostChanged: w !== state.baselineSize[0] || h !== state.baselineSize[1],
          touchedInWindow: state.touchedAt >= (win?.start ?? 0),
          sameShape: live.shape === state.baseline?.shape
        })
      ) {
        takeBaseline()
      }
    }
    const changed = (): void => {
      if (!state.ready) return
      settle()
      state.announce()
      persist()
    }
    const touched = (): void => {
      state.touchedAt = Date.now()
    }
    let settleTimer: ReturnType<typeof setTimeout> | undefined
    // dockview does not always report a plain resize as a layout change: look once more at the end.
    const onResize = (): void => {
      if (!state.ready) return
      const now = Date.now()
      if (!state.resizeWin || now > state.resizeWin.end) {
        state.resizeWin = { start: now, end: 0, cleanBefore: !state.announced.modified }
      }
      state.resizeWin.end = now + RESIZE_SETTLE_MS
      clearTimeout(settleTimer)
      settleTimer = setTimeout(() => {
        settle()
        state.resizeWin = null
        state.announce()
        persist()
      }, RESIZE_SETTLE_MS + 20)
    }
    const host = hostRef.current!
    const onPointerDown = (e: PointerEvent): void => {
      if (e.target instanceof Element && e.target.closest('.dv-sash')) touched()
    }
    host.addEventListener('pointerdown', onPointerDown, true)
    const observer = new ResizeObserver(onResize)
    observer.observe(host)
    // Before the first apply: this listener must run before dockview's own pop-out teardown,
    // which docks the pop-outs back when the window closes; that must not reach the store.
    const onUnload = (): void => {
      saver.flush()
      saver.freeze()
    }
    window.addEventListener('beforeunload', onUnload)
    window.addEventListener('pagehide', onUnload)
    window.addEventListener('resize', onResize)
    // A pop-out is an operator window while it is open: shortcuts, focus ring and tab keys follow.
    const popouts = new Map<Window, { stop: () => void; group: DockviewGroupPanel }>()
    const leave = (w: Window): void => {
      popouts.get(w)?.stop()
      popouts.delete(w)
    }
    const subs = [
      api.onDidAddPopoutGroup((g) => {
        leave(g.window)
        const remove = operatorWindows.add(g.window)
        const stopMirror = mirrorRootState(document, g.window.document)
        popouts.set(g.window, {
          stop: () => {
            remove()
            stopMirror()
          },
          group: g.group
        })
        g.window.focus()
      }),
      api.onDidOpenPopoutWindowFail(() =>
        onNotice('Could not open the pop-out window. The panel stays where it is.')
      ),
      api.onWillClosePopoutWindow((e) => {
        // dockview has already dropped its own link to the window: the group is kept here.
        // Only this window's panels are forgotten, the others still know where they came from.
        const ids = popouts.get(e.window)?.group.panels.map((p) => p.id) ?? []
        leave(e.window)
        forgetOrigins(ids)
      }),
      api.onDidLayoutChange(() => {
        // An apply in progress is a template already (repairLayout).
        if (state.ready && state.pending === 0) keepTemplate(api, state.widths)
        growProgram(api)
        reportOpenPanels()
        changed()
        state.layoutListeners.forEach((cb) => cb())
      }),
      api.onDidPopoutGroupPositionChange(changed),
      // Any of these is the user's doing (or an apply, which rebaselines afterwards).
      api.onDidAddPanel(touched),
      api.onDidRemovePanel(touched),
      api.onDidMovePanel(touched),
      api.onDidAddGroup(touched),
      api.onDidRemoveGroup(touched)
    ]
    disposeRef.current = () => {
      window.removeEventListener('beforeunload', onUnload)
      window.removeEventListener('pagehide', onUnload)
      window.removeEventListener('resize', onResize)
      subs.forEach((d) => d.dispose())
      ;[...popouts.keys()].forEach(leave)
      clearTimeout(settleTimer)
      host.removeEventListener('pointerdown', onPointerDown, true)
      observer.disconnect()
      state.restoreGen++
      try {
        saver.freeze()
      } catch {
        // The disposed dockview cannot give its layout: nothing more is written.
      }
      disposeRef.current = null
    }

    const [width, height] = size()
    const gen = state.restoreGen
    const stale = (): boolean => gen !== state.restoreGen
    const tryApply = async (layout: SerializedDockview): Promise<boolean> => {
      let ok = true
      try {
        await applyTo(api, layout)
      } catch (e) {
        if (!stale()) console.warn('layout could not be applied', e)
        ok = false
      }
      // A newer dock owns the state: stop the whole restore (caught below).
      if (stale()) throw new Error('stale dock')
      return ok
    }
    const restore = async (): Promise<void> => {
      const working = parseWorking(stored(WORKING_KEY))
      let source = 'default'
      if (working) {
        const repaired = repairLayout(working.layout)
        if (repaired.ok && (await tryApply(repaired.layout))) {
          if (hasSource(parseStore(stored(LAYOUTS_KEY)), working.sourceId)) {
            // A layout equal to its baseline is rebaselined from the live one: sizes round off.
            const saved = signature(repaired.layout)
            // No stored baseline: it stays modified until the next apply (see setSource).
            const keep = working.baseline && !sameLayout(saved, working.baseline)
            state.sourceId = working.sourceId
            takeBaseline()
            if (working.baseline === null || keep) state.baseline = working.baseline
          } else {
            // The saved layout it came from is gone (unreadable or newer store): behave like deleting it.
            state.sourceId = 'default'
            takeBaseline()
            state.baseline = null
          }
          return
        }
        source = working.sourceId
      }
      // The layout it came from, then Default.
      // Default is built below, with the old three-column sizes.
      const layout = source === 'default' ? null : sourceLayout(source, width, height)
      if (layout && (await tryApply(layout))) {
        state.sourceId = source
        takeBaseline()
        return
      }
      // Sizes and tab of the three-column console carry over.
      await tryApply(
        presetLayout('default', width, height, {
          sizes: legacySizes(stored('panel-layout'), width, height),
          activeTab: legacyActiveTab(stored('panel-tab'))
        })
      )
      state.sourceId = 'default'
      takeBaseline()
    }
    void enqueue(restore)
      .catch((e) => {
        if (!stale()) console.warn('layout restore failed', e)
      })
      .then(() => {
        // A newer dock (StrictMode, unmount) owns the state now.
        if (stale()) return
        // The first layout pass at the real size can shift proportions too.
        state.ready = true
        keepTemplate(api, state.widths)
        state.announced = { id: state.sourceId, modified: isModified() }
        state.listeners.forEach((cb) => cb(state.announced))
        // A restored layout may have panels closed: the View menu must know at once.
        reportOpenPanels()
        persist()
      })

    // e2e only (PPT_OUTPUT_DUMP adds e2e=1 to the hash): the tests drive the dock through this.
    if (e2eOn()) {
      const preset = async (id: PresetId): Promise<void> => {
        await handle.apply(presetLayout(id, ...size()))
        handle.setSource(id)
      }
      ;(window as unknown as { __dock?: unknown }).__dock = { ...handle, preset }
    }
  }

  const onReady = ({ api }: DockviewReadyEvent): void => wire(api)

  useEffect(() => {
    // dockview does not call onReady again after StrictMode's cleanup: wire the same api once more.
    if (apiRef.current && !disposeRef.current) wire(apiRef.current)
    return () => disposeRef.current?.()
    // wire only reads refs and the first render's props: it never changes meaning.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div ref={hostRef} className="dock-host">
      <DockviewReact
        theme={THEME}
        components={PANEL_COMPONENTS}
        rightHeaderActionsComponent={HeaderActions}
        defaultTabComponent={NoCloseTab}
        defaultRenderer="always"
        proportionalLayout={false}
        disableFloatingGroups
        onReady={onReady}
      />
    </div>
  )
})
