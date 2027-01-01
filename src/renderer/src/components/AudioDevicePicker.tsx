import { useAudioDevice, type AudioDeviceProps } from './useAudioDevice'

/** The Monitor picker's texts, the same in Settings and the Sound popover. */
export const MONITOR_PICKER = {
  label: 'Monitor device',
  defaultLabel: 'Same as output device',
  hint: 'Where Monitor (headphones button) plays. The audience never hears this device.',
  missingText: 'The saved Monitor device is not connected. Monitor plays on the output device.'
} as const

/** Audio device picker with the "saved device not connected" warning and hint. */
export function AudioDevicePicker(props: AudioDeviceProps): React.JSX.Element {
  const { label, hint, select, warning } = useAudioDevice(props)
  return (
    <div className="field">
      <label id={`${props.id}-label`}>{label}</label>
      {select}
      {warning}
      <span className="hint">{hint}</span>
    </div>
  )
}
