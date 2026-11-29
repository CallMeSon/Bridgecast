import { formatDeckDb } from '../../../shared/audio-meter'
import { faderStep } from '../mixer-model'

interface Props {
  id: string
  label: string
  /** Integer 0 to `max`. */
  value: number
  max: number
  /** Value that gets a visible mark on the rail (100 for decks). */
  detent?: number
  /** Show the gain in dB under the percentage (deck faders; the master is a plain 0-100). */
  db?: boolean
  onChange(next: number): void
  /** Double-click: back to the unity level. */
  onReset?(): void
  testId?: string
}

/**
 * A vertical fader: a native range turned upright, so focus, screen readers and the pointer
 * come for free. Arrows step 1; PageUp/PageDown step 10 through `faderStep` (a native range
 * would page by a tenth of the range, 40 on a 0-400 fader). The level is always written out.
 */
export function MixerFader({
  id,
  label,
  value,
  max,
  detent,
  db = false,
  onChange,
  onReset,
  testId
}: Props): React.JSX.Element {
  return (
    <div className="mfader">
      <output className="mfader-num" htmlFor={id} aria-live="off">
        {value}%
      </output>
      {db && <span className="mfader-db">{formatDeckDb(value)}</span>}
      <div className="mfader-rail">
        {detent !== undefined && (
          <span
            className="mfader-detent"
            data-testid={testId ? `${testId}-detent` : undefined}
            aria-hidden="true"
            style={{ bottom: `calc(8px + (100% - 16px) * ${detent / max})` }}
          />
        )}
        <input
          id={id}
          className="mfader-range"
          type="range"
          aria-label={label}
          aria-orientation="vertical"
          min={0}
          max={max}
          step={1}
          value={value}
          aria-valuetext={db ? `${value}%, ${formatDeckDb(value)}` : `${value}%`}
          data-testid={testId}
          style={{ '--p': `${(value / max) * 100}%` } as React.CSSProperties}
          title={onReset ? 'Double-click to reset to 100%' : undefined}
          onChange={(e) => onChange(Number(e.target.value))}
          onDoubleClick={onReset}
          onKeyDown={(e) => {
            if (
              e.key !== 'ArrowUp' &&
              e.key !== 'ArrowDown' &&
              e.key !== 'PageUp' &&
              e.key !== 'PageDown'
            )
              return
            e.preventDefault()
            onChange(faderStep(value, e.key, max))
          }}
        />
      </div>
    </div>
  )
}
