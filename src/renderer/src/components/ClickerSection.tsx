import { CLICKER_KEYS, type ClickerKeyId } from '../../../shared/clicker'
import { keyNotes } from './clicker-view'
import { useClickerStatus } from './useClickerStatus'
import { Checkbox } from './ui-v2/base/checkbox/checkbox'
import { SettingsRow } from './ui-v2/patterns/settings-row'
import { SwitchControl } from './ui-v2/bridgecast/settings-controls'

const ROWS = [
  { label: 'Next', type: 'next' },
  { label: 'Previous', type: 'prev' },
  { label: 'Black', type: 'toggleBlack' }
] as const

/**
 * Settings > Clicker: the picked keys step the Program even while another app is in front. On by
 * default; applies at once.
 */
export function ClickerSection(): React.JSX.Element | null {
  const { status, error, setOn, setKeys } = useClickerStatus()
  if (!status) return null
  const toggle = (id: ClickerKeyId): void =>
    setKeys(status.keys.includes(id) ? status.keys.filter((k) => k !== id) : [...status.keys, id])

  return (
    <section
      className="flex flex-col gap-4"
      aria-labelledby="set-clicker"
      data-testid="settings-clicker"
    >
      <h3 id="set-clicker" className="m-0 text-md font-semibold text-primary">
        Clicker
      </h3>
      <SettingsRow
        label={<span id="set-clicker-bg">Works when Bridgecast is in the background</span>}
        description="While something is on air and no Bridgecast window is focused, these keys go to Bridgecast."
      >
        <SwitchControl
          labelledBy="set-clicker-bg"
          checked={status.enabled}
          onChange={setOn}
          testId="settings-global-clicker"
        />
      </SettingsRow>
      <div className="flex flex-col gap-3">
        {ROWS.map((row) => (
          <div
            className="flex items-center gap-4"
            role="group"
            aria-label={row.label}
            key={row.type}
          >
            <span className="w-16 flex-none text-sm font-medium text-secondary" aria-hidden="true">
              {row.label}
            </span>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {CLICKER_KEYS.filter((k) => k.action.type === row.type).map((k) => (
                <Checkbox
                  key={k.id}
                  size="sm"
                  label={k.label}
                  data-testid={`clicker-key-${k.id}`}
                  isSelected={status.keys.includes(k.id)}
                  isDisabled={!status.enabled}
                  onChange={() => toggle(k.id)}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      {keyNotes(status).map((note) => (
        <p
          className="m-0 text-sm text-tertiary"
          role="status"
          data-testid="settings-clicker-note"
          key={note}
        >
          {note}
        </p>
      ))}
      {error && (
        <p
          className="m-0 text-sm text-error-primary"
          role="alert"
          data-testid="settings-clicker-error"
        >
          {error}
        </p>
      )}
    </section>
  )
}
