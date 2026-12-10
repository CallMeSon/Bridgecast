import { useContext, useEffect, useRef, type HTMLAttributes, type ReactElement, type ReactNode } from 'react'
import {
  Label as AriaLabel,
  Slider as AriaSlider,
  SliderStateContext,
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
  /** Hides the built-in value readout (the caller shows its own). */
  hideOutput?: boolean
  /** Track height token class. Defaults to 160 px (`h-40`). */
  trackHeightClassName?: string
  /** Additional classes on the fader column. */
  className?: string
  /** Value that gets a short mark across the rail (100 on a deck fader). */
  detent?: number
  /** Rail fill colour class (a muted tone for a strip without sound). Defaults to brand. */
  fillClassName?: string
  /** `data-testid` of the focusable range input inside the thumb. */
  inputTestId?: string
  /** Extra attributes on the track (the pointer area), e.g. a double-click reset. */
  trackProps?: HTMLAttributes<HTMLDivElement> & { 'data-slot'?: string }
  /** Attributes set on the range input (an `aria-valuetext` such as "100%, 0.0 dB"). */
  inputAttrs?: Record<string, string>
  /** Content drawn beside the rail, in the same row (a level meter). */
  beside?: ReactNode
}

/**
 * React Aria (3.54) compares a new level with the last one set through the slider itself, so after
 * an outside change (wheel, typed level, reset) that older level was ignored. Starting a drag is
 * the one public call that makes it read the current value again.
 */
function SyncValue({ value }: { value: number | number[] | undefined }): null {
  const state = useContext(SliderStateContext)
  const latest = useRef(state)
  useEffect(() => {
    latest.current = state
  })
  useEffect(() => {
    const s = latest.current
    if (!s || s.isThumbDragging(0)) return
    s.setThumbDragging(0, true)
    s.setThumbDragging(0, false)
  }, [value])
  return null
}

/**
 * Vertical audio-mixer fader composed from React Aria's `Slider` with
 * `orientation="vertical"`. The free Untitled slider has no vertical look, so the
 * track, fill and thumb are drawn here with the same theme tokens as
 * `components/ui-v2/base/slider/slider.tsx` (track height/width swapped): a 4 px rail
 * and a 16 px handle, as on the Console boards. The value readout uses tabular
 * numbers and the channel label sits under the fader.
 */
export function Fader({
  label,
  valueFormatter,
  hideOutput = false,
  trackHeightClassName = 'h-40',
  className,
  detent,
  fillClassName = 'bg-brand-solid',
  inputTestId,
  trackProps,
  inputAttrs,
  beside,
  minValue = 0,
  maxValue = 100,
  ...props
}: FaderProps): ReactElement {
  const input = useRef<HTMLInputElement>(null)
  // React Aria owns the input; the test id and the readable value text are set after each render.
  useEffect(() => {
    const el = input.current
    if (!el) return
    if (inputTestId) el.setAttribute('data-testid', inputTestId)
    for (const [k, v] of Object.entries(inputAttrs ?? {})) el.setAttribute(k, v)
  })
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
      <SyncValue value={props.value} />
      {!hideOutput && (
        <AriaSliderOutput className="min-w-10 text-center text-xs font-semibold text-secondary tabular-nums">
          {({ state }) => {
            const value = state.getThumbValue(0)
            return valueFormatter ? valueFormatter(value) : `${Math.round(value)}%`
          }}
        </AriaSliderOutput>
      )}

      <div className="flex items-stretch gap-1">
        <AriaSliderTrack
          {...trackProps}
          className={cx(
            'relative my-2 w-5 cursor-pointer data-disabled:cursor-not-allowed',
            trackHeightClassName
          )}
        >
          {({ state: { getThumbPercent } }) => {
            const percent = getThumbPercent(0)

            return (
              <>
                <span className="absolute top-0 left-1/2 h-full w-1 -translate-x-1/2 rounded-full bg-quaternary" />
                <span
                  className={cx(
                    'absolute bottom-0 left-1/2 w-1 -translate-x-1/2 rounded-full',
                    fillClassName
                  )}
                  style={{ height: `${percent * 100}%` }}
                />
                {detent !== undefined && (
                  <span
                    aria-hidden="true"
                    data-testid={inputTestId ? `${inputTestId}-detent` : undefined}
                    className="absolute left-1/2 h-0.5 w-5 -translate-x-1/2 bg-fg-quaternary"
                    style={{
                      bottom: `${((detent - minValue) / (maxValue - minValue)) * 100}%`
                    }}
                  />
                )}
                <AriaSliderThumb
                  index={0}
                  inputRef={input}
                  className={({ isFocusVisible, isDragging, isDisabled }) =>
                    cx(
                      'left-1/2 box-border size-4 rounded-full bg-slider-handle-bg shadow-md ring-2 ring-slider-handle-border ring-inset',
                      isFocusVisible && !isDisabled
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
              </>
            )
          }}
        </AriaSliderTrack>
        {beside}
      </div>

      {label && (
        <AriaLabel className="max-w-16 truncate text-xs font-medium text-tertiary">
          {label}
        </AriaLabel>
      )}
    </AriaSlider>
  )
}

Fader.displayName = 'Fader'
