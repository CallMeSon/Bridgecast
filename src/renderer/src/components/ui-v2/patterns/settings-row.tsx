import type { ReactElement, ReactNode } from 'react'
import { cx } from '../cx'

export interface SettingsRowProps {
  /** Row label (text sm 500, secondary). */
  label: ReactNode
  /** Optional supporting line under the label (text sm, tertiary). */
  description?: ReactNode
  /** The control on the right (inline) or below (stacked). */
  children: ReactNode
  /** `inline` puts the control on the right; `stacked` puts it below for narrow widths. */
  layout?: 'inline' | 'stacked'
  /** Dims the row and blocks pointer input on the control; disable the control itself too. */
  isDisabled?: boolean
  /** Additional classes on the row. */
  className?: string
  /** Additional classes on the control wrapper. */
  controlClassName?: string
}

/**
 * Settings row matching the Settings board: label plus optional description on
 * the left, control on the right. Rows without a description centre the control
 * on one line, rows with one align it to the first line. The stacked layout is
 * for narrow widths.
 */
export function SettingsRow({
  label,
  description,
  children,
  layout = 'inline',
  isDisabled = false,
  className,
  controlClassName
}: SettingsRowProps): ReactElement {
  const stacked = layout === 'stacked'

  return (
    <div
      data-disabled={isDisabled || undefined}
      aria-disabled={isDisabled || undefined}
      className={cx(
        'flex gap-4',
        stacked ? 'flex-col items-stretch' : description ? 'items-start' : 'items-center',
        !stacked && 'justify-between',
        isDisabled && 'opacity-50',
        className
      )}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium text-secondary">{label}</span>
        {description && <span className="text-sm text-tertiary">{description}</span>}
      </div>
      <div
        className={cx(
          'flex items-center gap-2',
          stacked ? 'w-full' : 'flex-none',
          isDisabled && 'pointer-events-none',
          controlClassName
        )}
      >
        {children}
      </div>
    </div>
  )
}
