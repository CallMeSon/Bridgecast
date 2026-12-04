import { useState } from 'react'
import {
  CaretDownIcon,
  CheckCircleIcon,
  DownloadSimpleIcon,
  WarningCircleIcon
} from '@phosphor-icons/react'
import type { ReleaseNotesLine } from '../../../shared/update'
import type { UpdateView } from '../update-ui'
import { ReleaseNotes } from './ReleaseNotes'
import { Alert, AlertDescription, AlertTitle } from './ui/alert'
import { Button } from './ui/button'
import { Progress } from './ui/progress'

/**
 * One banner per update version, shown under the header. It never takes focus:
 * a clicker's Space still runs Program's Next (the global key guard handles it).
 */
export function UpdateBanner({
  view,
  notes,
  onAction,
  onLater,
  onSkip
}: {
  view: UpdateView
  notes: ReleaseNotesLine[]
  onAction(): void
  onLater(): void
  onSkip(): void
}): React.JSX.Element | null {
  const [showNotes, setShowNotes] = useState(false)
  const banner = view.banner
  if (!banner) return null
  const Icon =
    view.progress !== null
      ? DownloadSimpleIcon
      : banner.primary?.action === 'retry'
        ? WarningCircleIcon
        : CheckCircleIcon
  return (
    <Alert
      variant="popover"
      className="update-banner"
      role="status"
      data-testid="update-banner"
      data-update-ui
    >
      <Icon className="ph" size={20} aria-hidden="true" />
      <div className="update-copy">
        <AlertTitle className="update-title">{banner.title}</AlertTitle>
        <AlertDescription className="update-detail">{banner.detail}</AlertDescription>
        {banner.primaryDisabledReason && (
          <span className="update-reason" data-testid="update-on-air-reason">
            {banner.primaryDisabledReason}
          </span>
        )}
        {notes.length > 0 && (
          <div className="update-more">
            <button
              type="button"
              className="update-notes-toggle"
              aria-expanded={showNotes}
              onClick={() => setShowNotes((v) => !v)}
            >
              <CaretDownIcon size={12} aria-hidden="true" />
              What&apos;s new
            </button>
            {showNotes && <ReleaseNotes lines={notes} />}
          </div>
        )}
      </div>
      {view.progress !== null && (
        <Progress
          className="update-progress"
          value={Math.max(0, Math.min(100, Math.round(view.progress)))}
          aria-label="Download progress"
        />
      )}
      <div className="update-actions">
        {banner.primary && (
          <Button
            variant="default"
            size="sm"
            data-testid="update-primary"
            disabled={!!banner.primaryDisabledReason}
            title={banner.primaryDisabledReason ?? undefined}
            onClick={onAction}
          >
            {banner.primary.label}
          </Button>
        )}
        {banner.showLater && (
          <Button
            variant="outline"
            size="sm"
            data-testid="update-later"
            title="Hide this banner. The update stays ready and installs when you close Bridgecast with nothing on air."
            onClick={onLater}
          >
            Later
          </Button>
        )}
        {banner.showSkip && (
          <Button
            variant="outline"
            size="sm"
            data-testid="update-skip"
            title="Never install this version. Check for updates in Settings brings it back."
            onClick={onSkip}
          >
            Skip this version
          </Button>
        )}
      </div>
    </Alert>
  )
}
