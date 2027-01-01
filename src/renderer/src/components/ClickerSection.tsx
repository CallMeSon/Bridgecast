import { CLICKER_KEYS, type ClickerKeyId } from '../../../shared/clicker'
import { keyNotes } from './clicker-view'
import { useClickerStatus } from './useClickerStatus'
import type { SettingsCard } from './settings-parts'
import { Checkbox } from './ui-v2/base/checkbox/checkbox'
import { SwitchControl } from './ui-v2/bridgecast/settings-controls'

const ROWS = [
  { label: 'Next', type: 'next' },
  { label: 'Previous', type: 'prev' },
  { label: 'Black', type: 'toggleBlack' }
] as const

/**
 * Settings > Shortcuts and clicker, the clicker's card: the picked keys step the Program even
 * while another app is in front. On by default; applies at once. No card until the state is read.
 */
export function useClickerCards(): SettingsCard[] {
  const { status, error, setOn, setKeys } = useClickerStatus()
  if (!status) return []
  const toggle = (id: ClickerKeyId): void =>
    setKeys(status.keys.includes(id) ? status.keys.filter((k) => k !== id) : [...status.keys, id])

  return [
    {
      testId: 'settings-clicker',
      rows: [
        {
          id: 'clicker-bg',
          title: 'Works when Bridgecast is in the background',
          description:
            'While something is on air and no Bridgecast window is focused, these keys go to Bridgecast.',
          control: (
            <SwitchControl
              labelledBy="set-clicker-bg"
              checked={status.enabled}
              onChange={setOn}
              testId="settings-global-clicker"
            />
          )
        },
        ...ROWS.map((row) => ({
          id: `clicker-${row.type}`,
          title: row.label,
          control: (
            <div className="flex flex-wrap gap-x-4 gap-y-2" role="group" aria-label={row.label}>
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
          )
        }))
      ],
      note: (
        <>
          {keyNotes(status).map((note) => (
            <p className="m-0" role="status" data-testid="settings-clicker-note" key={note}>
              {note}
            </p>
          ))}
          {error && (
            <p
              className="m-0 text-error-primary"
              role="alert"
              data-testid="settings-clicker-error"
            >
              {error}
            </p>
          )}
        </>
      )
    }
  ]
}
