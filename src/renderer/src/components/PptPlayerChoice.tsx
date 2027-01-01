import type { PptPlayer } from '../../../shared/settings'
import type { SettingsRowData } from './settings-parts'
import { Choice } from './ui-v2/bridgecast/settings-controls'

const OPTIONS: readonly { value: PptPlayer; label: string }[] = [
  { value: 'powerpoint', label: 'PowerPoint' },
  { value: 'bridgecast', label: 'Bridgecast player (beta)' }
]

const HINTS: Record<PptPlayer, string> = {
  powerpoint: 'Plays files with Microsoft PowerPoint on this computer.',
  bridgecast: 'Plays .pptx files without PowerPoint. Some effects can look different.'
}

/** Which program plays PowerPoint files. It is read at start, so another choice asks for a restart. */
export function pptPlayerRow({
  value,
  running,
  onChange
}: {
  value: PptPlayer
  running: PptPlayer
  onChange(v: PptPlayer): void
}): SettingsRowData {
  return {
    id: 'ppt-player',
    title: 'PowerPoint files',
    description: HINTS[value],
    // Always there, so that a screen reader hears the line appear.
    status: (
      <span className="empty:hidden" role="status">
        {value !== running && 'Restart Bridgecast to use this.'}
      </span>
    ),
    control: (
      <Choice<PptPlayer>
        label="PowerPoint files"
        value={value}
        options={OPTIONS}
        testId="ppt-player-seg"
        onChange={onChange}
        className="w-80"
      />
    )
  }
}
