import { createContext, useContext, type ComponentProps, type ReactNode } from 'react'
import type { AudioMixer } from '../components/AudioMixer'
import type { DeckPanel } from '../components/DeckPanel'
import type { Library } from '../components/Library'
import type { NotesPanel } from '../components/NotesPanel'
import type { Program } from '../components/Program'
import type { Strip } from '../components/Strip'
import type { UpNext } from '../components/UpNext'

/** What App hands to the dock panels: dockview renders them, so props cannot be passed down. */
export interface ConsoleProps {
  library: ComponentProps<typeof Library>
  program: ComponentProps<typeof Program>
  /** Errors and warnings above the monitor. */
  stageNotices: ReactNode
  strip: ComponentProps<typeof Strip>
  upNext: ComponentProps<typeof UpNext>
  /** Info is on screen in the main window (open, the active tab, not popped out). */
  onInfoVisible(visible: boolean): void
  deckPanel: ComponentProps<typeof DeckPanel>
  notes: ComponentProps<typeof NotesPanel>
  audio: Omit<ComponentProps<typeof AudioMixer>, 'active'>
}

export const ConsoleContext = createContext<ConsoleProps | null>(null)

export function useConsole(): ConsoleProps {
  const value = useContext(ConsoleContext)
  if (!value) throw new Error('A dock panel was rendered outside ConsoleContext.')
  return value
}
