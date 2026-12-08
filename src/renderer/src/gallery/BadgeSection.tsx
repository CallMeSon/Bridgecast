import type { ReactElement } from 'react'
import { AlertCircle, CheckCircle, PauseCircle } from '../components/icons'
import {
  STATUS_BADGE_KINDS,
  type BadgeColor,
  type StatusBadgeKind
} from '../components/ui-v2/badge-status'
import {
  Badge,
  BadgeIcon,
  BadgeWithButton,
  BadgeWithDot,
  BadgeWithIcon
} from '../components/ui-v2/base/badges/badges'
import { StatusBadge } from '../components/ui-v2/status-badge'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

const BADGE_COLORS: readonly { color: BadgeColor; label: string }[] = [
  { color: 'gray', label: 'Gray' },
  { color: 'brand', label: 'Brand' },
  { color: 'error', label: 'Error' },
  { color: 'warning', label: 'Warning' },
  { color: 'success', label: 'Success' },
  { color: 'blue', label: 'Blue' }
]

const STATUS_MD_SAMPLE: readonly StatusBadgeKind[] = [
  'live',
  'next',
  'frozen',
  'standby',
  'ready',
  'hold',
  'error'
]

export function BadgeSection(): ReactElement {
  return (
    <GallerySectionCard
      id="badge"
      title="Badge"
      subtitle="components/ui-v2/base/badges/badges.tsx (Untitled CLI) + status-badge.tsx wrapper with Untitled icons and filled Dot for LIVE."
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end gap-6">
          {BADGE_COLORS.map(({ color, label }) => (
            <GallerySpecimen key={color} label={color}>
              <Badge color={color}>{label}</Badge>
            </GallerySpecimen>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-10">
          <GallerySpecimen label="Sizes">
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge size="sm" color="success">
                Ready
              </Badge>
              <Badge size="md" color="success">
                Ready
              </Badge>
              <Badge size="lg" color="success">
                Ready
              </Badge>
            </div>
          </GallerySpecimen>

          <GallerySpecimen label="Types (color, modern)">
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge type="color" color="success">
                Ready
              </Badge>
              <Badge type="modern" color="gray">
                Modern
              </Badge>
            </div>
          </GallerySpecimen>

          <GallerySpecimen label="With dot">
            <div className="flex flex-wrap items-center gap-2.5">
              <BadgeWithDot color="brand">LIVE</BadgeWithDot>
              <BadgeWithDot color="success">Ready</BadgeWithDot>
              <BadgeWithDot color="warning">HOLD</BadgeWithDot>
            </div>
          </GallerySpecimen>

          <GallerySpecimen label="With icon">
            <div className="flex flex-wrap items-center gap-2.5">
              <BadgeWithIcon color="success" iconLeading={CheckCircle}>
                Connected
              </BadgeWithIcon>
              <BadgeWithIcon color="warning" iconLeading={PauseCircle}>
                HOLD
              </BadgeWithIcon>
              <BadgeWithIcon color="error" iconLeading={AlertCircle}>
                Error
              </BadgeWithIcon>
            </div>
          </GallerySpecimen>

          <GallerySpecimen label="With button / Icon only">
            <div className="flex flex-wrap items-center gap-2.5">
              <BadgeWithButton color="gray" buttonLabel="Remove tag">
                HDMI 1
              </BadgeWithButton>
              <BadgeIcon color="brand" icon={CheckCircle} />
            </div>
          </GallerySpecimen>
        </div>

        <GallerySpecimen label="Status badges (sm: dense rows and header)">
          <div className="flex flex-wrap items-center gap-2.5">
            {STATUS_BADGE_KINDS.map((status) => (
              <StatusBadge key={status} status={status} size="sm" />
            ))}
          </div>
        </GallerySpecimen>

        <GallerySpecimen label="Status badges (md: titles)">
          <div className="flex flex-wrap items-center gap-2.5">
            {STATUS_MD_SAMPLE.map((status) => (
              <StatusBadge key={status} status={status} size="md" />
            ))}
          </div>
        </GallerySpecimen>
      </div>
    </GallerySectionCard>
  )
}
