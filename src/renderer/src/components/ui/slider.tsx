import type * as React from 'react'
import { Slider as SliderPrimitive } from '@base-ui/react/slider'
import { cn } from '../../lib/cn'
import { blurOnMouseUp } from '../../lib/blur-on-mouse-up'

type Variant = 'level' | 'fader' | 'seek'

interface SliderProps extends Omit<
  SliderPrimitive.Root.Props<number>,
  'value' | 'defaultValue' | 'onValueChange' | 'onValueCommitted' | 'children'
> {
  value: number
  /** `level` volume row, `fader` the upright mixer fader, `seek` the player bar. */
  variant?: Variant
  onValueChange?(value: number): void
  onValueCommitted?(value: number): void
  /** Props of the thumb: its `aria-*` and key handler land on the real input[type=range]. */
  thumb?: Pick<
    SliderPrimitive.Thumb.Props,
    'aria-label' | 'aria-labelledby' | 'aria-valuetext' | 'inputRef' | 'onKeyDown'
  >
  /** Test id of the real input[type=range] inside the thumb. */
  testId?: string
  /** Props of the control (the whole clickable bar). */
  controlProps?: React.ComponentProps<'div'> & { 'data-testid'?: string }
  /** A mark (in value units) drawn on the track, like 100% on a boost slider. */
  mark?: number
  children?: React.ReactNode
}

const ROOT: Record<Variant, string> = {
  level: 'min-w-0 flex-1 touch-none select-none',
  fader: 'h-full w-5 touch-none select-none',
  seek: 'min-w-20 flex-1 touch-none select-none'
}
const CONTROL: Record<Variant, string> = {
  level: 'relative flex h-5 w-full items-center',
  fader: 'relative flex h-full w-full justify-center',
  seek: 'relative flex h-[var(--h-sm)] w-full items-center'
}
const TRACK: Record<Variant, string> = {
  level: 'h-1 w-full bg-[var(--raised-hi)]',
  fader: 'h-full w-1 bg-[var(--raised-hi)]',
  seek: 'h-1 w-full bg-[var(--line-hi)]'
}
const THUMB: Record<Variant, string> = {
  level: 'size-4 rounded-full border-2 border-[var(--panel)] bg-[var(--accent)]',
  fader: 'size-4 rounded-full border-2 border-[var(--panel)] bg-[var(--accent)]',
  seek: 'h-[18px] w-2.5 rounded-[var(--r-sm)] border border-[var(--edge)] bg-[var(--text)]'
}

function Slider({
  value,
  variant = 'level',
  className,
  onValueChange,
  onValueCommitted,
  thumb,
  testId,
  controlProps,
  mark,
  children,
  disabled,
  max = 100,
  min = 0,
  ...props
}: SliderProps): React.JSX.Element {
  const vertical = variant === 'fader'
  const { inputRef, ...thumbProps } = thumb ?? {}
  return (
    <SliderPrimitive.Root
      data-slot="slider"
      data-variant={variant}
      value={value}
      min={min}
      max={max}
      disabled={disabled}
      orientation={vertical ? 'vertical' : 'horizontal'}
      thumbAlignment={variant === 'seek' ? 'center' : 'edge'}
      largeStep={10}
      onValueChange={(v) => onValueChange?.(v)}
      onValueCommitted={(v) => onValueCommitted?.(v)}
      onPointerUp={blurOnMouseUp}
      className={cn(
        ROOT[variant],
        'cursor-pointer data-disabled:cursor-not-allowed data-disabled:opacity-55',
        className
      )}
      {...props}
    >
      <SliderPrimitive.Control
        data-slot="slider-control"
        {...controlProps}
        className={cn(CONTROL[variant], controlProps?.className)}
      >
        <SliderPrimitive.Track
          data-slot="slider-track"
          className={cn('relative rounded-full select-none', TRACK[variant])}
        >
          <SliderPrimitive.Indicator
            data-slot="slider-range"
            className="rounded-full bg-[var(--accent)]"
          />
        </SliderPrimitive.Track>
        {mark !== undefined && max > mark && (
          <span
            aria-hidden="true"
            data-slot="slider-mark"
            className="pointer-events-none absolute top-1/2 h-3 w-0.5 -translate-y-1/2 bg-[var(--edge)]"
            style={{ left: `calc(8px + (100% - 16px) * ${mark / (max - min)} - 1px)` }}
          />
        )}
        <SliderPrimitive.Thumb
          data-slot="slider-thumb"
          {...thumbProps}
          inputRef={(el) => {
            if (el && testId) el.setAttribute('data-testid', testId)
            if (typeof inputRef === 'function') inputRef(el)
            else if (inputRef)
              (inputRef as React.MutableRefObject<HTMLInputElement | null>).current = el
          }}
          className={cn(
            'block shrink-0 outline-none',
            THUMB[variant],
            'has-[input:focus-visible]:outline-[1.5px] has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-focus-ring'
          )}
        />
        {children}
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  )
}

export { Slider }
