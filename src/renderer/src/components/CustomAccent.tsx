import { useState } from 'react'
import { contrast, parseHex, type AccentTokens } from '../appearance'
import { UI_CONTRAST_MIN } from '../contrast'
import { AlertTriangle, CheckCircle } from './icons'
import { FieldInput } from './ui-v2/bridgecast/field-input'

/** The custom accent: a hex field, a live preview and the contrast of the colour on white. */
export function CustomAccent({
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
      className="mt-4 flex flex-col gap-3 rounded-lg bg-secondary_alt p-3 ring-1 ring-secondary ring-inset"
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
