import type { ReactElement, ReactNode } from 'react'
import { Badge } from '../base/badges/badges'
import { StatusBadge } from '../status-badge'
import type { SlideRole } from '../../../model'

export interface SlideStripThumbnailProps {
  number: number
  role?: SlideRole
  children: ReactNode
  overlays?: ReactNode
}

/** Visual frame shared by the Slide strip thumbnails; navigation stays with the caller. */
export function SlideStripThumbnail({
  number,
  role,
  children,
  overlays
}: SlideStripThumbnailProps): ReactElement {
  const status =
    role === 'live' || role === 'next' || role === 'frozen' || role === 'preview' ? role : null

  return (
    <div className="im">
      {children}
      <span className="no">
        <span>{number}</span>
        {status === 'live' && (
          <Badge type="pill-color" size="sm" color="brand">
            LIVE
          </Badge>
        )}
        {status && status !== 'live' && <StatusBadge status={status} size="sm" />}
      </span>
      {overlays}
    </div>
  )
}
