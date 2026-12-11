import type { ReactElement } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Image01,
  Loading02,
  Snowflake01
} from '../icons'
import { getStatusBadgeSpec, type StatusBadgeIconKey, type StatusBadgeKind } from './badge-status'
import type { IconComponentType, Sizes } from './base/badges/badge-types'
import { Badge, BadgeWithDot, BadgeWithIcon } from './base/badges/badges'
import { cx } from './cx'

function SpinningLoadingIcon({
  className,
  strokeWidth
}: {
  className?: string
  strokeWidth?: string | number
}): ReactElement {
  return (
    <Loading02
      className={cx('animate-spin', className)}
      strokeWidth={strokeWidth}
      aria-hidden="true"
    />
  )
}

const STATUS_ICONS: Record<Exclude<StatusBadgeIconKey, 'dot'>, IconComponentType> = {
  'arrow-right': ArrowRight,
  eye: Eye,
  snowflake: Snowflake01,
  'eye-off': EyeOff,
  image: Image01,
  check: Check,
  loading: SpinningLoadingIcon,
  'alert-triangle': AlertTriangle
}

export interface StatusBadgeProps {
  /** Canonical Bridgecast show/deck status. */
  status: StatusBadgeKind
  /** Optional custom text overriding the canonical label. */
  label?: string
  /** Badge size (`sm` in dense rows and header, `md` in titles). */
  size?: Sizes
  /** Shows only the icon/dot; the word stays in the DOM, visually hidden (header tab tag). */
  iconOnly?: boolean
  className?: string
}

export function StatusBadge({
  status,
  label,
  size = 'sm',
  iconOnly = false,
  className
}: StatusBadgeProps): ReactElement {
  const spec = getStatusBadgeSpec(status)
  const text = label ?? spec.label
  const content = iconOnly ? <span className="sr-only">{text}</span> : text
  // Icon-only is a circle with the mark centred, not a pill with uneven side padding.
  const cls = iconOnly
    ? cx('size-4 shrink-0 justify-center gap-0 p-0 [&_svg]:size-3', className)
    : className

  if (spec.icon === 'dot') {
    return (
      <BadgeWithDot
        type="pill-color"
        size={size}
        color={spec.color}
        className={cx(cls, iconOnly && '[&_svg]:size-2')}
      >
        {content}
      </BadgeWithDot>
    )
  }

  if (spec.icon === null) {
    return (
      <Badge type="pill-color" size={size} color={spec.color} className={cls}>
        {content}
      </Badge>
    )
  }

  const Icon = STATUS_ICONS[spec.icon]
  return (
    <BadgeWithIcon
      type="pill-color"
      size={size}
      color={spec.color}
      iconLeading={Icon}
      className={cls}
    >
      {content}
    </BadgeWithIcon>
  )
}
