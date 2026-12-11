import { useRef, useState } from 'react'
import {
  ACCENTS,
  ACCENT_IDS,
  contrast,
  deriveAccent,
  parseHex,
  type AccentTokens,
  type AccentId,
  type PanelStyle,
  type Theme,
  type ThemePref
} from '../appearance'
import { loadSingleKeys, saveSingleKeys } from '../home'
import { UI_CONTRAST_MIN } from '../contrast'
import { AlertTriangle, Check, CheckCircle } from './icons'
import { Choice, SwitchControl } from './ui-v2/bridgecast/settings-controls'
import { SettingsRow } from './ui-v2/patterns/settings-row'
import { FieldInput } from './ui-v2/bridgecast/field-input'

interface Props {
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

/** The custom accent: a hex field, a live preview and the contrast of the colour on white. */
function CustomAccent({
  hex,
  derived,
  onHex
}: {
  hex: string
  derived: AccentTokens
  onHex(h: string): void
}): React.JSX.Element {
  const [text, setText] = useState(hex)
  const ratio = contrast(hex, '#ffffff')
  const clear = ratio >= UI_CONTRAST_MIN
  const commit = (v: string): void => {
    setText(v)
    const ok = parseHex(v)
    if (ok) onHex(ok)
  }
  return (
    <div
      className="flex flex-col gap-3 rounded-lg bg-secondary_alt p-3 ring-1 ring-secondary ring-inset"
      data-testid="custom-accent"
    >
      <div className="flex items-end gap-3">
        <input
          type="color"
          aria-label="Pick a colour"
          value={hex}
          data-testid="custom-accent-picker"
          className="size-10 flex-none cursor-pointer rounded-lg border border-primary bg-transparent p-0"
          onChange={(e) => commit(e.target.value)}
        />
        <FieldInput
          label="Hex"
          size="sm"
          value={text}
          testId="custom-accent-input"
          onChange={commit}
          onBlur={() => setText(hex)}
          isInvalid={parseHex(text) === null}
        />
      </div>
      <div
        className="flex items-center gap-3 rounded-lg bg-bg-primary p-2 ring-1 ring-secondary ring-inset"
        aria-label="Preview"
      >
        <span
          className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold"
          style={{ backgroundColor: derived.fill, color: derived.on }}
        >
          LIVE
        </span>
        <span
          className="inline-flex items-center rounded-lg px-3 py-1.5 text-sm font-semibold"
          style={{ backgroundColor: derived.fill, color: derived.on }}
        >
          Next
        </span>
        <span
          className="flex h-5 w-9 flex-none items-center justify-end rounded-full p-0.5"
          style={{ backgroundColor: derived.fill }}
          aria-hidden="true"
        >
          <span className="size-4 rounded-full bg-fg-white shadow-sm" />
        </span>
        <span className="text-sm text-secondary">Sound</span>
      </div>
      <p
        className="m-0 flex items-start gap-2 text-sm text-tertiary"
        role="status"
        data-testid="custom-accent-contrast"
      >
        {clear ? (
          <CheckCircle
            className="mt-0.5 size-4 flex-none text-success-primary"
            aria-hidden="true"
          />
        ) : (
          <AlertTriangle
            className="mt-0.5 size-4 flex-none text-warning-primary"
            aria-hidden="true"
          />
        )}
        <span>
          Contrast <strong className="text-secondary tabular-nums">{ratio.toFixed(1)}:1</strong> on
          white
          {clear
            ? '. Buttons and focus rings stay clear.'
            : ', under 3:1. Buttons and focus rings may be hard to see. Pick a darker colour.'}
        </span>
      </p>
    </div>
  )
}

export function AppearanceSection(p: Props): React.JSX.Element {
  const grid = useRef<HTMLDivElement>(null)
  const [singleKeys, setSingleKeys] = useState(() => loadSingleKeys(localStorage))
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

  return (
    <section className="flex flex-col gap-4" aria-labelledby="set-appearance">
      <h3 id="set-appearance" className="m-0 text-md font-semibold text-primary">
        Appearance
      </h3>
      <SettingsRow
        label={<span id="set-theme">Theme</span>}
        description="Auto follows Windows."
        controlClassName="w-54"
      >
        <Choice
          label="Theme"
          value={p.themePref}
          options={THEMES}
          testId="settings-theme"
          onChange={p.onThemePref}
          className="w-full"
        />
      </SettingsRow>
      <SettingsRow
        label={<span id="set-panel-style">Panel style</span>}
        description="Rounded panels with gaps, or square panels edge to edge."
        controlClassName="w-44"
      >
        <Choice
          label="Panel style"
          value={p.panelStyle}
          options={PANEL_STYLES}
          testId="settings-panel-style"
          onChange={p.onPanelStyle}
          className="w-full"
        />
      </SettingsRow>
      <SettingsRow label={<span id="set-accent">Accent</span>}>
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
                className="inline-flex size-7 flex-none cursor-pointer items-center justify-center rounded-full border-0 p-0 outline-focus-ring focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  backgroundColor: tokens(id).fill,
                  color: tokens(id).on,
                  outline: on ? `2px solid ${tokens(id).fill}` : undefined,
                  outlineOffset: on ? 2 : undefined
                }}
              >
                {on && <Check className="size-4" aria-hidden="true" />}
              </button>
            )
          })}
        </div>
      </SettingsRow>
      {p.accent === 'custom' && (
        <CustomAccent hex={p.customHex} derived={derived} onHex={p.onCustomHex} />
      )}
      <SettingsRow
        label={<span id="set-motion">Reduce motion</span>}
        description="Turns off small interface animations."
        controlClassName="flex-none"
      >
        <SwitchControl
          labelledBy="set-motion"
          checked={p.reduceMotion}
          onChange={p.onReduceMotion}
          testId="settings-reduce-motion"
        />
      </SettingsRow>
      <SettingsRow
        label={<span id="set-single-keys">Single-key shortcuts</span>}
        description="N for a new event and / for search on Home."
        controlClassName="flex-none"
      >
        <SwitchControl
          labelledBy="set-single-keys"
          checked={singleKeys}
          onChange={(on) => {
            setSingleKeys(on)
            saveSingleKeys(localStorage, on)
          }}
          testId="settings-single-keys"
        />
      </SettingsRow>
    </section>
  )
}
