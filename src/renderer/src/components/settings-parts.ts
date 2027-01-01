// What Settings is made of: parts, their cards and rows. The page and the search read the same
// rows, so no setting is written twice.
import type { ReactNode } from 'react'
import {
  Globe01,
  InfoCircle,
  Keyboard01,
  Palette,
  PresentationChart01,
  Sliders04,
  VolumeMax,
  type IconComponent
} from './icons'

export interface SettingsRowData {
  /** The name's element is `set-<id>`, for the control's `aria-labelledby`. */
  id: string
  /** The row's name; the search reads it. */
  title: string
  description?: string
  /** Drawn instead of the title. */
  label?: ReactNode
  /** Drawn before the name and the text. */
  lead?: ReactNode
  /** Under the text: a warning, a restart line. */
  status?: ReactNode
  control: ReactNode
  /** Across the whole row, under it. */
  below?: ReactNode
}

export interface SettingsCard {
  rows: SettingsRowData[]
  /** Under the card: a note or an error. */
  note?: ReactNode
  testId?: string
}

export const PARTS = [
  { id: 'appearance', group: 'App', title: 'Appearance', icon: Palette },
  { id: 'header', group: 'App', title: 'Header buttons', icon: Sliders04 },
  { id: 'shortcuts', group: 'App', title: 'Shortcuts and clicker', icon: Keyboard01 },
  { id: 'sound', group: 'Show', title: 'Sound', icon: VolumeMax },
  { id: 'powerpoint', group: 'Show', title: 'PowerPoint files', icon: PresentationChart01 },
  { id: 'web-pages', group: 'Web', title: 'Web pages', icon: Globe01 },
  { id: 'accounts', group: 'Web', title: 'Website accounts', icon: Globe01 },
  { id: 'about', group: 'About', title: 'Updates and version', icon: InfoCircle }
] as const satisfies readonly {
  id: string
  group: string
  title: string
  icon: IconComponent
}[]

export type PartId = (typeof PARTS)[number]['id']

export type SettingsPart = (typeof PARTS)[number] & { cards: SettingsCard[] }
