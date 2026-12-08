import type { ReactElement } from 'react'
import {
  Label as AriaLabel,
  Slider as AriaSlider,
  SliderOutput as AriaSliderOutput,
  SliderThumb as AriaSliderThumb,
  SliderTrack as AriaSliderTrack,
  type SliderProps as AriaSliderProps
} from 'react-aria-components'
import { cx, sortCx } from './cx'

const outputStyles = sortCx({
  default: 'hidden',
  bottom:
    'absolute top-2 left-1/2 -translate-x-1/2 translate-y-full text-sm font-medium text-primary tabular-nums',
  'top-floating':
    'absolute -top-2 left-1/2 -translate-x-1/2 -translate-y-full rounded-[8px] bg-bg-primary px-2 py-1.5 text-xs font-semibold text-secondary shadow-lg ring-1 ring-secondary_alt tabular-nums'
})

export type SliderLabelPosition = keyof typeof outputStyles

export interface SliderProps extends AriaSliderProps {
  /** Optional accessible label rendered above the track when `showLabel` is true, or used as aria-label. */
  label?: string
  /** Where the thumb value label sits (`default` hidden, `bottom`, or `top-floating` tooltip). */
  labelPosition?: SliderLabelPosition
  /** Formats the numeric thumb value for display. Defaults to `${Math.round(v)}%`. */
  labelFormatter?: (value: number) => string
  /** Forced gallery focus state (not overwritten by RAC). */
  'data-force-focus'?: boolean | ''
}

export function Slider({
  label,
  labelPosition = 'default',
  minValue = 0,
  maxValue = 100,
  labelFormatter,
  className,
  'data-force-focus': forceFocus,
  ...rest
}: SliderProps): ReactElement {
  const forcedFocus = forceFocus !== undefined && forceFocus !== false

  return (
    <AriaSlider
      aria-label={rest['aria-label'] ?? label ?? 'Slider'}
      {...rest}
      minValue={minValue}
      maxValue={maxValue}
      className={(state) =>
        cx(
          'flex w-full flex-col gap-1.5',
          state.isDisabled && 'opacity-50',
          typeof className === 'function' ? className(state) : className
        )
      }
    >
      {label && <AriaLabel className="text-sm font-medium text-secondary">{label}</AriaLabel>}

      <AriaSliderTrack className="relative h-6 w-full cursor-pointer data-disabled:cursor-not-allowed">
        {({ state: { values, getThumbValue, getThumbPercent } }) => {
          const left = values.length === 1 ? 0 : getThumbPercent(0)
          const width = values.length === 1 ? getThumbPercent(0) : getThumbPercent(1) - left

          return (
            <>
              <span className="absolute top-1/2 left-0 h-2 w-full -translate-y-1/2 rounded-full bg-quaternary" />
              <span
                className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full bg-brand-solid"
                style={{
                  left: `${left * 100}%`,
                  width: `${width * 100}%`
                }}
              />
              {values.map((_, index) => {
                const val = getThumbValue(index)
                const formatted = labelFormatter ? labelFormatter(val) : `${Math.round(val)}%`
                return (
                  <AriaSliderThumb
                    key={index}
                    index={index}
                    className={({ isFocusVisible, isDragging, isDisabled }) =>
                      cx(
                        'top-1/2 box-border size-6 rounded-full bg-slider-handle-bg shadow-md ring-2 ring-slider-handle-border ring-inset',
                        (isFocusVisible || forcedFocus) && !isDisabled
                          ? 'outline-2 outline-offset-2 outline-focus-ring'
                          : 'outline-hidden',
                        isDisabled
                          ? 'cursor-not-allowed'
                          : isDragging
                            ? 'cursor-grabbing'
                            : 'cursor-grab'
                      )
                    }
                  >
                    <AriaSliderOutput
                      className={cx('whitespace-nowrap', outputStyles[labelPosition])}
                    >
                      {formatted}
                    </AriaSliderOutput>
                  </AriaSliderThumb>
                )
              })}
            </>
          )
        }}
      </AriaSliderTrack>
    </AriaSlider>
  )
}

Slider.displayName = 'Slider'

export interface FaderProps extends Omit<AriaSliderProps<number>, 'orientation'> {
  /** Channel name displayed below the fader. */
  label?: string
  /** Track height class (e.g. `h-36`, `h-40`). Default: `h-36`. */
  trackHeightClassName?: string
  /** Formats the numeric value readout. Defaults to `${Math.round(v)}%`. */
  valueFormatter?: (value: number) => string
  /** Forced gallery focus state (not overwritten by RAC). */
  'data-force-focus'?: boolean | ''
}

/**
 * Vertical audio mixer fader built on react-aria-components `Slider` with `orientation="vertical"`
 * and `tabular-nums` value readout.
 */
export function Fader({
  label,
  minValue = 0,
  maxValue = 100,
  trackHeightClassName = 'h-36',
  valueFormatter,
  className,
  'data-force-focus': forceFocus,
  ...rest
}: FaderProps): ReactElement {
  const forcedFocus = forceFocus !== undefined && forceFocus !== false

  return (
    <AriaSlider
      aria-label={rest['aria-label'] ?? label ?? 'Fader'}
      {...rest}
      orientation="vertical"
      minValue={minValue}
      maxValue={maxValue}
      className={(state) =>
        cx(
          'inline-flex flex-col items-center gap-2',
          state.isDisabled && 'opacity-50',
          typeof className === 'function' ? className(state) : className
        )
      }
    >
      {({ state }) => {
        const val = state.getThumbValue(0)
        const percent = state.getThumbPercent(0)
        const formatted = valueFormatter ? valueFormatter(val) : `${Math.round(val)}%`

        return (
          <>
            <AriaSliderOutput className="min-w-10 text-center text-xs font-semibold text-secondary tabular-nums">
              {formatted}
            </AriaSliderOutput>

            <AriaSliderTrack
              className={cx(
                'relative my-3 w-6 cursor-pointer data-disabled:cursor-not-allowed',
                trackHeightClassName
              )}
            >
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
                    (isFocusVisible || forcedFocus) && !isDisabled
                      ? 'outline-2 outline-offset-2 outline-focus-ring'
                      : 'outline-hidden',
                    isDisabled
                      ? 'cursor-not-allowed'
                      : isDragging
                        ? 'cursor-grabbing'
                        : 'cursor-grab'
                  )
                }
              />
            </AriaSliderTrack>

            {label && (
              <AriaLabel className="max-w-16 truncate text-xs font-medium text-tertiary">
                {label}
              </AriaLabel>
            )}
          </>
        )
      }}
    </AriaSlider>
  )
}

Fader.displayName = 'Fader'
