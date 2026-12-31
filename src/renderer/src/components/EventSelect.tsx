import { useRef } from 'react'
import type { EventMeta } from '../../../shared/types'
import { AirMark } from './AirMark'
import { onAirName, type AirState } from './air-name'
import { NativeSelect } from './ui-v2/base/select/select-native'
import { ButtonWithTooltip } from './ui-v2/button-with-tooltip'
import { headerPress, headerPressStart } from './ui-v2/bridgecast/header-press'

const CLOSE = 'close'

interface Props {
  /** The open events, in tab order. */
  tabs: EventMeta[]
  /** The event the console shows; null on Home. */
  shown: string | null
  /** The event on air and its state; null when nothing is on air. */
  air: { event: EventMeta; state: AirState } | null
  onSelect(id: string): void
  onClose(id: string): void
}

/** The event tabs below 1024 px: a native select, with the event on air beside it. */
export function EventSelect({ tabs, shown, air, onSelect, onClose }: Props): React.JSX.Element {
  const byPointer = useRef(false)
  const current = tabs.find((t) => t.id === shown)
  const onAir = air ? onAirName(air.event.name, air.state) : ''
  const closable = current && current !== air?.event ? current : null

  const options = [
    ...(current ? [] : [{ value: '', label: 'Open events', disabled: true }]),
    ...tabs.map((ev) => ({
      value: ev.id,
      label: ev === air?.event ? onAir : ev.name
    })),
    ...(closable
      ? [
          { value: '-', label: '──────────', disabled: true },
          { value: CLOSE, label: `Close ${closable.name}` }
        ]
      : [])
  ]

  // Nothing typed here reaches the console, and a closed list never changes the event unseen:
  // the arrows open it, and letters do not pick by type-ahead.
  const onKeyDown = (e: React.KeyboardEvent<HTMLSelectElement>): void => {
    e.stopPropagation()
    byPointer.current = false
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key.startsWith('Arrow')) {
      e.preventDefault()
      e.currentTarget.showPicker()
    } else if (e.key === 'Delete') {
      e.preventDefault()
      if (closable) onClose(closable.id)
    } else if (
      ['PageUp', 'PageDown', 'Home', 'End'].includes(e.key) ||
      (e.key.length === 1 && e.key !== ' ')
    ) {
      e.preventDefault()
    }
  }

  return (
    <div className="nar flex min-w-31 items-center gap-2">
      <NativeSelect
        size="sm"
        className="w-50 min-w-22.5 shrink"
        selectClassName="w-full min-w-0 cursor-pointer truncate pr-8"
        aria-label="Open events"
        title={current?.name ?? 'Open events'}
        data-testid="tab-select"
        options={options}
        value={current?.id ?? ''}
        onKeyDown={onKeyDown}
        onPointerDown={() => (byPointer.current = true)}
        onChange={(e) => {
          const { value } = e.target
          // A mouse choice leaves no focus behind: the next clicker key is the Program's.
          if (byPointer.current) e.target.blur()
          if (value !== CLOSE) onSelect(value)
          else if (closable) onClose(closable.id)
        }}
      />
      {air &&
        (air.event === current ? (
          <span
            className="flex h-9 flex-none items-center"
            role="img"
            aria-label={onAir}
            title={onAir}
            data-testid="tab-air"
          >
            <AirMark state={air.state} />
          </span>
        ) : (
          <ButtonWithTooltip
            size="sm"
            color="tertiary"
            tooltip={onAir}
            tooltipPlacement="bottom"
            aria-label={`Show ${onAir}`}
            data-testid="tab-air"
            noTextPadding
            className="max-w-45 min-w-6.5 px-0 text-quaternary *:data-text:min-w-0 hover:bg-transparent hover:text-secondary"
            onPressStart={headerPressStart}
            onPress={headerPress(() => onSelect(air.event.id))}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              {/* With under 40px the name wraps out of sight: a cut letter says nothing. */}
              <span className="flex h-5 min-w-0 flex-wrap overflow-hidden">
                <span className="h-5 w-px" />
                <span className="min-w-10 flex-1 truncate text-right">{air.event.name}</span>
              </span>
              <AirMark state={air.state} />
            </span>
          </ButtonWithTooltip>
        ))}
    </div>
  )
}
