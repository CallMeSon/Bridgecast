import { useEffect, useState } from 'react'
import digiohLogo from '../assets/digioh/digioh-logo.svg'
import digiohLogoWhite from '../assets/digioh/digioh-logo-white.svg'
import { isUpdateSupported, type ReleaseNotesLine, type UpdateStatus } from '../../../shared/update'
import { BrandMark } from './BrandMark'
import { ReleaseNotes } from './ReleaseNotes'
import type { SettingsCard } from './settings-parts'
import { Button } from './ui-v2/base/buttons/button'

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

/** Settings > Updates and version, as rows: mark, name, version, tagline and the update block. */
export function useAboutCards({
  onReplayTour,
  update,
  updateNotes
}: {
  onReplayTour(): void
  update: UpdateStatus
  updateNotes: ReleaseNotesLine[]
}): SettingsCard[] {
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
  const supported = isUpdateSupported(update)
  return [
    {
      rows: [
        {
          id: 'version',
          title: `Bridgecast ${version}`,
          label: (
            <span className="font-semibold text-primary">
              Bridgecast {version && <span className="about-line tabular-nums">{version}</span>}
            </span>
          ),
          lead: <BrandMark size={40} />,
          description: 'From slide to screen, live.',
          status: (supported || (update.kind === 'unsupported' && Boolean(update.reason))) && (
            <span className="about-update-status" role="status" aria-live="polite">
              {updateStatusLine(update, checkedIdle)}
            </span>
          ),
          control: supported && (
            <div data-update-ui="">
              <Button
                size="sm"
                color="secondary"
                data-testid="update-check"
                isDisabled={update.kind === 'checking' || update.kind === 'downloading'}
                onPress={check}
              >
                Check for updates
              </Button>
            </div>
          ),
          below: supported && updateNotes.length > 0 && (
            <div className="about-update-notes mt-4 flex flex-col gap-1 text-sm text-tertiary">
              <strong className="text-secondary">What&apos;s new</strong>
              <ReleaseNotes lines={updateNotes} />
            </div>
          )
        },
        {
          id: 'tour',
          title: 'Show the tour again',
          label: (
            <span className="flex items-center gap-2 text-xs font-normal text-tertiary">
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
            </span>
          ),
          control: (
            <Button size="sm" color="secondary" onPress={onReplayTour} data-testid="show-tour">
              Show the tour again
            </Button>
          )
        }
      ]
    }
  ]
}
