import type { ReactElement } from 'react'
import {
  Label as AriaLabel,
  Slider as AriaSlider,
  SliderOutput as AriaSliderOutput,
  SliderThumb as AriaSliderThumb,
  SliderTrack as AriaSliderTrack,
  type SliderProps as AriaSliderProps
} from 'react-aria-components'
import { cx } from './cx'

export interface FaderProps extends Omit<AriaSliderProps, 'orientation' | 'className'> {
  /** Channel name displayed under the fader. */
  label?: string
  /** Formats the numeric value readout. Defaults to a percentage. */
  valueFormatter?: (value: number) => string
  /** Track height token class. Defaults to 160 px (`h-40`). */
  trackHeightClassName?: string
  /** Additional classes on the fader column. */
  className?: string
}

/**
 * Vertical audio-mixer fader composed from React Aria's `Slider` with
 * `orientation="vertical"`. The free Untitled slider has no vertical look, so the
 * track, fill and thumb are drawn here with the same theme tokens as
 * `components/ui-v2/base/slider/slider.tsx` (track height/width swapped).
 * The value readout uses tabular numbers and the channel label sits under the fader.
 */
export function Fader({
  label,
  valueFormatter,
  trackHeightClassName = 'h-40',
  className,
  minValue = 0,
  maxValue = 100,
  ...props
}: FaderProps): ReactElement {
  return (
    <AriaSlider
      {...props}
      orientation="vertical"
      minValue={minValue}
      maxValue={maxValue}
      aria-label={props['aria-label'] ?? label ?? 'Fader'}
      className={(state) =>
        cx(
          'inline-flex flex-col items-center gap-2 tabular-nums',
          state.isDisabled && 'opacity-50',
          className
        )
      }
    >
      <AriaSliderOutput className="min-w-10 text-center text-xs font-semibold text-secondary tabular-nums">
        {({ state }) => {
          const value = state.getThumbValue(0)
          return valueFormatter ? valueFormatter(value) : `${Math.round(value)}%`
        }}
      </AriaSliderOutput>

      <AriaSliderTrack
        className={cx(
          'relative w-6 cursor-pointer data-disabled:cursor-not-allowed',
          trackHeightClassName
        )}
      >
        {({ state: { getThumbPercent } }) => {
          const percent = getThumbPercent(0)

          return (
            <>
              <span className="absolute top-0 left-1/2 h-full w-2 -translate-x-1/2 rounded-full bg-quaternary" />
              <span
                className="absolute bottom-0 left-1/2 w-2 -translate-x-1/2 rounded-full bg-brand-solid"
                style={{ height: `${percent * 100}%` }}
              />
              <AriaSliderThumb
                index={0}
                className={({ isFocusVisible, isDragging, isDisabled }) =>
                  cx(
                    'left-1/2 box-border size-6 rounded-full bg-slider-handle-bg shadow-md ring-2 ring-slider-handle-border ring-inset',
                    isFocusVisible && !isDisabled
                      ? 'outline-2 outline-offset-2 outline-focus-ring'
                      : 'outline-hidden',
                    isDisabled ? 'cursor-not-allowed' : isDragging ? 'cursor-grabbing' : 'cursor-grab'
                  )
                }
              />
            </>
          )
        }}
      </AriaSliderTrack>

      {label && (
        <AriaLabel className="max-w-16 truncate text-xs font-medium text-tertiary">
          {label}
        </AriaLabel>
      )}
    </AriaSlider>
  )
}

Fader.displayName = 'Fader'
