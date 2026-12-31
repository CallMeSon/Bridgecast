import { useEffect, useRef, useState } from 'react'
import { BrandMark } from './BrandMark'
import digiohLogo from '../assets/digioh/digioh-logo.svg'
import digiohLogoWhite from '../assets/digioh/digioh-logo-white.svg'
import { AppearanceSection } from './AppearanceSection'
import { SoundSection } from './SoundSection'
import { ImportFormat } from './ImportFormat'
import { PptPlayerChoice } from './PptPlayerChoice'
import { WebAccountsSection, type WebAccountsSectionProps } from './WebAccountsSection'
import { WebChromeSection } from './WebChromeSection'
import { ClickerSection } from './ClickerSection'
import { ReleaseNotes } from './ReleaseNotes'
import type { AudioSettings, PptImportFormat, PptPlayer } from '../../../shared/settings'
import { isUpdateSupported, type ReleaseNotesLine, type UpdateStatus } from '../../../shared/update'
import type { AccentId, PanelStyle, Theme, ThemePref } from '../appearance'
import { XClose } from './icons'
import { Button } from './ui-v2/base/buttons/button'
import { Dialog, DialogContent, DialogTitle } from './ui-v2/bridgecast/dialog'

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
  /** Settings > About: shows the first-run tour again. */
  onReplayTour(): void
  /** Only given on Linux (LibreOffice engine). */
  importFormat?: { value: PptImportFormat; onChange(v: PptImportFormat): void }
  /** Only given by the Tauri app (Electron has no player). `running` is what runs since start. */
  pptPlayer?: { value: PptPlayer; running: PptPlayer; onChange(v: PptPlayer): void }
  /** Only given by the Tauri app on Windows (named WebView2 website accounts). */
  webAccounts?: WebAccountsSectionProps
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
      return status.reason ?? ''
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
    <section
      className="flex flex-col gap-3 border-t border-secondary px-6 py-4"
      aria-labelledby="set-about"
    >
      <h3 id="set-about" className="sr-only">
        About
      </h3>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-center gap-4">
          <BrandMark size={40} />
          <div className="flex min-w-0 flex-col">
            <p className="m-0 text-sm font-semibold text-primary">
              Bridgecast {version && <span className="about-line tabular-nums">{version}</span>}
            </p>
            <p className="m-0 text-sm text-tertiary">
              From slide to screen, live.{' '}
              {(isUpdateSupported(update) ||
                (update.kind === 'unsupported' && Boolean(update.reason))) && (
                <span className="about-update-status" role="status" aria-live="polite">
                  {updateStatusLine(update, checkedIdle)}
                </span>
              )}
            </p>
            <p className="m-0 flex items-center gap-2 text-xs text-tertiary">
              <span>Powered by</span>
              <img
                className="about-digioh about-digioh-light"
                src={digiohLogo}
                alt="DigiOH"
                height={18}
              />
              <img
                className="about-digioh about-digioh-dark"
                src={digiohLogoWhite}
                alt=""
                height={18}
              />
            </p>
          </div>
        </div>
        <div
          className="flex flex-wrap items-center gap-3"
          data-update-ui={isUpdateSupported(update) || undefined}
        >
          {isUpdateSupported(update) && (
            <Button
              size="md"
              color="secondary"
              data-testid="update-check"
              isDisabled={update.kind === 'checking' || update.kind === 'downloading'}
              onPress={check}
            >
              Check for updates
            </Button>
          )}
          <Button size="md" color="secondary" onPress={onReplayTour} data-testid="show-tour">
            Show the tour again
          </Button>
        </div>
      </div>
      {isUpdateSupported(update) && updateNotes.length > 0 && (
        <div className="about-update-notes flex flex-col gap-1 text-sm text-tertiary">
          <strong className="text-secondary">What&apos;s new</strong>
          <ReleaseNotes lines={updateNotes} />
        </div>
      )}
    </section>
  )
}

export function SettingsDialog(p: Props): React.JSX.Element {
  const { open, onClose } = p
  const close = useRef<HTMLSpanElement>(null)
  // Escape, a click on the scrim and Close all close it; the focus goes back to the gear.
  return (
    <Dialog open={open} onOpenChange={() => onClose()}>
      <DialogContent
        size="lg"
        data-testid="settings-dialog"
        initialFocus={() => close.current?.querySelector('button')}
        className="settings-dialog"
      >
        <div className="flex flex-none items-center justify-between border-b border-secondary px-6 py-3">
          <DialogTitle className="text-lg">Settings</DialogTitle>
          <span ref={close}>
            <Button
              size="sm"
              color="secondary"
              iconLeading={XClose}
              onPress={onClose}
              data-testid="settings-close"
            >
              Close
            </Button>
          </span>
        </div>
        <div className="set-body grid min-h-0 flex-1 grid-cols-1 items-start gap-x-10 gap-y-5 overflow-y-auto px-6 py-5 md:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-5">
            <AppearanceSection {...p} />
            <hr className="m-0 border-0 border-t border-secondary" />
            <ClickerSection />
            <WebChromeSection />
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            <SoundSection audio={p.audio} />
            {p.pptPlayer && (
              <>
                <hr className="m-0 border-0 border-t border-secondary" />
                <section
                  className="flex flex-col gap-4"
                  aria-labelledby="set-ppt"
                  data-testid="settings-ppt"
                >
                  <h3 id="set-ppt" className="m-0 text-md font-semibold text-primary">
                    PowerPoint files
                  </h3>
                  <PptPlayerChoice {...p.pptPlayer} />
                </section>
              </>
            )}
            {p.webAccounts && (
              <>
                <hr className="m-0 border-0 border-t border-secondary" />
                <WebAccountsSection {...p.webAccounts} />
              </>
            )}
            {p.importFormat && (
              <>
                <hr className="m-0 border-0 border-t border-secondary" />
                <section
                  className="flex flex-col gap-4"
                  aria-labelledby="set-import"
                  data-testid="settings-import"
                >
                  <h3 id="set-import" className="m-0 text-md font-semibold text-primary">
                    Import
                  </h3>
                  <ImportFormat value={p.importFormat.value} onChange={p.importFormat.onChange} />
                </section>
              </>
            )}
          </div>
        </div>
        <AboutSection onReplayTour={p.onReplayTour} update={p.update} updateNotes={p.updateNotes} />
      </DialogContent>
    </Dialog>
  )
}
