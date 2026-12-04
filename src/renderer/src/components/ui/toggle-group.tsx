import * as React from 'react'
import { ToggleGroup as ToggleGroupPrimitive } from '@base-ui/react/toggle-group'
import { RadioGroup as RadioGroupPrimitive } from '@base-ui/react/radio-group'
import { Radio as RadioPrimitive } from '@base-ui/react/radio'
import { cn } from '../../lib/cn'
import { blurOnMouseUp } from '../../lib/blur-on-mouse-up'
import { SEGMENT, Toggle } from './toggle'
import * as m from 'motion/react-m'
import { useReducedMotion } from './motion-look'

/** The raised track the segments sit on. `fill` stretches it over the row. */
const TRACK =
  'group/seg seg inline-flex gap-0.5 rounded-[var(--r)] border border-[var(--line)] bg-[var(--raised)] p-[3px]'
const FILL = 'seg fill flex w-full'
/** `bare`: no track, spaced segments (Light / Dark in the header). `tight`: a 1 px track. */
const LOOKS = { track: '', bare: 'gap-1 border-0 bg-transparent p-0', tight: 'gap-0 p-px' }

interface Look {
  fill?: boolean
  look?: keyof typeof LOOKS
}

const look = ({ fill, look = 'track' }: Look): string => cn(TRACK, fill && FILL, LOOKS[look])

type GroupProps = Omit<ToggleGroupPrimitive.Props, 'value' | 'defaultValue' | 'onValueChange'> &
  Look & {
    /** The pressed item. A press on it is ignored: the group never ends up empty. */
    value: string
    onValueChange(value: string): void
  }

/** Single choice of pressed buttons (Light / Dark, Grid / List): one Tab stop, arrows move. */
function ToggleGroup({
  value,
  onValueChange,
  fill,
  look: lk,
  className,
  ...props
}: GroupProps): React.JSX.Element {
  return (
    <ToggleGroupPrimitive
      data-slot="toggle-group"
      value={[value]}
      onValueChange={(v) => {
        if (v[0] !== undefined) onValueChange(v[0])
      }}
      // A mouse click on the console hands the arrows back to the slides (W-B6).
      onPointerUp={blurOnMouseUp}
      className={cn(look({ fill, look: lk }), className)}
      {...props}
    />
  )
}

interface ItemProps {
  /** An icon-only square segment. */
  icon?: boolean
  /** Below 1440 px only the icon stays: the part marked `data-word` hides, the segment is square. */
  collapse?: boolean
}

function ToggleGroupItem({
  icon,
  collapse,
  className,
  ...props
}: ItemProps & React.ComponentProps<typeof Toggle>): React.JSX.Element {
  return (
    <Toggle
      data-slot="toggle-group-item"
      className={cn(
        icon && 'size-7 p-0',
        collapse &&
          'text-sm max-[1439px]:w-[var(--h-sm)] max-[1439px]:px-0 max-[1439px]:**:data-[word]:hidden',
        className
      )}
      {...props}
    />
  )
}

type RadioProps<T extends string> = Omit<
  RadioGroupPrimitive.Props,
  'value' | 'defaultValue' | 'onValueChange'
> &
  Look & { value: T; onValueChange(value: T): void }

/**
 * Segmented choice that is a radio group (role radiogroup / radio): one Tab stop, the arrows
 * move and choose, wrap around, and one is always chosen.
 */
function RadioToggleGroup<T extends string>({
  value,
  onValueChange,
  fill,
  look: lk,
  className,
  ...props
}: RadioProps<T>): React.JSX.Element {
  return (
    <RadioGroupPrimitive
      data-slot="radio-toggle-group"
      value={value}
      onValueChange={(v) => onValueChange(v as T)}
      onPointerUp={blurOnMouseUp}
      className={cn(look({ fill, look: lk }), className)}
      {...props}
    />
  )
}

function RadioToggleItem({ className, ...props }: RadioPrimitive.Root.Props): React.JSX.Element {
  return (
    <RadioPrimitive.Root
      data-slot="radio-toggle-item"
      className={cn(
        SEGMENT,
        'flex-1 @max-[319px]/side:flex-auto @max-[319px]/side:px-1',
        className
      )}
      {...props}
    />
  )
}

/**
 * The chosen segment's fill and ring: one element that glides to `x` / `w` (px, measured by
 * the caller). It sits first in the track, under the segments. Motion, so reduced motion stops it.
 */
function SegmentThumb({ x, w }: { x: number; w: number }): React.JSX.Element {
  // Reduced motion: placed by style in the same frame (even a 0 ms animation starts a frame late).
  const off = useReducedMotion()
  return (
    <m.span
      aria-hidden="true"
      data-slot="segment-thumb"
      initial={false}
      animate={off ? undefined : { x, width: w }}
      style={off ? { x, width: w } : undefined}
      className="pointer-events-none absolute top-[3px] bottom-[3px] left-0 rounded-[var(--r-sm)] bg-[var(--panel)] shadow-[var(--shadow-0)]"
    />
  )
}

export { SegmentThumb, ToggleGroup, ToggleGroupItem, RadioToggleGroup, RadioToggleItem }
