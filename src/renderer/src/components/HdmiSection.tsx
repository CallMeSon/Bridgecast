import { useState } from 'react'
import type { HdmiStatus } from '../../../shared/ipc'
import type { HdmiSettings, Settings } from '../../../shared/settings'
import { NO_SECOND_DISPLAY, displayText, type DisplayInfo } from '../../../shared/displays'
import { errorMessage, hdmiBadge, hdmiStatusText } from '../model'
import { Switch } from './Switch'
import { PopStatus } from './ui-v2/patterns/pop-status'
import { SelectField } from './ui-v2/patterns/select-field'

interface Props {
  hdmi: HdmiSettings
  displays: DisplayInfo[]
  status: HdmiStatus | null
  onSaved(s: Settings): void
}

/**
 * "HDMI output" part of the output popover: on/off and the target display. Every
 * change is applied at once, like Win+P (the sound has its own AudioSection).
 * Main validates the display again against the screens connected right now.
 */
export function HdmiSection({ hdmi, displays, status, onSaved }: Props): React.JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const hasSecond = displays.some((d) => !d.primary)
  // Turning on is impossible with one screen; turning off always works.
  const blocked = !hdmi.enabled && !hasSecond
  // Never the primary nor the display holding the operator window (marked "(operator display)").
  const unusable = (d: DisplayInfo): boolean => d.primary || !!d.operator
  const selected = hdmi.displayId ?? displays.find((d) => !unusable(d))?.id ?? null
  const savedMissing = hdmi.displayId !== null && !displays.some((d) => d.id === hdmi.displayId)
  const tone = hdmiBadge(status, hdmi).tone

  const save = async (next: HdmiSettings): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      onSaved(await window.api.setHdmi(next))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="pop-section" aria-labelledby="hdmi-title" data-testid="hdmi-section">
      <div className="pop-head">
        <label className="pop-title" id="hdmi-title" htmlFor="hdmi-switch">
          HDMI output
        </label>
        <Switch
          id="hdmi-switch"
          labelledBy="hdmi-title"
          checked={hdmi.enabled}
          disabled={blocked || busy}
          describedBy="hdmi-message"
          testId="hdmi-switch"
          onChange={() => void save({ enabled: !hdmi.enabled, displayId: selected })}
        />
      </div>

      <PopStatus id="hdmi-message" tone={blocked ? 'warn' : tone} testId="hdmi-message">
        {blocked ? NO_SECOND_DISPLAY : hdmiStatusText(status, hdmi)}
      </PopStatus>

      <div className="field">
        <label id="hdmi-display-label">Target display</label>
        <SelectField
          id="hdmi-display"
          aria-labelledby="hdmi-display-label"
          data-testid="hdmi-display"
          value={selected === null ? '' : String(selected)}
          disabled={busy || !hasSecond}
          onValueChange={(v) => void save({ enabled: hdmi.enabled, displayId: Number(v) })}
          options={[
            ...(selected === null
              ? [{ value: '', label: hasSecond ? 'No usable display' : 'No second display' }]
              : []),
            ...displays.map((d) => ({
              value: String(d.id),
              label: displayText(d),
              disabled: unusable(d)
            })),
            ...(savedMissing
              ? [
                  {
                    value: String(hdmi.displayId),
                    label: 'Saved display (not connected)',
                    disabled: true
                  }
                ]
              : [])
          ]}
        />
        <span className="hint">
          Program shows fullscreen on this display. HDMI changes apply immediately.
        </span>
      </div>

      {error && (
        <PopStatus tone="error" role="alert" testId="hdmi-error" className="pop-error">
          {error}
        </PopStatus>
      )}
    </section>
  )
}
