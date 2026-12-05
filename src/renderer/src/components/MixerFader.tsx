import { formatDeckDb } from '../../../shared/audio-meter'
import { useRef } from 'react'
import { faderStep } from '../mixer-model'
import { useVolumeWheel } from './useVolumeWheel'
import { VolumeNumber } from './VolumeNumber'
import { Slider } from './ui/slider'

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
  disabled?: boolean
  onChange(next: number): void
  /** Double-click: back to the unity level. */
  onReset?(): void
  testId?: string
}

/**
 * A vertical fader on the library slider (a real input[type=range] inside the thumb). Arrows
 * step 1; PageUp/PageDown step 10 through `faderStep` (never a tenth of the range, 40 on 0-400); the wheel over the strip sets the level (5 per notch, 1 with Shift). The level is a field:
 * click selects it, Enter or blur applies, Escape restores.
 */
export function MixerFader({
  id,
  label,
  value,
  max,
  detent,
  db = false,
  disabled,
  onChange,
  onReset,
  testId
}: Props): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  useVolumeWheel(host, { value, max, disabled, onChange })
  return (
    <div className="mfader" ref={host}>
      <VolumeNumber
        value={value}
        max={max}
        resetKey={id}
        disabled={disabled}
        ariaLabel={`${label} (percent)`}
        testId={testId}
        className="mfader-num"
        onChange={onChange}
      />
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
        <Slider
          variant="fader"
          className="mfader-range"
          max={max}
          disabled={disabled}
          value={value}
          testId={testId}
          title={onReset ? 'Double-click to reset to 100%' : undefined}
          onValueChange={onChange}
          onDoubleClick={onReset}
          thumb={{
            'aria-label': label,
            'aria-valuetext': db ? `${value}%, ${formatDeckDb(value)}` : `${value}%`,
            onKeyDown: (e) => {
              // Base UI pages by its own step; the fader pages by 10 through `faderStep`.
              if (e.key !== 'PageUp' && e.key !== 'PageDown') return
              e.preventDefault()
              onChange(faderStep(value, e.key, max))
            }
          }}
        />
      </div>
    </div>
  )
}
