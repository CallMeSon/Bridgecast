import { useState } from 'react'
import type { AudioSettings } from '../../../shared/settings'
import type { AudioRoute } from '../../../shared/omt'
import { errorMessage } from '../model'
import { AudioDevicePicker, MONITOR_PICKER } from './AudioDevicePicker'
import { Choice } from './ui-v2/bridgecast/settings-controls'

const ROUTES: readonly { value: AudioRoute; label: string }[] = [
  { value: 'local', label: 'Local device' },
  { value: 'omt', label: 'Network' },
  { value: 'both', label: 'Both' }
]

interface Props {
  audio: AudioSettings | null
  onSaved(a: AudioSettings): void
}

/** Settings > Sound: where the output sound goes. Same state as Controls > Output. */
export function SoundSection({ audio, onSaved }: Props): React.JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const save = async (patch: Partial<AudioSettings>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      onSaved((await window.api.patchAudio(patch)).audio)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      className="flex flex-col gap-4"
      aria-labelledby="set-sound"
      data-testid="settings-sound"
    >
      <h3 id="set-sound" className="m-0 text-md font-semibold text-primary">
        Sound
      </h3>
      {!audio ? (
        <p className="m-0 text-sm text-tertiary" role="status">
          Loading sound settings.
        </p>
      ) : (
        <>
          <AudioDevicePicker
            id="set-audio-device"
            testId="settings-audio-device"
            missingTestId="settings-audio-missing"
            deviceId={audio.deviceId}
            disabled={busy}
            onChange={(deviceId) => void save({ deviceId })}
          />
          <AudioDevicePicker
            {...MONITOR_PICKER}
            id="set-audio-monitor-device"
            testId="settings-monitor-device"
            missingTestId="settings-monitor-missing"
            deviceId={audio.monitorDeviceId}
            disabled={busy}
            onChange={(monitorDeviceId) => void save({ monitorDeviceId })}
          />
          <div className="field">
            <span className="row-label">Sound to</span>
            <Choice<AudioRoute>
              label="Sound to"
              value={audio.route}
              options={ROUTES}
              className="w-full"
              disabled={busy}
              testId="settings-audio-route"
              onChange={(route) => void save({ route })}
            />
            <span className="hint">
              Local device is the HDMI output (or this PC when HDMI is off). Network sends it to OMT
              and NDI receivers.
            </span>
          </div>
          <p className="hint">
            Exactly one window plays sound on this PC: the HDMI output while it shows, otherwise the
            network output.
          </p>
          {error && (
            <p
              className="m-0 text-sm text-error-primary"
              role="alert"
              data-testid="settings-audio-error"
            >
              {error}
            </p>
          )}
        </>
      )}
    </section>
  )
}
