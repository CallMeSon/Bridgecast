import { defaultDeviceLabel, pickSink, useAudioOutputs } from '../audio'

interface Props {
  id: string
  testId: string
  missingTestId: string
  deviceId: string | null
  disabled?: boolean
  label?: string
  /** Text of the first option, the one that saves null. */
  defaultLabel?: string
  hint?: string
  missingText?: string
  onChange(deviceId: string | null): void
}

/** The Monitor picker's texts, the same in Settings and the Sound popover. */
export const MONITOR_PICKER = {
  label: 'Monitor device',
  defaultLabel: 'Same as output device',
  hint: 'Where Monitor (headphones button) plays. The audience never hears this device.',
  missingText: 'The saved Monitor device is not connected. Monitor plays on the output device.'
} as const

/** Audio device `<select>` with the "saved device not connected" warning and hint. */
export function AudioDevicePicker({
  id,
  testId,
  missingTestId,
  deviceId,
  disabled,
  label = 'Audio device',
  defaultLabel = defaultDeviceLabel(navigator.platform),
  hint = 'Sound of video slides plays on the HDMI output only.',
  missingText = `The saved audio device is not connected. Sound plays on the ${
    navigator.platform.startsWith('Win') ? 'Windows' : 'system'
  } default device.`,
  onChange
}: Props): React.JSX.Element {
  const outputs = useAudioOutputs()
  // Until the list arrives the saved device is assumed present (no false warning).
  const missing = outputs !== null && pickSink(deviceId, outputs).missing
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className="text-input"
        data-testid={testId}
        value={deviceId ?? ''}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value || null)}
      >
        <option value="">{defaultLabel}</option>
        {(outputs ?? []).map((d, i) => (
          <option key={d.deviceId} value={d.deviceId}>
            {d.label || `Audio device ${i + 1}`}
          </option>
        ))}
        {missing && (
          <option value={deviceId ?? ''} disabled>
            Saved device (not connected)
          </option>
        )}
      </select>
      {missing && (
        <p className="pop-status warn" role="status" data-testid={missingTestId}>
          {missingText}
        </p>
      )}
      <span className="hint">{hint}</span>
    </div>
  )
}
