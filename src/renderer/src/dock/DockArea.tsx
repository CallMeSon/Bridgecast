// The console's panel host. dockview does docking, tabs, sizes and serialisation; this file
// applies the start layout and keeps Program locked.
import { memo, useImperativeHandle, useRef } from 'react'
import {
  DockviewReact,
  type DockviewApi,
  type DockviewReadyEvent,
  type DockviewTheme,
  type SerializedDockview
} from 'dockview-react'
import { PANEL_COMPONENTS, TAB_COMPONENTS } from './panel-components'
import {
  legacyActiveTab,
  legacySizes,
  panelState,
  placementFor,
  presetLayout,
  type PanelId,
  type PresetId
} from './panels'

export interface DockHandle {
  api(): DockviewApi | null
  /** Shows a panel; a closed one reopens at its default place. */
  openPanel(id: PanelId): void
  apply(layout: SerializedDockview): Promise<void>
}

const THEME: DockviewTheme = { name: 'bridgecast', className: 'dockview-theme-bridgecast' }

/** Keys a dockview tab (or its close button) handles itself: none may also reach the Program. */
const TAB_KEYS = new Set([
  ' ',
  'Enter',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'Delete',
  'Backspace'
])

const tabOf = (el: EventTarget | null): HTMLElement | null =>
  el instanceof Element ? el.closest<HTMLElement>('.dv-tab') : null

// A mouse click or drag must not leave focus on a tab: Space and the clicker's arrows there
// would no longer take the next slide.
function releaseTab(): void {
  const el = document.activeElement
  if (el instanceof HTMLElement && tabOf(el)) el.blur()
}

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

async function applyTo(api: DockviewApi, layout: SerializedDockview): Promise<void> {
  api.fromJSON(layout, { reuseExistingPanels: true })
  growProgram(api)
  await api.popoutRestorationPromise
}

export const DockArea = memo(function DockArea({
  handleRef,
  onOpenPanels
}: {
  handleRef: React.Ref<DockHandle>
  onOpenPanels?(ids: ReadonlySet<PanelId>): void
}): React.JSX.Element {
  const apiRef = useRef<DockviewApi | null>(null)
  const hostRef = useRef<HTMLDivElement>(null)

  useImperativeHandle(
    handleRef,
    () => ({
      api: () => apiRef.current,
      openPanel: (id) => {
        const api = apiRef.current
        if (!api) return
        const panel = api.getPanel(id)
        if (panel) return panel.api.setActive()
        const open = new Set(api.panels.map((p) => p.id as PanelId))
        const { contentComponent, ...state } = panelState(id)
        api.addPanel({ ...state, component: contentComponent!, position: placementFor(id, open) })
      },
      apply: async (layout) => {
        if (apiRef.current) await applyTo(apiRef.current, layout)
      }
    }),
    []
  )

  const onReady = ({ api }: DockviewReadyEvent): void => {
    apiRef.current = api
    api.onWillDragPanel((e) => {
      if (e.panel.id === 'program') e.nativeEvent.preventDefault()
    })
    api.onWillDragGroup((e) => {
      if (e.group.panels.some((p) => p.id === 'program')) e.nativeEvent.preventDefault()
    })
    api.onDidLayoutChange(() => {
      growProgram(api)
      onOpenPanels?.(new Set(api.panels.map((p) => p.id as PanelId)))
    })

    const size = (): [number, number] => [
      hostRef.current!.clientWidth,
      hostRef.current!.clientHeight
    ]
    const [width, height] = size()
    // Sizes and tab of the three-column console carry over.
    void applyTo(
      api,
      presetLayout('default', width, height, {
        sizes: legacySizes(stored('panel-layout'), width, height),
        activeTab: legacyActiveTab(stored('panel-tab'))
      })
    )

    // e2e hook (layout.mjs): applies a preset once a test has set `window.__pptDock = {}`.
    const hook = (window as { __pptDock?: { preset?(id: PresetId): Promise<void> } }).__pptDock
    if (hook) hook.preset = (id) => applyTo(api, presetLayout(id, ...size()))
  }

  return (
    <div
      ref={hostRef}
      className="dock-host"
      // Capture: dockview closes a tab on Delete; Program must never close.
      onKeyDownCapture={(e) => {
        if (
          (e.key === 'Delete' || e.key === 'Backspace') &&
          tabOf(e.target)?.dataset.tabPanelId === 'program'
        ) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
      // Bubble: dockview's tab handler has run; stop before the window's Next / Prev.
      onKeyDown={(e) => {
        if (TAB_KEYS.has(e.key) && tabOf(e.target)) e.stopPropagation()
      }}
      onPointerUp={releaseTab}
      onDragEnd={releaseTab}
    >
      <DockviewReact
        theme={THEME}
        components={PANEL_COMPONENTS}
        tabComponents={TAB_COMPONENTS}
        defaultRenderer="always"
        proportionalLayout={false}
        disableFloatingGroups
        onReady={onReady}
      />
    </div>
  )
})
