import type * as React from 'react'
import { Toggle as TogglePrimitive } from '@base-ui/react/toggle'
import { cn } from '../../lib/cn'

/**
 * One segment of a segmented control (Toggle, ToggleGroup item or radio): flat on the raised
 * track, the chosen one lifts to the panel colour with a ring, accent ink and a heavier weight,
 * so it does not rest on colour alone. `group-data-[glide]/seg` hands the fill to the thumb that
 * glides between segments (app.css), so the segment itself stays clear then.
 */
export const SEGMENT = cn(
  'relative inline-flex h-[var(--h-sm)] min-w-0 cursor-pointer items-center justify-center gap-2 rounded-[var(--r-sm)] border-0 bg-transparent px-3 py-0 font-medium whitespace-nowrap text-text-secondary outline-offset-[-2px]',
  'hover:bg-bg-secondary_hover hover:text-text-primary',
  'data-pressed:bg-bg-primary dark:data-pressed:bg-bg-tertiary data-pressed:font-semibold data-pressed:text-[var(--accent-ink)] data-pressed:shadow-xs',
  'data-checked:bg-bg-primary dark:data-checked:bg-bg-tertiary data-checked:font-semibold data-checked:text-[var(--accent-ink)] data-checked:shadow-xs',
  'group-data-[glide]/seg:data-checked:bg-transparent group-data-[glide]/seg:data-checked:shadow-none',
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-50 disabled:cursor-not-allowed disabled:opacity-50'
)

function Toggle({ className, ...props }: TogglePrimitive.Props): React.JSX.Element {
  return <TogglePrimitive data-slot="toggle" className={cn(SEGMENT, className)} {...props} />
}

export { Toggle }
