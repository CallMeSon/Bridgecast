import type { ReactElement, ReactNode } from 'react'
import {
  Label as AriaLabel,
  ProgressBar as AriaProgressBar,
  type ProgressBarProps as AriaProgressBarProps
} from 'react-aria-components'
import { cx } from './cx'
import { clampProgressPercent, formatProgressPercent } from './progress-math'

export type ProgressBarLabelPosition = 'top' | 'right' | 'bottom' | 'none'

export interface ProgressBarProps extends Omit<AriaProgressBarProps, 'children' | 'className'> {
  /** Current value within `[minValue, maxValue]`. */
  value: number
  /** Optional descriptive label (shown above-left when `labelPosition="top"`). */
  label?: ReactNode
  /** Placement of the formatted percentage text. Defaults to `'top'` when `label` is set, else `'right'`. */
  labelPosition?: ProgressBarLabelPosition
  /** Optional custom formatter for the displayed percentage/value text. */
  valueFormatter?: (value: number, percentage: number) => string
  /** Optional class name on the outer wrapper. */
  className?: string
  /** Optional class name on the progress track. */
  trackClassName?: string
  /** Optional class name on the progress fill bar. */
  fillClassName?: string
}

export function ProgressBar({
  value,
  minValue = 0,
  maxValue = 100,
  label,
  labelPosition,
  valueFormatter,
  className,
  trackClassName,
  fillClassName,
  'aria-label': ariaLabel,
  ...rest
}: ProgressBarProps): ReactElement {
  const resolvedPosition: ProgressBarLabelPosition = labelPosition ?? (label ? 'top' : 'right')
  const pct = clampProgressPercent(value, minValue, maxValue)
  const formatted = valueFormatter
    ? valueFormatter(value, pct)
    : formatProgressPercent(value, minValue, maxValue)

  const renderTrack = (ariaPct: number): ReactElement => (
    <div className={cx('h-2 w-full overflow-hidden rounded-[6px] bg-quaternary', trackClassName)}>
      <div
        style={{ width: `${ariaPct}%` }}
        className={cx(
          'h-full rounded-[6px] bg-fg-brand-primary transition-[width] duration-150 ease-linear',
          fillClassName
        )}
      />
    </div>
  )

  return (
    <AriaProgressBar
      {...rest}
      value={value}
      minValue={minValue}
      maxValue={maxValue}
      valueLabel={formatted}
      aria-label={!label ? (ariaLabel ?? 'Progress') : ariaLabel}
      className={cx('flex w-full flex-col gap-1.5 font-body', className)}
    >
      {({ percentage }) => {
        const displayPct = percentage ?? pct

        if (resolvedPosition === 'top') {
          return (
            <>
              <div className="flex items-center justify-between gap-2 text-sm font-medium text-secondary">
                {label ? <AriaLabel className="truncate">{label}</AriaLabel> : <span />}
                <span className="shrink-0 tabular-nums">{formatted}</span>
              </div>
              {renderTrack(displayPct)}
            </>
          )
        }

        if (resolvedPosition === 'right') {
          return (
            <>
              {label && (
                <AriaLabel className="text-sm font-medium text-secondary">{label}</AriaLabel>
              )}
              <div className="flex items-center gap-3">
                {renderTrack(displayPct)}
                <span className="shrink-0 text-sm font-medium text-secondary tabular-nums">
                  {formatted}
                </span>
              </div>
            </>
          )
        }

        if (resolvedPosition === 'bottom') {
          return (
            <>
              {label && (
                <AriaLabel className="text-sm font-medium text-secondary">{label}</AriaLabel>
              )}
              <div className="flex flex-col items-end gap-2">
                {renderTrack(displayPct)}
                <span className="text-sm font-medium text-secondary tabular-nums">{formatted}</span>
              </div>
            </>
          )
        }

        return (
          <>
            {label && <AriaLabel className="sr-only">{label}</AriaLabel>}
            {renderTrack(displayPct)}
          </>
        )
      }}
    </AriaProgressBar>
  )
}
