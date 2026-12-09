import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { BrandMark } from './BrandMark'
import digiohLogo from '../assets/digioh/digioh-logo.svg'
import digiohLogoWhite from '../assets/digioh/digioh-logo-white.svg'
import { AppearanceSection } from './AppearanceSection'
import { SoundSection } from './SoundSection'
import { ImportFormat } from './ImportFormat'
import { WebChromeSection } from './WebChromeSection'
import { ClickerSection } from './ClickerSection'
import { ReleaseNotes } from './ReleaseNotes'
import type { AudioSettings, PptImportFormat } from '../../../shared/settings'
import { isUpdateSupported, type ReleaseNotesLine, type UpdateStatus } from '../../../shared/update'
import type { AccentId, PanelStyle, Theme, ThemePref } from '../appearance'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogTitle } from './ui/dialog'

interface Props {
  open: boolean
  onClose(): void
  theme: Theme
  themePref: ThemePref
  onThemePref(p: ThemePref): void
  accent: AccentId
  onAccent(a: AccentId): void
  customHex: string
  onCustomHex(hex: string): void
  panelStyle: PanelStyle
  onPanelStyle(s: PanelStyle): void
  reduceMotion: boolean
  onReduceMotion(on: boolean): void
  audio: AudioSettings | null
  onAudioSaved(a: AudioSettings): void
  /** Settings > About: shows the first-run tour again. */
  onReplayTour(): void
  /** Only given on Linux (LibreOffice engine). */
  importFormat?: { value: PptImportFormat; onChange(v: PptImportFormat): void }
  /** Live update state, owned by App and passed down. */
  update: UpdateStatus
  /** Plain release-note lines of the announced version. */
  updateNotes: ReleaseNotesLine[]
}

function updateStatusLine(status: UpdateStatus, checkedIdle: boolean): string {
  switch (status.kind) {
    case 'idle':
      if (checkedIdle && status.checkFailed) {
        return 'Could not check for updates. Check your connection and try again.'
      }
      return checkedIdle ? "You're up to date." : 'No update information available.'
    case 'checking':
      return 'Checking for updates…'
    case 'available':
      return `Bridgecast ${status.version} is available.`
    case 'downloading':
      return `Downloading Bridgecast ${status.version}… ${Math.round(status.percent)}%`
    case 'ready':
      return `Bridgecast ${status.version} is downloaded. It installs when you close Bridgecast.`
    case 'error':
      return status.message
    case 'unsupported':
      return ''
  }
}

/** About: mark, name, version, tagline and the update block. */
function AboutSection({
  onReplayTour,
  update,
  updateNotes
}: {
  onReplayTour(): void
  update: UpdateStatus
  updateNotes: ReleaseNotesLine[]
}): React.JSX.Element {
  const [version, setVersion] = useState('')
  const [checkedIdle, setCheckedIdle] = useState(false)
  useEffect(() => {
    window.api
      .getAppVersion()
      .then(setVersion)
      .catch(() => setVersion(''))
  }, [])
  const check = (): void => {
    setCheckedIdle(false)
    window.api.checkForUpdate().then(
      (s) => setCheckedIdle(s.kind === 'idle'),
      () => undefined
    )
  }
  return (
    <section className="set-section about" aria-labelledby="set-about">
      <h3 id="set-about">About</h3>
      <div className="about-brand">
        <BrandMark size={48} />
        <div>
          <p className="about-name">Bridgecast</p>
          {version && <p className="about-line num">{version}</p>}
          <p className="about-line">From slide to screen, live.</p>
        </div>
      </div>
      <p className="about-powered">
        <span>Powered by</span>
        <img
          className="about-digioh about-digioh-light"
          src={digiohLogo}
          alt="DigiOH"
          height={18}
        />
        <img className="about-digioh about-digioh-dark" src={digiohLogoWhite} alt="" height={18} />
      </p>
      {isUpdateSupported(update) && (
        <div className="about-update" data-update-ui>
          <div className="about-update-row">
            <span className="about-update-status" role="status" aria-live="polite">
              {updateStatusLine(update, checkedIdle)}
            </span>
            <Button
              variant="outline"
              size="sm"
              data-testid="update-check"
              disabled={update.kind === 'checking' || update.kind === 'downloading'}
              onClick={check}
            >
              Check for updates
            </Button>
          </div>
          {updateNotes.length > 0 && (
            <div className="about-update-notes">
              <strong>What&apos;s new</strong>
              <ReleaseNotes lines={updateNotes} />
            </div>
          )}
        </div>
      )}
      <div className="about-actions">
        <Button variant="outline" size="sm" onClick={onReplayTour} data-testid="show-tour">
          Show the tour again
        </Button>
      </div>
    </section>
  )
}

export function SettingsDialog(p: Props): React.JSX.Element {
  const { open, onClose } = p
  const close = useRef<HTMLButtonElement>(null)
  // Escape, a click on the scrim and Close all close it; the focus goes back to the gear.
  return (
    <Dialog open={open} onOpenChange={() => onClose()}>
      <DialogContent size="lg" data-testid="settings-dialog" initialFocus={close}>
        <div className="set-head">
          <DialogTitle>Settings</DialogTitle>
          <Button
            ref={close}
            variant="outline"
            size="sm"
            onClick={onClose}
            data-testid="settings-close"
          >
            <X size={14} />
            Close
          </Button>
        </div>
        <div className="set-body">
          <AppearanceSection {...p} />
          {p.importFormat && (
            <section
              className="set-section"
              aria-labelledby="set-import"
              data-testid="settings-import"
            >
              <h3 id="set-import">Import</h3>
              <ImportFormat value={p.importFormat.value} onChange={p.importFormat.onChange} />
            </section>
          )}
          <ClickerSection />
          <WebChromeSection />
          <SoundSection audio={p.audio} onSaved={p.onAudioSaved} />
          <AboutSection
            onReplayTour={p.onReplayTour}
            update={p.update}
            updateNotes={p.updateNotes}
          />
        </div>
      </DialogContent>
    </Dialog>
  )
}
