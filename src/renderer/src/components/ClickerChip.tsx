import { chipView } from './clicker-view'
import { useClickerStatus } from './useClickerStatus'
import { HeaderStatusChip } from './ui-v2/bridgecast/header-status-chips'
import { CursorClick01, SlashCircle01 } from './icons'

/**
 * Header chip: says when the clicker keys are taken from other apps, and turns the clicker off or
 * on with one click. Icon-only in every density (DESIGN.md); the tooltip carries the state.
 */
export function ClickerChip(): React.JSX.Element | null {
  const { status, error, setOn } = useClickerStatus()
  if (!status) return null
  const view = chipView(status)
  const Icon = view.state === 'off' ? SlashCircle01 : CursorClick01

  return (
    <HeaderStatusChip
      icon={Icon}
      label={view.label}
      iconOnly
      status={view.state === 'taken' ? 'on' : 'none'}
      testId="clicker-chip"
      dataState={view.state}
      pressed={status.enabled}
      ariaLabel={error ? `${view.label}: ${error}` : view.label}
      tooltipDescription={error ? `${view.label}: ${error}` : `${view.label} — ${view.title}`}
      // A mouse click leaves no focus behind: the next Space is still Next.
      onMouseDown={(e) => e.preventDefault()}
      onPress={() => setOn(!status.enabled)}
    />
  )
}
