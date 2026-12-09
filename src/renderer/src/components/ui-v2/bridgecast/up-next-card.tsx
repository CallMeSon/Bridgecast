import type { ReactNode } from 'react'
import { cx } from '../cx'

export interface UpNextCardProps {
  preview: ReactNode
  badge?: ReactNode
  deckName?: string
  position?: string
  caption?: ReactNode
  navigation?: ReactNode
  className?: string
}

/** The slide-first Up next composition shared by live and frozen Preview states. */
export function UpNextCard({
  preview,
  badge,
  deckName,
  position,
  caption,
  navigation,
  className
}: UpNextCardProps): React.JSX.Element {
  return (
    <div className={cx('up-next-card', className)}>
      <div className="up-next-preview">
        {preview}
        {badge && <div className="up-next-badge">{badge}</div>}
      </div>
      <div className="up-next-meta">
        <span className="up-next-name" title={deckName}>
          {deckName}
        </span>
        <span className="up-next-position" data-testid="next-pos">
          {position}
        </span>
      </div>
      {caption && <div className="up-next-caption cap">{caption}</div>}
      {navigation}
    </div>
  )
}
