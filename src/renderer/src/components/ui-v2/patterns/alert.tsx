import type { ComponentProps, ReactElement, ReactNode } from 'react'
import { XClose, type IconComponent } from '../../icons'
import { Button } from '../base/buttons/button'
import { cx } from '../cx'
import { FeaturedIcon } from '../foundations/featured-icon/featured-icon'

export type AlertProps = Omit<ComponentProps<'div'>, 'title'> & {
  /** `warning` for a degraded picture (HOLD, still shown). Never red: red is for on-air. */
  tone?: 'gray' | 'warning'
  icon: IconComponent
  /** One string per line; a banner may carry several. */
  title: ReactNode
  description?: ReactNode
  /** Controls on the right (Untitled alert actions). */
  actions?: ReactNode
  /** Extra controls under the text. */
  children?: ReactNode
  onDismiss?: () => void
  dismissLabel?: string
}

/**
 * Untitled UI's Alert is PRO-only: this is its look composed from the free FeaturedIcon and
 * Button with Bridgecast tokens. `role` defaults to `alert`.
 */
export function Alert({
  tone = 'gray',
  icon,
  title,
  description,
  actions,
  children,
  onDismiss,
  dismissLabel = 'Dismiss',
  className,
  role = 'alert',
  ...props
}: AlertProps): ReactElement {
  return (
    <div
      role={role}
      className={cx(
        'flex flex-none items-start gap-3 rounded-xl bg-primary_alt p-3 text-left shadow-xs ring-1 ring-secondary ring-inset',
        tone === 'warning' && 'ring-2 ring-utility-yellow-500',
        className
      )}
      {...props}
    >
      <FeaturedIcon theme="light" color={tone} size="sm" icon={icon} />
      <div className="flex min-h-8 min-w-0 flex-1 flex-col justify-center gap-0.5">
        <div className="text-sm font-semibold text-pretty text-primary">{title}</div>
        {description && <div className="text-sm text-pretty text-tertiary">{description}</div>}
        {children && <div className="mt-2 flex flex-wrap items-center gap-2">{children}</div>}
      </div>
      {actions && <div className="flex flex-none items-center gap-2 self-center">{actions}</div>}
      {onDismiss && (
        <Button
          size="xs"
          color="tertiary"
          iconLeading={XClose}
          aria-label={dismissLabel}
          onPress={onDismiss}
          className="shrink-0"
        />
      )}
    </div>
  )
}

/** Where a banner sits under the header (App's column). */
export const BANNER_PLACE = 'mx-4 mt-2'
