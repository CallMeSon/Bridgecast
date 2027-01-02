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
import { useReducedMotion } from '../components/ui/motion-look'
import { installTabKeys, operatorWindows } from '../operator-windows'
import { createDragPlaces, holdCells } from './drag-feedback'
import { createLayoutSaver } from './layout-saver'
import { HeaderActions } from './HeaderActions'
import { NoCloseTab, PANEL_COMPONENTS } from './panel-components'
import {
  forgetOrigins,
  holdSides,
  isOpening,
  keepSizes,
  mirrorRootState,
  groupOf,
  holdRow,
  sideWidth,
  rememberPlaces,
  returnPosition,
  wasOnRight
} from './popout-window'
import {
  legacyActiveTab,
  legacySizes,
  panelState,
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
import { dropPlaces, newRowHeight, placeKey } from './places'
import { rebaselineAfterResize } from './resize'
import {
  columnStrays,
  dropPlan,
  homeUnderProgram,
  joinMerged,
  minHeightOf,
  narrowMerge,
  narrowRestore,
  setTimeline,
  slotRects,
  timelineOf,
  timelineStrays,
  type Merged,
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
  merged: Merged | null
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

// dockview takes a cell's minimum from its active tab: the strip's limit has to hold for the
// whole cell, or a saved layout or a tab switch would cut the thumbnails.
function keepMinHeights(api: DockviewApi): void {
  let changed = false
  for (const group of api.groups) {
    if (group.api.location.type !== 'grid') continue
    const minimumHeight = minHeightOf(group.panels.map((p) => p.id))
    if (group.minimumHeight === minimumHeight) continue
    group.api.setConstraints({ minimumHeight })
    changed = true
  }
  if (changed) api.layout(api.width, api.height, true)
}

interface Rules {
  // The right column's panels while a narrow window keeps them in the left column.
  merged: Merged | null
  // The tabs the right column's cells showed before the merge, shown again on restore.
  shownRight: string[]
  running: boolean
  // A narrow merge or its restore changed the shape: the resize settle may rebaseline.
  reshaped: boolean
}

// After every change: where each panel sits (for reopening), one bottom row, one column a side and
// the narrow-window merge.
// Minimum sizes are the panels' own (panelState). Emptied cells, columns and bottom rows need nothing: dockview removes an empty group and
// the Program takes the room. Public calls only, never fromJSON: that would close the pop-outs.
function keepRules(api: DockviewApi, rules: Rules): void {
  if (rules.running) return
  rules.running = true
  try {
    const move = ({ panel, into }: { panel: string; into?: string }): void => {
      const group = into ? groupOf(api, into) : undefined
      if (group) return void api.getPanel(panel)?.api.moveTo({ group })
      const program = api.getPanel('program')?.group
      api.getPanel(panel)?.api.moveTo({ group: program, position: 'bottom' })
    }
    timelineStrays(api.toJSON()).forEach(move)
    for (const stray of columnStrays(api.toJSON())) {
      // From the right column while it is merged: it goes back there with the rest.
      if (rules.merged && wasOnRight(stray.panel)) {
        const more = { width: rules.merged.width, rows: [[stray.panel]] }
        rules.merged = joinMerged(rules.merged, more)
      }
      move(stray)
    }
    const layout = api.toJSON()
    rememberPlaces(api, rules.merged && rules.merged.rows.flat())
    // A narrow dock can get a right column again (a panel reopened, a drop): it merges again.
    const merge = narrowMerge(layout)
    if (merge) {
      // The left cells keep the tab they showed: a moved panel would come to the front.
      const shown = new Set(merge.moves.map((m) => groupOf(api, m.into)?.activePanel))
      rules.shownRight = [
        ...new Set([
          ...(rules.merged ? rules.shownRight : []),
          ...merge.moves.map((m) => api.getPanel(m.panel)?.group.activePanel?.id ?? '')
        ])
      ]
      merge.moves.forEach(move)
      shown.forEach((p) => p?.api.setActive())
      rules.merged = rules.merged ? joinMerged(rules.merged, merge.merged) : merge.merged
      rules.reshaped = true
    } else if (rules.merged) {
      const back = narrowRestore(layout, rules.merged)
      if (back) {
        rules.merged = null
        if (back.rows.length) restoreRight(api, back)
        rules.shownRight.forEach((id) => api.getPanel(id)?.api.setActive())
        rules.reshaped = true
      }
    }
  } catch (e) {
    console.warn('docking rules not kept', e)
  } finally {
    rules.running = false
  }
}

// The merged panels go back to a right column, row by row; both sides get their remembered width.
function restoreRight(api: DockviewApi, back: Merged): void {
  const leftGroup = api.groups.find(
    (g) => g.api.location.type === 'grid' && g.panels.some((p) => back.rows.flat().includes(p.id))
  )
  // The right column is gone, so this is a new column at the right (see reopenAt).
  const at = returnPosition(api, back.rows[0][0])
  const first = api.addGroup(
    at?.group ? { referenceGroup: at.group, direction: 'right' } : { direction: 'right' }
  )
  let group = first
  back.rows.forEach((row, i) => {
    if (i > 0) group = api.addGroup({ referenceGroup: first, direction: 'below' })
    row.forEach((id) => api.getPanel(id)?.api.moveTo({ group }))
  })
  first.api.setSize({ width: sideWidth(back.rows[0][0]) ?? back.width })
  const left = leftGroup?.panels.find((p) => !back.rows.flat().includes(p.id))
  const width = left && sideWidth(left.id)
  if (leftGroup && width && api.groups.includes(leftGroup)) leftGroup.api.setSize({ width })
}

const dragged = (api: DockviewApi, groupId: string, panelId: string | null): string[] =>
  panelId ? [panelId] : (api.getGroup(groupId)?.panels.map((p) => p.id) ?? [])

// Only the main window's shape is limited: a pop-out window is not part of the template. A drop
// that would leave the templates shows no target; one onto a bottom-row edge while a bottom row
// exists joins it and moves it there.
function veto(
  api: DockviewApi,
  e: DockviewWillShowOverlayLocationEvent | DockviewWillDropEvent,
  // Set for the drop itself (not its overlay): moves the bottom row, and moves the cells there.
  drop?: { moveTimeline(to: Timeline): Promise<void>; host: HTMLElement }
): void {
  const data = e.getData()
  if (!data?.groupId || e.group?.api.location.type === 'popout') return
  const source = { sourceGroupId: data.groupId, panelId: data.panelId }
  const plan = dropPlan(api.toJSON(), {
    ...source,
    kind: e.kind,
    position: e.position,
    targetGroupId: e.group?.id
  })
  if (plan === null) e.preventDefault()
  if (plan === null || !drop) return
  const land = holdCells(api, drop.host)
  if (plan === 'native') {
    const moved = dragged(api, data.groupId, data.panelId)
    const restoreSides = holdSides(api, moved[0])
    const restoreRow = holdRow(api, moved, newRowHeight(api.toJSON(), source))
    const after = (): void => {
      // The Program's priority first: it takes what the columns give up.
      growProgram(api)
      restoreSides()
      restoreRow()
      land()
    }
    const side = e.position === 'left' || e.position === 'right' ? e.position : null
    if (side && e.group?.panels.some((p) => p.id === 'program') && homeUnderProgram(api.toJSON())) {
      // dockview would split inside the Program's column: the column comes from the window edge.
      e.preventDefault()
      const column = api.addGroup({ direction: side })
      for (const id of dragged(api, data.groupId, data.panelId)) {
        api.getPanel(id)?.api.moveTo({ group: column })
      }
      after()
    } else {
      // Runs once dockview has done the drop, and before it reports the new layout.
      queueMicrotask(after)
    }
    return
  }
  // dockview would make a second bottom row: done here instead.
  e.preventDefault()
  const join = plan.join ? groupOf(api, plan.join) : undefined
  if (join) {
    for (const id of dragged(api, data.groupId, data.panelId)) {
      const panel = api.getPanel(id)
      if (panel && panel.group !== join) keepSizes(api, () => panel.api.moveTo({ group: join }))
    }
  }
  if (timelineOf(api.toJSON()) === plan.timeline) land()
  else void drop.moveTimeline(plan.timeline).then(land)
}

// The bottom row's move with public calls. fromJSON closes the pop-out windows and opens them
// again, and lost a panel that way: with a window open the row is moved instead.
function moveRow(api: DockviewApi, to: Timeline): void {
  const row = slotRects(api.toJSON()).find((r) => r.views.includes('strip'))
  const group = row && groupOf(api, row.groupId)
  const program = api.getPanel('program')?.group
  if (!group || !program) return
  const { height } = group.api
  const restoreSides = holdSides(api)
  group.api.moveTo(
    to === 'under' ? { group: program, position: 'bottom' } : { position: 'bottom' }
  )
  growProgram(api)
  restoreSides()
  api.getPanel('strip')?.group.api.setSize({ height })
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
  // A new pop-out reports 0 x 0 until it has painted, and the caller measures the layout next:
  // the screen would read as modified for good.
  // shortcut: gives up after 2 s (and reads as modified), the window has painted long before.
  const unpainted = (): boolean =>
    !!api.toJSON().popoutGroups?.some((p) => p.position && !(p.position.width && p.position.height))
  for (let i = 0; i < 100 && unpainted(); i++) await new Promise((r) => setTimeout(r, 20))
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
  const reduced = useReducedMotion()
  // Tabs slide apart where a tab would go in.
  const theme = useMemo<DockviewTheme>(
    () => ({ ...THEME, tabAnimation: reduced ? 'default' : 'smooth' }),
    [reduced]
  )
  const apiRef = useRef<DockviewApi | null>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const disposeRef = useRef<(() => void) | null>(null)
  // What the screen started from. baseline null: nothing to compare with, so it is modified.
  const state = useRef({
    ready: false,
    sourceId: 'default',
    baseline: null as Signature | null,
    // Dockview's own size at the baseline, not the DOM's: that one is a frame ahead (#242).
    // Then the last user action since the baseline.
    baselineSize: [0, 0] as [number, number],
    touchedAt: -1,
    // A window resize in progress: when it began, and whether the layout was unmodified then.
    resizeWin: null as { start: number; end: number; cleanBefore: boolean } | null,
    // The last cleanBefore a resize was judged with: read by the e2e `why` only.
    cleanBefore: true,
    restoreGen: 0,
    // Layout changes run one after the other (a pop-out opens later than fromJSON returns).
    chain: Promise.resolve() as Promise<unknown>,
    pending: 0,
    announced: { id: 'default', modified: false } as DockSource,
    listeners: new Set<(s: DockSource) => void>(),
    layoutListeners: new Set<() => void>(),
    rules: { merged: null, shownRight: [], running: false, reshaped: false } as Rules,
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
    state.baselineSize = api ? [api.width, api.height] : [0, 0]
    state.touchedAt = -1
  }

  // Only the dock's size is new and nobody acted: the window's doing (see resize.ts).
  const onlyResized = (api: DockviewApi, live: Signature): boolean => {
    const win = state.resizeWin
    state.cleanBefore = win ? win.cleanBefore : !state.announced.modified
    return rebaselineAfterResize({
      hasBaseline: state.baseline !== null,
      cleanBefore: state.cleanBefore,
      sizeChanged: api.width !== state.baselineSize[0] || api.height !== state.baselineSize[1],
      touchedInWindow: state.touchedAt >= (win?.start ?? 0),
      // A narrow-window merge or its restore is the resize's doing, not the operator's.
      sameShape: live.shape === state.baseline?.shape || state.rules.reshaped
    })
  }

  // A resize the settle has not reached yet is not a change either: the answer is the same before
  // and after it (#242).
  const isModified = (): boolean => {
    const api = apiRef.current
    const live = api && liveSignature(api)
    if (!live || !state.baseline) return true
    return !sameLayout(live, state.baseline) && !onlyResized(api, live)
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
      // The new layout says where everything is: an earlier narrow merge is over.
      state.rules.merged = null
      await applyTo(apiRef.current, layout)
      // Layout changes are not followed during an apply: without this a narrow dock would keep
      // three columns, and a panel closed or popped out later would return to where it sat before
      // the switch (AC-043.27).
      keepRules(apiRef.current, state.rules)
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
        const { contentComponent, ...panel0 } = panelState(id)
        // Where it last sat in the main window (its side, row and size), or its default place.
        const at = returnPosition(api, id)
        keepSizes(api, () =>
          api.addPanel({
            ...panel0,
            component: contentComponent!,
            position: at && {
              ...(at.group && { referenceGroup: at.group }),
              direction: at.direction
            },
            initialWidth: at?.width,
            initialHeight: at?.height
          } as Parameters<DockviewApi['addPanel']>[0])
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
          if (timelineOf(now) === to) return
          if (api.getPopouts().length) moveRow(api, to)
          else await applyTo(api, setTimeline(now, to))
        }),
      snapshot: () =>
        apiRef.current && {
          layout: apiRef.current.toJSON(),
          sourceId: state.sourceId,
          baseline: state.baseline,
          merged: state.rules.merged
        },
      restore: (snap) =>
        enqueue(async () => {
          const api = apiRef.current
          if (!api) return
          // Nothing moved: leave the pop-out windows alone.
          if (JSON.stringify(api.toJSON()) !== JSON.stringify(snap.layout)) {
            await applyTo(api, snap.layout)
          }
          state.rules.merged = snap.merged
          state.sourceId = snap.sourceId
          state.baseline = snap.baseline
          state.baselineSize = [api.width, api.height]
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
    const places = createDragPlaces(hostRef.current!, (target) => {
      const under = api.groups.find((g) =>
        g.element.querySelector('.dv-tabs-and-actions-container')?.contains(target)
      )
      return under ? placeKey('tab', 'center', under.id) : null
    })
    const light = (
      group: DockviewGroupPanel,
      panelId: string | null,
      from: EventTarget | null
    ): void => {
      // A drag from a pop-out window ends there: this window never hears it.
      from?.addEventListener('dragend', places.end, { once: true })
      const first = panelId ?? group.activePanel?.id
      const title = first ? (api.getPanel(first)?.title ?? first) : ''
      const others = panelId === null ? group.panels.length - 1 : 0
      places.start(
        dropPlaces(
          api.toJSON(),
          { sourceGroupId: group.id, panelId },
          first ? sideWidth(first) : undefined
        ),
        others ? `${title} +${others}` : title
      )
    }
    const dnd = [
      api.onWillShowOverlay((e) => {
        veto(api, e)
        const shown = !e.defaultPrevented && e.group?.api.location.type !== 'popout'
        places.mark(shown ? placeKey(e.kind, e.position, e.group?.id) : null)
      }),
      api.onWillDrop((e) =>
        veto(api, e, { moveTimeline: (to) => handle.setTimeline(to), host: hostRef.current! })
      ),
      api.onWillDragPanel((e) => {
        if (e.panel.id === 'program') e.nativeEvent.preventDefault()
        else light(e.panel.group, e.panel.id, e.nativeEvent.target)
      }),
      api.onWillDragGroup((e) => {
        if (e.group.panels.some((p) => p.id === 'program')) e.nativeEvent.preventDefault()
        else light(e.group, null, e.nativeEvent.target)
      })
    ]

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
      // Mid-merge: the resize's own settle looks once it is done.
      if (state.rules.running) return
      const live = liveSignature(api)
      if (live && onlyResized(api, live)) takeBaseline()
      state.rules.reshaped = false
    }
    const changed = (): void => {
      if (!state.ready) return
      settle()
      state.announce()
      persist()
    }
    const touched = (): void => {
      // The narrow-window merge and its restore are the resize's doing, not the operator's.
      if (state.rules.running) return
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
      // After dockview has laid out the new size: the rules read its width.
      requestAnimationFrame(() => {
        if (state.ready && state.pending === 0) keepRules(api, state.rules)
      })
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
    // What dockview sizes, not the host: it lays out in a later frame, and a plain resize reports
    // nothing, so a settle counted from the host's change can still read the old size (#242).
    observer.observe(host.querySelector('.dv-grid-view') ?? host)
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
        if (state.ready && state.pending === 0) keepRules(api, state.rules)
        growProgram(api)
        keepMinHeights(api)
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
      dnd.forEach((d) => d.dispose())
      places.dispose()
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
        keepRules(api, state.rules)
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
      // Why the layout reads as modified: what was saved and what is there now.
      const why = (): object => ({
        saved: state.baseline,
        savedSize: state.baselineSize,
        now: liveSignature(api),
        nowSize: [api.width, api.height],
        hostSize: size(),
        announced: state.announced,
        touchedAt: state.touchedAt,
        cleanBefore: state.cleanBefore
      })
      ;(window as unknown as { __dock?: unknown }).__dock = { ...handle, preset, why }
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
        theme={theme}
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
