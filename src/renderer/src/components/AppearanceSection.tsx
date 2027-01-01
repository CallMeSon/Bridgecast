import { useRef, useState } from 'react'
import {
  ACCENTS,
  ACCENT_IDS,
  deriveAccent,
  type AccentTokens,
  type AccentId,
  type PanelStyle,
  type Theme,
  type ThemePref
} from '../appearance'
import { loadSingleKeys, saveSingleKeys } from '../home'
import type { SettingsCard } from './settings-parts'
import { CustomAccent } from './CustomAccent'
import { Check } from './icons'
import { Choice, SwitchControl } from './ui-v2/bridgecast/settings-controls'

export interface AppearanceProps {
  theme: Theme
  themePref: ThemePref
  onThemePref(p: ThemePref): void
  accent: AccentId
  onAccent(a: AccentId): void
  customHex: string
  onCustomHex(hex: string): void
  panelStyle: PanelStyle
  onPanelStyle(s: PanelStyle): void
  reduceMotion: boolean
  onReduceMotion(on: boolean): void
}

const THEMES: readonly { value: ThemePref; label: string }[] = [
  { value: 'system', label: 'Auto' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' }
]

const PANEL_STYLES: readonly { value: PanelStyle; label: string }[] = [
  { value: 'rounded', label: 'Rounded' },
  { value: 'square', label: 'Square' }
]

const NAMES: Record<AccentId, string> = {
  orange: 'Orange',
  violet: 'Violet',
  blue: 'Blue',
  rose: 'Rose',
  sand: 'Amber',
  custom: 'Custom'
}

/** Settings > Appearance, as rows. */
export function useAppearanceCards(p: AppearanceProps): SettingsCard[] {
  const grid = useRef<HTMLDivElement>(null)
  const derived = deriveAccent(p.customHex, p.theme)
  const tokens = (id: AccentId): AccentTokens => (id === 'custom' ? derived : ACCENTS[id][p.theme])

  const onKey = (e: React.KeyboardEvent): void => {
    const dir =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0
    if (!dir) return
    e.preventDefault()
    e.stopPropagation()
    const to = (ACCENT_IDS.indexOf(p.accent) + dir + ACCENT_IDS.length) % ACCENT_IDS.length
    p.onAccent(ACCENT_IDS[to])
    grid.current?.querySelectorAll<HTMLElement>('[role=radio]')[to]?.focus()
  }

  return [
    {
      rows: [
        {
          id: 'theme',
          title: 'Theme',
          description: 'Auto follows Windows.',
          control: (
            <Choice
              label="Theme"
              value={p.themePref}
              options={THEMES}
              testId="settings-theme"
              onChange={p.onThemePref}
              className="w-54"
            />
          )
        },
        {
          id: 'panel-style',
          title: 'Panel style',
          description: 'Rounded panels with gaps, or square panels edge to edge.',
          control: (
            <Choice
              label="Panel style"
              value={p.panelStyle}
              options={PANEL_STYLES}
              testId="settings-panel-style"
              onChange={p.onPanelStyle}
              className="w-54"
            />
          )
        },
        {
          id: 'accent',
          title: 'Accent',
          control: (
            <div
              ref={grid}
              className="flex gap-3 p-1"
              role="radiogroup"
              aria-labelledby="set-accent"
              onKeyDown={onKey}
            >
              {ACCENT_IDS.map((id) => {
                const on = p.accent === id
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    title={NAMES[id]}
                    aria-label={NAMES[id]}
                    aria-checked={on}
                    tabIndex={on ? 0 : -1}
                    data-testid={`accent-${id}`}
                    onClick={() => p.onAccent(id)}
                    className={
                      'focus-gap inline-flex size-7 flex-none cursor-pointer items-center justify-center rounded-full border-0 p-0' +
                      (on ? ' ring-2 ring-offset-2 ring-offset-bg-primary_alt' : '')
                    }
                    style={{
                      backgroundColor: tokens(id).fill,
                      color: tokens(id).on,
                      ...(on && { '--tw-ring-color': tokens(id).fill })
                    }}
                  >
                    {on && <Check className="size-4" aria-hidden="true" />}
                  </button>
                )
              })}
            </div>
          ),
          below: p.accent === 'custom' && (
            <CustomAccent hex={p.customHex} derived={derived} onHex={p.onCustomHex} />
          )
        },
        {
          id: 'motion',
          title: 'Reduce motion',
          description: 'Turns off small interface animations.',
          control: (
            <SwitchControl
              labelledBy="set-motion"
              checked={p.reduceMotion}
              onChange={p.onReduceMotion}
              testId="settings-reduce-motion"
            />
          )
        }
      ]
    }
  ]
}

/** The first card of Shortcuts and clicker. */
export function useSingleKeyCard(): SettingsCard {
  const [singleKeys, setSingleKeys] = useState(() => loadSingleKeys(localStorage))
  return {
    rows: [
      {
        id: 'single-keys',
        title: 'Single-key shortcuts',
        description: 'N for a new event and / for search on Home.',
        control: (
          <SwitchControl
            labelledBy="set-single-keys"
            checked={singleKeys}
            onChange={(on) => {
              setSingleKeys(on)
              saveSingleKeys(localStorage, on)
            }}
            testId="settings-single-keys"
          />
        )
      }
    ]
  }
}
