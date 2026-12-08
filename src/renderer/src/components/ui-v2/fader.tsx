import type { ReactElement } from 'react'
import type { SliderProps as AriaSliderProps } from 'react-aria-components'
import { Slider } from './base/slider/slider'
import { cx } from './cx'

export interface FaderProps extends Omit<AriaSliderProps, 'orientation' | 'className'> {
  /** Channel name displayed below the fader. */
  label?: string
  /** Formats the numeric value readout. Defaults to a percentage. */
  valueFormatter?: (value: number) => string
  /** Additional classes on the fader column. */
  className?: string
}

/**
 * Vertical audio-mixer fader: the Untitled `Slider` with `orientation="vertical"`.
 * The orientation is a prop on the Untitled slider; this wrapper only lays out the
 * channel label and keeps the value readout in tabular numbers.
 */
export function Fader({ label, valueFormatter, className, ...props }: FaderProps): ReactElement {
  return (
    <div className={cx('inline-flex flex-col items-center gap-2 tabular-nums', className)}>
      <Slider
        {...props}
        orientation="vertical"
        aria-label={props['aria-label'] ?? label ?? 'Fader'}
        labelFormatter={valueFormatter}
        className="h-36 w-6 items-center"
      />
      {label && (
        <span className="max-w-16 truncate text-xs font-medium text-tertiary">{label}</span>
      )}
    </div>
  )
}

Fader.displayName = 'Fader'
