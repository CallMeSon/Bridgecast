// One dockview component per panel id. Each reads App's props from ConsoleContext; the bodies
// stay memoised, so a context change re-renders only what its own props changed.
import { useCallback, useMemo, useSyncExternalStore, type FunctionComponent } from 'react'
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
import { useConsole } from './ConsoleContext'
import type { PanelId } from './panels'

function ProgramPanel(): React.JSX.Element {
  const { program, stageNotices } = useConsole()
  return (
    <section className="stage-col" aria-label="Program">
      {stageNotices}
      <Program {...program} />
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

function UpNextPanel(): React.JSX.Element {
  return <UpNext {...useConsole().upNext} />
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

export const PANEL_COMPONENTS = {
  program: ProgramPanel,
  decks: DecksPanel,
  strip: StripPanel,
  'up-next': UpNextPanel,
  'deck-settings': DeckSettingsPanel,
  notes: NotesDockPanel,
  audio: AudioPanel
} satisfies Record<PanelId, FunctionComponent<IDockviewPanelProps>>

/** No close button and no middle-click close: the header's Close button is the one way. */
export function NoCloseTab(props: IDockviewPanelHeaderProps): React.JSX.Element {
  return <DockviewDefaultTab {...props} hideClose />
}
const LockedTab = NoCloseTab

// eslint-disable-next-line react-refresh/only-export-components
export const TAB_COMPONENTS = { locked: LockedTab }
