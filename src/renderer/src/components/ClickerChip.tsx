import { KeyboardIcon, ProhibitIcon } from '@phosphor-icons/react'
import { chipView } from './clicker-view'
import { useClickerStatus } from './useClickerStatus'

/**
 * Header chip: says when the clicker keys are taken from other apps, and turns the clicker off or
 * on with one click.
 */
export function ClickerChip(): React.JSX.Element | null {
  const { status, error, setOn } = useClickerStatus()
  if (!status) return null
  const view = chipView(status)
  const Icon = view.state === 'off' ? ProhibitIcon : KeyboardIcon

  return (
    <button
      type="button"
      className="output-chip clicker-chip"
      data-testid="clicker-chip"
      data-state={view.state}
      aria-pressed={status.enabled}
      aria-label={view.label}
      title={error ? `${view.label}: ${error}` : `${view.label} — ${view.title}`}
      // A mouse click leaves no focus behind: the next Space is still Next.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => setOn(!status.enabled)}
    >
      <Icon size={16} aria-hidden="true" />
      <span className="word">{view.label}</span>
    </button>
  )
}
