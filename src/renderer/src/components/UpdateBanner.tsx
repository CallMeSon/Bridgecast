import { useState } from 'react'
import { ChevronDown, CircleAlert, CircleCheck, Download } from 'lucide-react'
import type { ReleaseNotesLine } from '../../../shared/update'
import type { UpdateView } from '../update-ui'
import { ReleaseNotes } from './ReleaseNotes'
import { AlertDescription, AlertTitle } from './ui/alert'
import { AnimatePresence } from 'motion/react'
import { MotionAlert } from './ui/motion'
import { BANNER } from './ui/motion-look'
import { Button } from './ui/button'
import { Progress } from './ui/progress'

/**
 * One banner per update version, shown under the header. It never takes focus:
 * a clicker's Space still runs Program's Next (the global key guard handles it).
 */
interface Props {
  view: UpdateView
  notes: ReleaseNotesLine[]
  onAction(): void
  onLater(): void
  onSkip(): void
}

export function UpdateBanner(props: Props): React.JSX.Element {
  const banner = props.view.banner
  // AnimatePresence keeps the leaving banner's last render, so its text stays while it fades.
  return (
    <AnimatePresence initial={false}>
      {banner && <UpdateBannerBody key="update-banner" {...props} banner={banner} />}
    </AnimatePresence>
  )
}

function UpdateBannerBody({
  view,
  banner,
  notes,
  onAction,
  onLater,
  onSkip
}: Props & { banner: NonNullable<UpdateView['banner']> }): React.JSX.Element {
  const [showNotes, setShowNotes] = useState(false)
  const Icon =
    view.progress !== null
      ? Download
      : banner.primary?.action === 'retry'
        ? CircleAlert
        : CircleCheck
  return (
    <MotionAlert
      {...BANNER}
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
              <ChevronDown size={12} aria-hidden="true" />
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
    </MotionAlert>
  )
}
