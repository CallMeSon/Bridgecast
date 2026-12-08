import type { ReactElement, ReactNode } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle,
  InfoCircle,
  Signal02,
  XClose,
  type IconComponent
} from '../icons'
import { Button } from './base/buttons/button'
import { cx } from './cx'
import { FeaturedIcon } from './foundations/featured-icon/featured-icon'

export type NotificationTone = 'gray' | 'brand' | 'success' | 'warning' | 'error'

const DEFAULT_TONE_ICON: Record<NotificationTone, IconComponent> = {
  gray: InfoCircle,
  brand: Signal02,
  success: CheckCircle,
  warning: AlertTriangle,
  error: AlertCircle
}

export interface NotificationProps {
  /** Semantic tone driving the FeaturedIcon colour and default icon. */
  tone?: NotificationTone
  /** Short notification headline. */
  title: ReactNode
  /** Optional supporting line. */
  description?: ReactNode
  /** Optional override icon component (from `components/icons`). */
  icon?: IconComponent
  /** Optional action buttons (e.g. Undo, Try again). */
  actions?: ReactNode
  /** Dismiss handler; when provided renders a tertiary close button. */
  onDismiss?: () => void
  /** Accessible label for the dismiss button. */
  dismissLabel?: string
  /** Additional classes on the outer card. */
  className?: string
}

/**
 * Minimal toast/notification card composed from free Untitled UI parts
 * (`FeaturedIcon`, `Button`, `@untitledui/icons`) and Bridgecast theme tokens.
 * Untitled UI's Notification/Toast is PRO-only and is not copied.
 */
export function Notification({
  tone = 'gray',
  title,
  description,
  icon,
  actions,
  onDismiss,
  dismissLabel = 'Dismiss notification',
  className
}: NotificationProps): ReactElement {
  const Icon = icon ?? DEFAULT_TONE_ICON[tone]

  return (
    <div
      role={tone === 'error' || tone === 'warning' ? 'alert' : 'status'}
      className={cx(
        'flex w-full max-w-sm items-start gap-3 rounded-xl bg-primary_alt p-4 shadow-lg ring-1 ring-secondary_alt ring-inset',
        className
      )}
    >
      <FeaturedIcon theme="light" color={tone} size="md" icon={Icon} />

      <div className="flex min-w-0 flex-1 flex-col gap-1 pt-0.5">
        <div className="text-sm font-semibold text-primary">{title}</div>
        {description && <div className="text-sm text-tertiary">{description}</div>}
        {actions && <div className="mt-2 flex flex-wrap items-center gap-3">{actions}</div>}
      </div>

      {onDismiss && (
        <Button
          size="xs"
          color="tertiary"
          iconLeading={XClose}
          aria-label={dismissLabel}
          onPress={onDismiss}
          className="-mt-1 -mr-1 shrink-0"
        />
      )}
    </div>
  )
}
