import { useEffect, useState } from 'react'
import { Check, Copy01 } from './icons'
import type { Settings } from '../../../shared/settings'
import {
  OMT_DROPS,
  OMT_NO_RECEIVERS,
  OMT_NO_SOUND,
  OMT_START_FAILED,
  omtBadge,
  type OmtSettings,
  type OmtStatus
} from '../../../shared/omt'
import { errorMessage } from '../model'
import { useNoReceiversHint } from '../omt'
import { Switch } from './Switch'
import { Button } from './ui-v2/base/buttons/button'
import { InputBase } from './ui-v2/base/input/input'
import { PopStatus } from './ui-v2/patterns/pop-status'

interface Props {
  omt: OmtSettings
  status: OmtStatus | null
  onSaved(s: Settings): void
}

function statusText(omt: OmtSettings, s: OmtStatus | null): string {
  if (!omt.enabled || !s || s.state === 'off') return 'Off'
  if (s.state === 'error') return s.message ?? OMT_START_FAILED
  if (s.state === 'starting') return 'Starting OMT output…'
  return s.connections > 0 ? `Live. ${omtBadge(s).text.slice(6)}` : 'Live, waiting for a receiver'
}

/**
 * "OMT output" part of the output popover: on/off, the source name receivers list,
 * the Source string to copy, and the status with its warnings.
 * Changes apply at once; the name is saved on Enter or when the field loses focus.
 * The frame rate is shared with NDI and lives in NetworkSection.
 */
export function OmtSection({ omt, status, onSaved }: Props): React.JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState(omt.name)
  const [savedName, setSavedName] = useState(omt.name)
  const [copied, setCopied] = useState(false)
  const noReceivers = useNoReceiversHint(status)

  // The saved name changed (sanitized by main, or elsewhere): the field shows it.
  if (savedName !== omt.name) {
    setSavedName(omt.name)
    setName(omt.name)
  }

  useEffect(() => {
    if (!copied) return
    const id = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(id)
  }, [copied])

  const save = async (next: OmtSettings): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const saved = await window.api.setOmt(next)
      onSaved(saved)
      // Show what main kept (trimmed, or the default name for an empty one).
      setName(saved.omt.name)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const commitName = (): void => {
    if (name === omt.name) return
    void save({ ...omt, name })
  }

  const copy = async (): Promise<void> => {
    if (!status?.address) return
    try {
      await navigator.clipboard.writeText(status.address)
      setCopied(true)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  const tone = omtBadge(status).tone
  const running = omt.enabled && status?.state === 'running'
  const warnings = [
    status?.warning === 'drops' && OMT_DROPS,
    (noReceivers || status?.warning === 'no-receivers') && OMT_NO_RECEIVERS,
    status?.warning === 'no-sound' && OMT_NO_SOUND
  ].filter((w): w is string => !!w)

  return (
    <section className="pop-section" aria-labelledby="omt-title" data-testid="omt-section">
      <div className="pop-head">
        <label className="pop-title" id="omt-title" htmlFor="omt-switch">
          OMT output
        </label>
        <Switch
          id="omt-switch"
          labelledBy="omt-title"
          checked={omt.enabled}
          disabled={busy}
          describedBy="omt-message"
          testId="omt-switch"
          onChange={(enabled) => void save({ ...omt, name, enabled })}
        />
      </div>

      <PopStatus
        id="omt-message"
        tone={tone === 'error' ? 'error' : tone === 'ok' ? 'ok' : 'off'}
        testId="omt-message"
      >
        {statusText(omt, status)}
      </PopStatus>
      {warnings.map((w) => (
        <PopStatus key={w} tone="warn" testId="omt-warning">
          {w}
        </PopStatus>
      ))}

      <div className="field">
        <label htmlFor="omt-name">Source name</label>
        <InputBase
          size="md"
          id="omt-name"
          data-testid="omt-name"
          value={name}
          maxLength={64}
          readOnly={busy}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            commitName()
          }}
          onBlur={commitName}
        />
        <span className="hint">The name vMix, OBS and other receivers list.</span>
      </div>

      {running && status?.address && (
        <div className="field">
          <span className="row-label" id="omt-source-title">
            Source
          </span>
          <div className="omt-source">
            <span className="num" aria-labelledby="omt-source-title" data-testid="omt-address">
              {status.address}
            </span>
            <Button
              color="secondary"
              size="xs"
              iconLeading={Copy01}
              data-testid="omt-copy"
              onClick={() => void copy()}
            >
              Copy
            </Button>
          </div>
          <span className="hint" role="status" data-testid="omt-copied">
            {copied ? (
              <>
                <Check aria-hidden="true" className="size-3.5" /> Copied
              </>
            ) : (
              'Paste it in a receiver to add Bridgecast by hand.'
            )}
          </span>
        </div>
      )}

      {error && (
        <PopStatus tone="error" role="alert" testId="omt-error" className="pop-error">
          {error}
        </PopStatus>
      )}
    </section>
  )
}
