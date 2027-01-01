import { PopStatus } from './ui-v2/patterns/pop-status'
import { SelectField } from './ui-v2/patterns/select-field'
import { defaultDeviceLabel, pickSink, useAudioOutputs } from '../audio'
import { useEngine } from '../slideshow'

export interface AudioDeviceProps {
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

/**
 * One audio device choice as its parts: the name, the select, the "saved device not connected"
 * warning and the hint. The Sound popover stacks them, Settings puts them in a row.
 */
export function useAudioDevice({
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
}: AudioDeviceProps): {
  label: string
  hint: string
  select: React.JSX.Element
  warning: React.JSX.Element | false
} {
  const outputs = useAudioOutputs()
  const engine = useEngine()
  const shownHint =
    hint ??
    (engine === 'player'
      ? 'Sound of video slides and PowerPoint decks plays on the HDMI output only.'
      : "Sound of video slides plays on the HDMI output only. PowerPoint decks also play on this PC's default device, from PowerPoint itself.")
  // Until the list arrives the saved device is assumed present (no false warning).
  const missing = outputs !== null && pickSink(deviceId, outputs).missing
  return {
    label,
    hint: shownHint,
    select: (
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
    ),
    warning: missing && (
      <PopStatus tone="warn" testId={missingTestId}>
        {missingText}
      </PopStatus>
    )
  }
}

