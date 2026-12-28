import {
  useEffect,
  useRef,
  type KeyboardEvent,
  type PointerEventHandler,
  type ReactElement,
  type ReactNode
} from 'react'
import {
  Slider as AriaSlider,
  SliderThumb as AriaSliderThumb,
  SliderTrack as AriaSliderTrack
} from 'react-aria-components'
import { cx } from './cx'

export interface CompactSliderProps {
  value: number
  minValue?: number
  maxValue: number
  step?: number
  onChange: (value: number) => void
  onChangeEnd?: (value: number) => void
  isDisabled?: boolean
  /** Dims the fill while keeping the slider interactive (e.g. muted deck volume). */
  muted?: boolean
  /** Optional reference tick on the track (e.g. 100 on a 0..400 boost volume range). */
  mark?: number
  ariaLabel: string
  ariaValueText?: string
  onThumbKeyDown?: (e: KeyboardEvent) => void
  testId?: string
  /** Lands on the range input (it carries `value` and `max`). */
  inputTestId?: string
  trackTestId?: string
  onTrackPointerMove?: PointerEventHandler<HTMLDivElement>
  onTrackPointerLeave?: PointerEventHandler<HTMLDivElement>
  /** Blurs focus after pointer release so Space/arrows return to the show. */
  blurOnPointerUp?: boolean
  className?: string
  children?: ReactNode
}

/**
 * Compact horizontal React Aria slider styled with Untitled UI tokens.
 * Used in dense operator rows (Program live-deck volume and video seek bar).
 */
export function CompactSlider({
  value,
  minValue = 0,
  maxValue,
  step = 1,
  onChange,
  onChangeEnd,
  isDisabled = false,
  muted = false,
  mark,
  ariaLabel,
  ariaValueText,
  onThumbKeyDown,
  testId,
  inputTestId,
  trackTestId,
  onTrackPointerMove,
  onTrackPointerLeave,
  blurOnPointerUp = true,
  className,
  children
}: CompactSliderProps): ReactElement {
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const range = Math.max(maxValue - minValue, 0.0001)
  const markPct =
    mark !== undefined && mark > minValue && mark < maxValue
      ? ((mark - minValue) / range) * 100
      : null

  useEffect(() => {
    inputRef.current?.setAttribute('aria-valuenow', String(value))
    if (inputTestId) inputRef.current?.setAttribute('data-testid', inputTestId)
  }, [value, inputTestId])

  const releaseFocusOnPointerUp = (): void => {
    if (!blurOnPointerUp) return
    const root = rootRef.current
    if (!root) return
    const doc = root.ownerDocument
    const blur = (): void => {
      const active = doc.activeElement as HTMLElement | null
      if (active && root.contains(active)) active.blur()
    }
    doc.addEventListener('pointerup', () => doc.defaultView?.requestAnimationFrame(blur), {
      once: true
    })
  }

  return (
    <AriaSlider
      ref={rootRef}
      minValue={minValue}
      maxValue={maxValue}
      step={step}
      value={value}
      isDisabled={isDisabled}
      aria-label={`${ariaLabel} slider`}
      data-slot="slider"
      data-testid={testId}
      onChange={(next) => onChange(Array.isArray(next) ? next[0] : next)}
      onChangeEnd={
        onChangeEnd ? (next) => onChangeEnd(Array.isArray(next) ? next[0] : next) : undefined
      }
      className={cx(
        'relative flex items-center select-none',
        isDisabled && 'opacity-50',
        className
      )}
    >
      <AriaSliderTrack
        data-testid={trackTestId}
        onPointerDown={releaseFocusOnPointerUp}
        onPointerMove={onTrackPointerMove}
        onPointerLeave={onTrackPointerLeave}
        // The 16px thumb is centred on the track end: the margin keeps it inside the slider's box.
        className="relative mx-2 flex h-5 min-w-0 flex-1 cursor-pointer items-center data-disabled:cursor-not-allowed"
      >
        {({ state: { getThumbPercent } }) => {
          const pct = Math.max(0, Math.min(1, getThumbPercent(0))) * 100
          return (
            <>
              <span className="pointer-events-none absolute top-1/2 h-1.5 w-full -translate-y-1/2 rounded-full bg-quaternary" />
              <span
                className={cx(
                  'pointer-events-none absolute top-1/2 left-0 h-1.5 -translate-y-1/2 rounded-full',
                  muted ? 'bg-fg-quaternary' : 'bg-brand-solid'
                )}
                style={{ width: `${pct}%` }}
              />
              {markPct !== null && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 h-2.5 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fg-quaternary"
                  style={{ left: `${markPct}%` }}
                />
              )}
              {children}
              <AriaSliderThumb
                index={0}
                inputRef={inputRef}
                aria-label={ariaLabel}
                aria-valuetext={ariaValueText}
                onKeyDown={onThumbKeyDown}
                className={({ isFocusVisible, isDragging, isDisabled: thumbDisabled }) =>
                  cx(
                    'top-1/2 box-border size-4 rounded-full bg-slider-handle-bg shadow-sm ring-2 ring-inset',
                    muted ? 'ring-control' : 'ring-slider-handle-border',
                    isFocusVisible && !thumbDisabled
                      ? 'outline-2 outline-offset-2 outline-focus-ring'
                      : 'outline-hidden',
                    thumbDisabled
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
    </AriaSlider>
  )
}
