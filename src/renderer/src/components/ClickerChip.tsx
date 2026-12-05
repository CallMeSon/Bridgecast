import { Ban, createLucideIcon } from 'lucide-react'
import { chipView } from './clicker-view'
import { useClickerStatus } from './useClickerStatus'
import { Tip } from './ui/tooltip'

/** A presenter remote; Lucide has none. */
const Remote = createLucideIcon('remote', [
  ['rect', { x: '6', y: '2', width: '12', height: '20', rx: '4', key: 'body' }],
  ['circle', { cx: '12', cy: '8', r: '2', key: 'button' }],
  ['path', { d: 'M12 14h.01', key: 'dot-1' }],
  ['path', { d: 'M12 18h.01', key: 'dot-2' }]
])

/**
 * Header chip: says when the clicker keys are taken from other apps, and turns the clicker off or
 * on with one click.
 */
export function ClickerChip(): React.JSX.Element | null {
  const { status, error, setOn } = useClickerStatus()
  if (!status) return null
  const view = chipView(status)
  const Icon = view.state === 'off' ? Ban : Remote

  return (
    <Tip content={error ? `${view.label}: ${error}` : `${view.label} — ${view.title}`}>
      <button
        type="button"
        className="output-chip clicker-chip"
        data-testid="clicker-chip"
        data-state={view.state}
        aria-pressed={status.enabled}
        // A failed switch is never only in the tooltip.
        aria-label={error ? `${view.label}: ${error}` : view.label}
        // A mouse click leaves no focus behind: the next Space is still Next.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOn(!status.enabled)}
      >
        <Icon size={16} aria-hidden="true" />
        <span className="word">{view.label}</span>
      </button>
    </Tip>
  )
}
