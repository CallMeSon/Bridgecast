import { PopStatus } from './ui-v2/patterns/pop-status'
import { SelectField } from './ui-v2/patterns/select-field'
import { defaultDeviceLabel, pickSink, useAudioOutputs } from '../audio'
import { useEngine } from '../slideshow'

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

/** Audio device picker with the "saved device not connected" warning and hint. */
export function AudioDevicePicker({
  id,
  testId,
  missingTestId,
  deviceId,
  disabled,
  label = 'Audio device',
  defaultLabel = defaultDeviceLabel(navigator.platform),
  hint,
  missingText = `The saved audio device is not connected. Sound plays on the ${
    navigator.platform.startsWith('Win') ? 'Windows' : 'system'
  } default device.`,
  onChange
}: Props): React.JSX.Element {
  const outputs = useAudioOutputs()
  const engine = useEngine()
  const shownHint =
    hint ??
    (engine === 'player'
      ? 'Sound of video slides and PowerPoint decks plays on the HDMI output only.'
      : "Sound of video slides plays on the HDMI output only. PowerPoint decks also play on this PC's default device, from PowerPoint itself.")
  // Until the list arrives the saved device is assumed present (no false warning).
  const missing = outputs !== null && pickSink(deviceId, outputs).missing
  return (
    <div className="field">
      <label id={`${id}-label`}>{label}</label>
      <SelectField
        id={id}
        aria-labelledby={`${id}-label`}
        data-testid={testId}
        value={deviceId ?? ''}
        disabled={disabled}
        onValueChange={(v) => onChange(v || null)}
        options={[
          { value: '', label: defaultLabel },
          ...(outputs ?? []).map((d, i) => ({
            value: d.deviceId,
            label: d.label || `Audio device ${i + 1}`
          })),
          ...(missing
            ? [{ value: deviceId ?? '', label: 'Saved device (not connected)', disabled: true }]
            : [])
        ]}
      />
      {missing && (
        <PopStatus tone="warn" testId={missingTestId}>
          {missingText}
        </PopStatus>
      )}
      <span className="hint">{shownHint}</span>
    </div>
  )
}
