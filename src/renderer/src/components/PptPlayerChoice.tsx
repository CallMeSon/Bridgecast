import type { PptPlayer } from '../../../shared/settings'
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
export function PptPlayerChoice({
  value,
  running,
  onChange
}: {
  value: PptPlayer
  running: PptPlayer
  onChange(v: PptPlayer): void
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2" data-testid="ppt-player">
      <Choice<PptPlayer>
        label="PowerPoint files"
        value={value}
        options={OPTIONS}
        testId="ppt-player-seg"
        onChange={onChange}
        className="w-full"
      />
      <p className="m-0 text-sm text-tertiary">{HINTS[value]}</p>
      <p className="m-0 text-sm font-medium text-secondary empty:hidden" role="status">
        {value !== running && 'Restart Bridgecast to use this.'}
      </p>
    </div>
  )
}
