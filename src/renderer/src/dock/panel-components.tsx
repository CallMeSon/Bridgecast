// One dockview component per panel id. Each reads App's props from ConsoleContext; the bodies
// stay memoised, so a context change re-renders only what its own props changed.
import {
  useCallback,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ComponentType,
  type FunctionComponent
} from 'react'
import {
  DockviewDefaultTab,
  type IDockviewPanelHeaderProps,
  type IDockviewPanelProps
} from 'dockview-react'
import { AudioMixer } from '../components/AudioMixer'
import { DeckPanel } from '../components/DeckPanel'
import { Library } from '../components/Library'
import { NotesPanel } from '../components/NotesPanel'
import { Program } from '../components/Program'
import { Strip } from '../components/Strip'
import { UpNext } from '../components/UpNext'
import { PortalContainer } from '../components/ui/portal'
import { useConsole } from './ConsoleContext'
import type { PanelId } from './panels'

function ProgramPanel(): React.JSX.Element {
  const { program, stageNotices } = useConsole()
  return (
    <section className="stage-col" aria-label="Program">
      <Program {...program} notices={stageNotices} />
    </section>
  )
}

function DecksPanel(): React.JSX.Element {
  return <Library {...useConsole().library} />
}

function StripPanel(): React.JSX.Element {
  const { strip } = useConsole()
  // The size container the thumbnails follow (app.css `.th`).
  return (
    <div className="strip-panel">
      <Strip {...strip} />
    </div>
  )
}

function UpNextPanel({ api }: IDockviewPanelProps): React.JSX.Element {
  const { upNext, onInfoVisible } = useConsole()
  useEffect(() => {
    const report = (): void => onInfoVisible(api.isVisible && api.location.type !== 'popout')
    report()
    const subs = [api.onDidVisibilityChange(report), api.onDidLocationChange(report)]
    return () => {
      subs.forEach((s) => s.dispose())
      onInfoVisible(false)
    }
  }, [api, onInfoVisible])
  return <UpNext {...upNext} />
}

function DeckSettingsPanel(): React.JSX.Element {
  return <DeckPanel {...useConsole().deckPanel} />
}

function NotesDockPanel(): React.JSX.Element {
  return <NotesPanel {...useConsole().notes} />
}

function AudioPanel({ api }: IDockviewPanelProps): React.JSX.Element {
  const { audio } = useConsole()
  // The meters tick only while the panel is on screen.
  const visible = useSyncExternalStore(
    useCallback(
      (changed: () => void) => {
        const sub = api.onDidVisibilityChange(changed)
        return () => sub.dispose()
      },
      [api]
    ),
    () => api.isVisible
  )
  // Memoised: a zoom or slide change leaves the mixer alone.
  const mixer = useMemo(() => <AudioMixer {...audio} active={visible} />, [audio, visible])
  return <div className="panel-scroll">{mixer}</div>
}

/** The body of the window the panel is in: overlays of the panel open there (a pop-out too). */
function useWindowBody(api: IDockviewPanelProps['api']): HTMLElement {
  const subscribe = useCallback(
    (changed: () => void) => {
      const sub = api.onDidLocationChange(changed)
      return () => sub.dispose()
    },
    [api]
  )
  return useSyncExternalStore(subscribe, () => api.getWindow().document.body)
}

function inWindow(
  Panel: ComponentType<IDockviewPanelProps>
): FunctionComponent<IDockviewPanelProps> {
  return function PanelInWindow(props: IDockviewPanelProps) {
    return (
      <PortalContainer.Provider value={useWindowBody(props.api)}>
        <Panel {...props} />
      </PortalContainer.Provider>
    )
  }
}

export const PANEL_COMPONENTS = {
  program: inWindow(ProgramPanel),
  decks: inWindow(DecksPanel),
  strip: inWindow(StripPanel),
  'up-next': inWindow(UpNextPanel),
  'deck-settings': inWindow(DeckSettingsPanel),
  notes: inWindow(NotesDockPanel),
  audio: inWindow(AudioPanel)
} satisfies Record<PanelId, FunctionComponent<IDockviewPanelProps>>

/** No close button and no middle-click close: the header's Close button is the one way. */
export function NoCloseTab(props: IDockviewPanelHeaderProps): React.JSX.Element {
  return <DockviewDefaultTab {...props} hideClose />
}
