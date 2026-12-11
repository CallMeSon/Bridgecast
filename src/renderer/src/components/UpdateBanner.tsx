import { useState } from 'react'
import { AnimatePresence } from 'motion/react'
import type { ReleaseNotesLine } from '../../../shared/update'
import type { UpdateView } from '../update-ui'
import { AlertCircle, CheckCircle, ChevronDown, Download01 } from './icons'
import { ReleaseNotes } from './ReleaseNotes'
import { Button } from './ui-v2/base/buttons/button'
import { ProgressBarBase } from './ui-v2/base/progress-indicators/progress-indicators'
import { ButtonWithTooltip } from './ui-v2/button-with-tooltip'
import { cx } from './ui-v2/cx'
import { MotionNotification } from './ui/motion'
import { BANNER } from './ui/motion-look'
import { headerPress, headerPressStart } from './ui-v2/bridgecast/header-press'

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
  const icon =
    view.progress !== null
      ? Download01
      : banner.primary?.action === 'retry'
        ? AlertCircle
        : CheckCircle
  const progress =
    view.progress === null ? null : Math.max(0, Math.min(100, Math.round(view.progress)))
  return (
    <MotionNotification
      {...BANNER}
      // Anchored under the header at the right edge; scrolls rather than leaving the window.
      className="absolute top-[calc(100%+8px)] right-2 z-20 w-[min(420px,calc(100vw-16px))] max-w-none"
      role="status"
      data-testid="update-banner"
      data-update-ui
      tone="brand"
      icon={icon}
      title={banner.title}
      description={banner.detail}
      actions={
        <>
          {banner.primary && (
            <Button
              size="sm"
              data-testid="update-primary"
              isDisabled={!!banner.primaryDisabledReason}
              onPressStart={headerPressStart}
              onPress={headerPress(onAction)}
            >
              {banner.primary.label}
            </Button>
          )}
          {banner.showLater && (
            <ButtonWithTooltip
              color="secondary"
              size="sm"
              data-testid="update-later"
              tooltip="Hide this banner. The update stays ready and installs when you close Bridgecast with nothing on air."
              onPressStart={headerPressStart}
              onPress={headerPress(onLater)}
            >
              Later
            </ButtonWithTooltip>
          )}
          {banner.showSkip && (
            <ButtonWithTooltip
              color="tertiary"
              size="sm"
              data-testid="update-skip"
              tooltip="Never install this version. Check for updates in Settings brings it back."
              onPressStart={headerPressStart}
              onPress={headerPress(onSkip)}
            >
              Skip this version
            </ButtonWithTooltip>
          )}
        </>
      }
    >
      {banner.primaryDisabledReason && (
        <span className="text-sm font-semibold text-primary" data-testid="update-on-air-reason">
          {banner.primaryDisabledReason}
        </span>
      )}
      {progress !== null && (
        <div className="mt-1 flex items-center gap-3">
          <ProgressBarBase value={progress} />
          <span className="text-sm font-medium text-secondary tabular-nums">{progress}%</span>
        </div>
      )}
      {notes.length > 0 && (
        <div className="mt-1">
          <Button
            color="link-gray"
            size="sm"
            aria-expanded={showNotes}
            iconLeading={
              <ChevronDown
                data-icon="leading"
                className={cx(
                  'size-4 transition-transform motion-reduce:transition-none',
                  showNotes && 'rotate-180'
                )}
              />
            }
            onPress={() => setShowNotes((v) => !v)}
          >
            What&apos;s new
          </Button>
          {showNotes && <ReleaseNotes lines={notes} />}
        </div>
      )}
    </MotionNotification>
  )
}
