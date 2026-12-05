import { CLICKER_KEYS, type ClickerKeyId } from '../../../shared/clicker'
import { keyNotes } from './clicker-view'
import { Switch } from './Switch'
import { useClickerStatus } from './useClickerStatus'
import { Button } from './ui/button'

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
    <section className="set-section" aria-labelledby="set-clicker" data-testid="settings-clicker">
      <div className="set-row">
        <div>
          <h3 id="set-clicker">Clicker works when Bridgecast is in the background</h3>
          <p className="hint">
            While something is on air and no Bridgecast window is focused, the keys below go to
            Bridgecast instead of other apps. This includes the same keys on your keyboard.
          </p>
        </div>
        <Switch
          id="global-clicker"
          labelledBy="set-clicker"
          checked={status.enabled}
          onChange={setOn}
          testId="settings-global-clicker"
        />
      </div>
      {ROWS.map((row) => (
        <div className="clicker-keys" role="group" aria-label={row.label} key={row.type}>
          <span className="clicker-keys-label" aria-hidden="true">
            {row.label}
          </span>
          {CLICKER_KEYS.filter((k) => k.action.type === row.type).map((k) => (
            <Button
              key={k.id}
              variant="hold"
              size="sm"
              className="clicker-key"
              data-testid={`clicker-key-${k.id}`}
              aria-pressed={status.keys.includes(k.id)}
              disabled={!status.enabled}
              onClick={() => toggle(k.id)}
            >
              {k.label}
            </Button>
          ))}
        </div>
      ))}
      {keyNotes(status).map((note) => (
        <p className="hint" role="status" data-testid="settings-clicker-note" key={note}>
          {note}
        </p>
      ))}
      {error && (
        <p className="hint" role="alert" data-testid="settings-clicker-error">
          {error}
        </p>
      )}
    </section>
  )
}
