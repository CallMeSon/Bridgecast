import { useState } from 'react'
import type { AudioSettings } from '../../../shared/settings'
import type { AudioRoute } from '../../../shared/omt'
import { errorMessage } from '../model'
import { MONITOR_PICKER } from './AudioDevicePicker'
import type { SettingsCard } from './settings-parts'
import { Choice } from './ui-v2/bridgecast/settings-controls'
import { useAudioDevice } from './useAudioDevice'

const ROUTES: readonly { value: AudioRoute; label: string }[] = [
  { value: 'local', label: 'Local device' },
  { value: 'omt', label: 'Network' },
  { value: 'both', label: 'Both' }
]

/** Settings > Sound, as rows: where the output sound goes. Same state as Controls > Output. */
export function useSoundCards(audio: AudioSettings | null): SettingsCard[] {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const save = async (patch: Partial<AudioSettings>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await window.api.patchAudio(patch)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  // The select names itself with `<id>-label`, so the row's id ends in `-label`.
  const output = useAudioDevice({
    id: 'set-audio-device',
    testId: 'settings-audio-device',
    missingTestId: 'settings-audio-missing',
    deviceId: audio?.deviceId ?? null,
    disabled: busy,
    onChange: (deviceId) => void save({ deviceId })
  })
  const monitor = useAudioDevice({
    ...MONITOR_PICKER,
    id: 'set-audio-monitor-device',
    testId: 'settings-monitor-device',
    missingTestId: 'settings-monitor-missing',
    deviceId: audio?.monitorDeviceId ?? null,
    disabled: busy,
    onChange: (monitorDeviceId) => void save({ monitorDeviceId })
  })

  if (!audio) {
    return [
      {
        testId: 'settings-sound',
        rows: [],
        note: (
          <p className="m-0" role="status">
            Loading sound settings.
          </p>
        )
      }
    ]
  }
  return [
    {
      testId: 'settings-sound',
      rows: [
        {
          id: 'audio-device-label',
          title: output.label,
          description: output.hint,
          status: output.warning,
          control: <div className="w-62">{output.select}</div>
        },
        {
          id: 'audio-monitor-device-label',
          title: monitor.label,
          description: monitor.hint,
          status: monitor.warning,
          control: <div className="w-62">{monitor.select}</div>
        },
        {
          id: 'audio-route',
          title: 'Sound to',
          description:
            'Local device is the HDMI output (or this PC when HDMI is off). Network sends it to OMT and NDI receivers.',
          control: (
            <Choice<AudioRoute>
              label="Sound to"
              value={audio.route}
              options={ROUTES}
              className="w-72"
              disabled={busy}
              testId="settings-audio-route"
              onChange={(route) => void save({ route })}
            />
          )
        }
      ],
      note: (
        <>
          <p className="m-0">
            Exactly one window plays sound on this PC: the HDMI output while it shows, otherwise the
            network output.
          </p>
          {error && (
            <p className="m-0 text-error-primary" role="alert" data-testid="settings-audio-error">
              {error}
            </p>
          )}
        </>
      )
    }
  ]
}
