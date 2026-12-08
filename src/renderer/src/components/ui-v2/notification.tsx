import {
  Broadcast,
  CheckCircle,
  Square,
  Warning,
  WarningCircle,
  X,
  type IconProps
} from '@phosphor-icons/react'
import type { ComponentPropsWithoutRef, FC, ReactElement, ReactNode } from 'react'
import { Button } from './button'
import { cx } from './cx'
import { FeaturedIcon, type FeaturedIconColor, type FeaturedIconGlyph } from './featured-icon'

export type NotificationTone = FeaturedIconColor

const DEFAULT_ICONS: Record<NotificationTone, FC<IconProps>> = {
  brand: Broadcast,
  success: CheckCircle,
  warning: Warning,
  error: WarningCircle,
  gray: Square
}

export interface NotificationProps extends Omit<ComponentPropsWithoutRef<'div'>, 'title'> {
  /** Semantic tone controlling the featured icon color and default glyph. */
  tone?: NotificationTone
  /** Optional custom Phosphor icon component or element overriding the tone default. */
  icon?: FeaturedIconGlyph
  /** Short notification title. */
  title: ReactNode
  /** Optional supporting body text. */
  description?: ReactNode
  /** Optional action controls (e.g. link buttons) rendered below the description. */
  actions?: ReactNode
  /** Optional keyboard shortcut chip rendered beside actions. */
  keyHint?: string
  /** When provided, renders a dismiss (X) button. */
  onDismiss?: () => void
  /** Accessible label for the dismiss button. */
  dismissLabel?: string
}

export function Notification({
  tone = 'gray',
  icon,
  title,
  description,
  actions,
  keyHint,
  onDismiss,
  dismissLabel = 'Dismiss',
  className,
  role,
  ...rest
}: NotificationProps): ReactElement {
  const glyph = icon ?? DEFAULT_ICONS[tone]
  const resolvedRole = role ?? (tone === 'error' ? 'alert' : 'status')

  return (
    <div
      {...rest}
      role={resolvedRole}
      className={cx(
        'flex w-[400px] max-w-full items-start gap-3 rounded-[12px] bg-primary_alt p-4 font-body shadow-lg ring-1 ring-secondary_alt ring-inset',
        className
      )}
    >
      <FeaturedIcon theme="light" size="md" color={tone} icon={glyph} />

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm font-semibold text-primary">{title}</span>
        {description && <span className="text-sm text-tertiary">{description}</span>}

        {(actions || keyHint) && (
          <div className="mt-2 flex flex-wrap items-center gap-3">
            {actions}
            {keyHint && (
              <span className="inline-flex items-center rounded-[4px] px-1.5 text-xs font-medium text-quaternary ring-1 ring-secondary ring-inset select-none">
                {keyHint}
              </span>
            )}
          </div>
        )}
      </div>

      {onDismiss && (
        <Button
          size="xs"
          color="tertiary"
          iconLeading={X}
          aria-label={dismissLabel}
          onPress={onDismiss}
          className="-mt-1 -mr-1 shrink-0"
        />
      )}
    </div>
  )
}
