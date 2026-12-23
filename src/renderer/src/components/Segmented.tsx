import { useLayoutEffect, useRef, useState } from 'react'
import { RadioToggleGroup, RadioToggleItem, SegmentThumb } from './ui/toggle-group'

interface Props<T extends string | number> {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  disabled?: boolean
  testId?: string
  onChange(v: T): void
}

/**
 * Radio group of buttons (the segmented look of Transition): one tab stop, the arrows
 * move and choose inside it, wrap around, never empty. The chosen segment also carries a
 * bold weight and an edge, not fill alone. A mouse click on the console gives the focus back, so the
 * arrows stay with the slides.
 */
export function Segmented<T extends string | number>({
  label,
  value,
  options,
  disabled,
  testId,
  onChange
}: Props<T>): React.JSX.Element {
  const seg = useRef<HTMLDivElement>(null)
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null)
  // The chosen segment's fill is a thumb that glides between segments (SegmentThumb; data-glide hands the fill to it).
  useLayoutEffect(() => {
    const group = seg.current
    if (!group) return
    const place = (): void => {
      const on = group.querySelector<HTMLElement>('[aria-checked=true]')
      if (!on) return
      group.dataset.glide = ''
      setThumb((t) =>
        t && t.x === on.offsetLeft && t.w === on.offsetWidth
          ? t
          : { x: on.offsetLeft, w: on.offsetWidth }
      )
    }
    place()
    const ro = new ResizeObserver(place)
    ro.observe(group)
    return () => ro.disconnect()
  }, [value, options.length])
  // The library group speaks strings; the options may be numbers.
  const keyOf = (v: T): string => String(v)
  return (
    <RadioToggleGroup
      ref={seg}
      fill
      aria-label={label}
      data-testid={testId}
      value={keyOf(value)}
      // A disabled group stays focusable and says why elsewhere; a press changes nothing.
      readOnly={disabled}
      onValueChange={(k) => {
        const o = options.find((x) => keyOf(x.value) === k)
        if (o && !disabled) onChange(o.value)
      }}
    >
      {/* A disabled switch has no key: nothing in it looks on. */}
      {thumb && !disabled && <SegmentThumb x={thumb.x} w={thumb.w} />}
      {options.map((o) => (
        <RadioToggleItem
          key={keyOf(o.value)}
          value={keyOf(o.value)}
          aria-disabled={disabled || undefined}
        >
          {o.label}
        </RadioToggleItem>
      ))}
    </RadioToggleGroup>
  )
}
