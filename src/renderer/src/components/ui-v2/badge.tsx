import {
  ArrowRight,
  Broadcast,
  Check,
  Circle,
  CircleNotch,
  Eye,
  EyeSlash,
  Image,
  Snowflake,
  Warning,
  X,
  type IconProps
} from '@phosphor-icons/react'
import type { FC, MouseEventHandler, ReactElement, ReactNode } from 'react'
import { ICON_SIZE, ICON_WEIGHT_ACTIVE } from '../icons'
import {
  STATUS_BADGE_MAP,
  type BadgeColor,
  type BadgeSize,
  type BadgeType,
  type StatusBadgeIconKey,
  type StatusBadgeKind
} from './badge-status'
import { cx } from './cx'

export type {
  BadgeColor,
  BadgeSize,
  BadgeType,
  StatusBadgeIconKey,
  StatusBadgeKind,
  StatusBadgeSpec
} from './badge-status'

export type BadgeIconComponent = FC<IconProps>

const filledBadgeColors: Record<BadgeColor, { root: string; addon: string; addonButton: string }> =
  {
    gray: {
      root: 'bg-utility-neutral-50 text-utility-neutral-700 ring-utility-neutral-200',
      addon: 'text-utility-neutral-500',
      addonButton:
        'hover:bg-utility-neutral-100 text-utility-neutral-400 hover:text-utility-neutral-500'
    },
    brand: {
      root: 'bg-utility-brand-50 text-utility-brand-700 ring-utility-brand-200',
      addon: 'text-utility-brand-500',
      addonButton: 'hover:bg-utility-brand-100 text-utility-brand-400 hover:text-utility-brand-500'
    },
    error: {
      root: 'bg-utility-red-50 text-utility-red-700 ring-utility-red-200',
      addon: 'text-utility-red-500',
      addonButton: 'hover:bg-utility-red-100 text-utility-red-400 hover:text-utility-red-500'
    },
    warning: {
      root: 'bg-utility-yellow-50 text-utility-yellow-700 ring-utility-yellow-200',
      addon: 'text-utility-yellow-500',
      addonButton:
        'hover:bg-utility-yellow-100 text-utility-yellow-400 hover:text-utility-yellow-500'
    },
    success: {
      root: 'bg-utility-green-50 text-utility-green-700 ring-utility-green-200',
      addon: 'text-utility-green-500',
      addonButton: 'hover:bg-utility-green-100 text-utility-green-400 hover:text-utility-green-500'
    },
    blue: {
      root: 'bg-utility-blue-50 text-utility-blue-700 ring-utility-blue-200',
      addon: 'text-utility-blue-500',
      addonButton: 'hover:bg-utility-blue-100 text-utility-blue-400 hover:text-utility-blue-500'
    },
    orange: {
      root: 'bg-utility-orange-50 text-utility-orange-700 ring-utility-orange-200',
      addon: 'text-utility-orange-500',
      addonButton:
        'hover:bg-utility-orange-100 text-utility-orange-400 hover:text-utility-orange-500'
    }
  }

const modernRoot = 'bg-bg-primary text-secondary ring-primary shadow-xs'

const typeCommon: Record<BadgeType, string> = {
  'pill-color': 'size-max inline-flex items-center font-body whitespace-nowrap ring-1 ring-inset',
  color: 'size-max inline-flex items-center font-body whitespace-nowrap ring-1 ring-inset',
  modern: cx(
    'size-max inline-flex items-center font-body whitespace-nowrap ring-1 ring-inset',
    modernRoot
  )
}

function badgeRadius(type: BadgeType, size: BadgeSize): string {
  if (type === 'pill-color') return 'rounded-full'
  return size === 'lg' ? 'rounded-[8px]' : 'rounded-[6px]'
}

function resolveColorClasses(type: BadgeType, color: BadgeColor): { root: string; addon: string } {
  if (type === 'modern') {
    return { root: '', addon: filledBadgeColors[color].addon }
  }
  return { root: filledBadgeColors[color].root, addon: filledBadgeColors[color].addon }
}

export interface BadgeProps {
  type?: BadgeType
  size?: BadgeSize
  color?: BadgeColor
  children: ReactNode
  className?: string
}

const badgePlainSizes: Record<BadgeType, Record<BadgeSize, string>> = {
  'pill-color': {
    sm: 'py-0.5 px-2 text-xs font-medium',
    md: 'py-0.5 px-2.5 text-sm font-medium',
    lg: 'py-1 px-3 text-sm font-medium'
  },
  color: {
    sm: 'py-0.5 px-1.5 text-xs font-medium',
    md: 'py-0.5 px-2 text-sm font-medium',
    lg: 'py-1 px-2.5 text-sm font-medium'
  },
  modern: {
    sm: 'py-0.5 px-1.5 text-xs font-medium',
    md: 'py-0.5 px-2 text-sm font-medium',
    lg: 'py-1 px-2.5 text-sm font-medium'
  }
}

export function Badge({
  type = 'pill-color',
  size = 'md',
  color = 'gray',
  children,
  className
}: BadgeProps): ReactElement {
  const resolved = resolveColorClasses(type, color)
  return (
    <span
      className={cx(
        typeCommon[type],
        badgeRadius(type, size),
        badgePlainSizes[type][size],
        resolved.root,
        className
      )}
    >
      {children}
    </span>
  )
}

export interface BadgeWithDotProps {
  type?: BadgeType
  size?: BadgeSize
  color?: BadgeColor
  children: ReactNode
  className?: string
}

const badgeDotSizes: Record<BadgeType, Record<BadgeSize, string>> = {
  'pill-color': {
    sm: 'gap-1 py-0.5 pl-1.5 pr-2 text-xs font-medium',
    md: 'gap-1.5 py-0.5 pl-2 pr-2.5 text-sm font-medium',
    lg: 'gap-1.5 py-1 pl-2.5 pr-3 text-sm font-medium'
  },
  color: {
    sm: 'gap-1 py-0.5 px-1.5 text-xs font-medium',
    md: 'gap-1.5 py-0.5 px-2 text-sm font-medium',
    lg: 'gap-1.5 py-1 px-2.5 text-sm font-medium'
  },
  modern: {
    sm: 'gap-1 py-0.5 px-1.5 text-xs font-medium',
    md: 'gap-1.5 py-0.5 px-2 text-sm font-medium',
    lg: 'gap-1.5 py-1 px-2.5 text-sm font-medium'
  }
}

export function BadgeWithDot({
  type = 'pill-color',
  size = 'md',
  color = 'gray',
  children,
  className
}: BadgeWithDotProps): ReactElement {
  const resolved = resolveColorClasses(type, color)
  return (
    <span
      className={cx(
        typeCommon[type],
        badgeRadius(type, size),
        badgeDotSizes[type][size],
        resolved.root,
        className
      )}
    >
      <Circle weight="fill" size={6} className={cx('shrink-0', resolved.addon)} aria-hidden />
      {children}
    </span>
  )
}

export interface BadgeWithIconProps {
  type?: BadgeType
  size?: BadgeSize
  color?: BadgeColor
  iconLeading?: BadgeIconComponent
  iconTrailing?: BadgeIconComponent
  /** Phosphor icon weight override (e.g. `fill` for status badges per DESIGN.md). */
  iconWeight?: IconProps['weight']
  /** Optional class name applied to the leading/trailing icon (e.g. `animate-spin`). */
  iconClassName?: string
  children: ReactNode
  className?: string
}

const badgeIconSizes: Record<
  BadgeType,
  Record<BadgeSize, { leading: string; trailing: string }>
> = {
  'pill-color': {
    sm: {
      leading: 'gap-0.5 py-0.5 pr-2 pl-1.5 text-xs font-medium',
      trailing: 'gap-0.5 py-0.5 pl-2 pr-1.5 text-xs font-medium'
    },
    md: {
      leading: 'gap-1 py-0.5 pr-2.5 pl-2 text-sm font-medium',
      trailing: 'gap-1 py-0.5 pl-2.5 pr-2 text-sm font-medium'
    },
    lg: {
      leading: 'gap-1 py-1 pr-3 pl-2.5 text-sm font-medium',
      trailing: 'gap-1 py-1 pl-3 pr-2.5 text-sm font-medium'
    }
  },
  color: {
    sm: {
      leading: 'gap-0.5 py-0.5 pr-2 pl-1.5 text-xs font-medium',
      trailing: 'gap-0.5 py-0.5 pl-2 pr-1.5 text-xs font-medium'
    },
    md: {
      leading: 'gap-1 py-0.5 pr-2 pl-1.5 text-sm font-medium',
      trailing: 'gap-1 py-0.5 pl-2 pr-1.5 text-sm font-medium'
    },
    lg: {
      leading: 'gap-1 py-1 pr-2.5 pl-2 text-sm font-medium',
      trailing: 'gap-1 py-1 pl-2.5 pr-2 text-sm font-medium'
    }
  },
  modern: {
    sm: {
      leading: 'gap-0.5 py-0.5 pr-2 pl-1.5 text-xs font-medium',
      trailing: 'gap-0.5 py-0.5 pl-2 pr-1.5 text-xs font-medium'
    },
    md: {
      leading: 'gap-1 py-0.5 pr-2 pl-1.5 text-sm font-medium',
      trailing: 'gap-1 py-0.5 pl-2 pr-1.5 text-sm font-medium'
    },
    lg: {
      leading: 'gap-1 py-1 pr-2.5 pl-2 text-sm font-medium',
      trailing: 'gap-1 py-1 pl-2.5 pr-2 text-sm font-medium'
    }
  }
}

// DESIGN.md: Phosphor 12 px in sm badges, 14 px in md (and lg) badges.
const BADGE_ICON_PX: Record<BadgeSize, number> = {
  sm: ICON_SIZE.badge,
  md: ICON_SIZE.badgeMd,
  lg: ICON_SIZE.badgeMd
}

export function BadgeWithIcon({
  type = 'pill-color',
  size = 'md',
  color = 'gray',
  iconLeading: IconLeading,
  iconTrailing: IconTrailing,
  iconWeight,
  iconClassName,
  children,
  className
}: BadgeWithIconProps): ReactElement {
  const resolved = resolveColorClasses(type, color)
  const side = IconLeading ? 'leading' : 'trailing'
  const iconPx = BADGE_ICON_PX[size]

  return (
    <span
      className={cx(
        typeCommon[type],
        badgeRadius(type, size),
        badgeIconSizes[type][size][side],
        resolved.root,
        className
      )}
    >
      {IconLeading && (
        <IconLeading
          size={iconPx}
          weight={iconWeight}
          className={cx('shrink-0', resolved.addon, iconClassName)}
          aria-hidden
        />
      )}
      {children}
      {IconTrailing && (
        <IconTrailing
          size={iconPx}
          weight={iconWeight}
          className={cx('shrink-0', resolved.addon, iconClassName)}
          aria-hidden
        />
      )}
    </span>
  )
}

export interface BadgeWithButtonProps {
  type?: BadgeType
  size?: BadgeSize
  color?: BadgeColor
  icon?: BadgeIconComponent
  buttonLabel?: string
  onButtonClick?: MouseEventHandler<HTMLButtonElement>
  children: ReactNode
  className?: string
}

const badgeButtonSizes: Record<BadgeType, Record<BadgeSize, string>> = {
  'pill-color': {
    sm: 'gap-0.5 py-0.5 pl-2 pr-0.75 text-xs font-medium',
    md: 'gap-0.5 py-0.5 pl-2.5 pr-1 text-sm font-medium',
    lg: 'gap-0.5 py-1 pl-3 pr-1.5 text-sm font-medium'
  },
  color: {
    sm: 'gap-0.5 py-0.5 pl-1.5 pr-0.75 text-xs font-medium',
    md: 'gap-0.5 py-0.5 pl-2 pr-1 text-sm font-medium',
    lg: 'gap-0.5 py-1 pl-2.5 pr-1.5 text-sm font-medium'
  },
  modern: {
    sm: 'gap-0.5 py-0.5 pl-1.5 pr-0.75 text-xs font-medium',
    md: 'gap-0.5 py-0.5 pl-2 pr-1 text-sm font-medium',
    lg: 'gap-0.5 py-1 pl-2.5 pr-1.5 text-sm font-medium'
  }
}

export function BadgeWithButton({
  type = 'pill-color',
  size = 'md',
  color = 'gray',
  icon: Icon = X,
  buttonLabel,
  onButtonClick,
  children,
  className
}: BadgeWithButtonProps): ReactElement {
  const resolved = resolveColorClasses(type, color)
  return (
    <span
      className={cx(
        typeCommon[type],
        badgeRadius(type, size),
        badgeButtonSizes[type][size],
        resolved.root,
        className
      )}
    >
      {children}
      <button
        type="button"
        aria-label={buttonLabel}
        onClick={onButtonClick}
        className={cx(
          'flex cursor-pointer items-center justify-center border-0 bg-transparent p-0.5 outline-focus-ring transition duration-100 ease-linear focus-visible:outline-2',
          filledBadgeColors[color].addonButton,
          type === 'pill-color' ? 'rounded-full' : 'rounded-[3px]'
        )}
      >
        <Icon size={ICON_SIZE.badge} className="transition-inherit-all" aria-hidden />
      </button>
    </span>
  )
}

export interface BadgeIconProps {
  type?: BadgeType
  size?: BadgeSize
  color?: BadgeColor
  icon: BadgeIconComponent
  className?: string
}

const badgeIconOnlySizes: Record<BadgeType, Record<BadgeSize, string>> = {
  'pill-color': { sm: 'p-1.25', md: 'p-1.5', lg: 'p-2' },
  color: { sm: 'p-1.25', md: 'p-1.5', lg: 'p-2' },
  modern: { sm: 'p-1.25', md: 'p-1.5', lg: 'p-2' }
}

export function BadgeIcon({
  type = 'pill-color',
  size = 'md',
  color = 'gray',
  icon: Icon,
  className
}: BadgeIconProps): ReactElement {
  const resolved = resolveColorClasses(type, color)
  return (
    <span
      className={cx(
        typeCommon[type],
        badgeRadius(type, size),
        badgeIconOnlySizes[type][size],
        resolved.root,
        className
      )}
    >
      <Icon size={ICON_SIZE.badge} className={resolved.addon} aria-hidden />
    </span>
  )
}

const STATUS_ICONS: Record<StatusBadgeIconKey, BadgeIconComponent> = {
  broadcast: Broadcast,
  'arrow-right': ArrowRight,
  eye: Eye,
  snowflake: Snowflake,
  'eye-slash': EyeSlash,
  image: Image,
  check: Check,
  'circle-notch': CircleNotch,
  warning: Warning
}

export interface StatusBadgeProps {
  status: StatusBadgeKind
  size?: 'sm' | 'md'
  /** Optional text override; defaults to the canonical DESIGN.md label for `status`. */
  label?: string
  className?: string
}

/**
 * Canonical Bridgecast status badge (DESIGN.md, "Status badges").
 * Screens pass `status` rather than choosing colours or icons directly.
 */
export function StatusBadge({
  status,
  size = 'sm',
  label,
  className
}: StatusBadgeProps): ReactElement {
  const spec = STATUS_BADGE_MAP[status]
  const text = label ?? spec.label
  if (!spec.icon) {
    return (
      <Badge type="pill-color" size={size} color={spec.color} className={className}>
        {text}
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
      iconWeight={ICON_WEIGHT_ACTIVE}
      iconClassName={spec.spin ? 'animate-spin' : undefined}
      className={className}
    >
      {text}
    </BadgeWithIcon>
  )
}
