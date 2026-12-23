import type * as React from 'react'
import { Toggle as TogglePrimitive } from '@base-ui/react/toggle'
import { cn } from '../../lib/cn'

/**
 * One segment of a segmented control (Toggle, ToggleGroup item or radio), the neutral "raised
 * key": the track is a sunken well and the chosen segment stands up from it with an edge, the only
 * state that has one, so it does not rest on the grey step and never looks like hover. This switch
 * is the exception to "selected states use the accent" (DESIGN.md). Focus is the app's ring,
 * outside. A disabled segment loses the key. `group-data-[glide]/seg` hands the key to the thumb
 * that glides between segments, so the segment itself stays clear then.
 */
export const SEGMENT = cn(
  'relative inline-flex h-[var(--h-sm)] min-w-0 cursor-pointer items-center justify-center gap-2 rounded-[var(--r-sm)] border border-transparent bg-transparent px-3 py-0 font-medium whitespace-nowrap text-text-tertiary',
  // Hover and press exist only for a segment that is off and usable: they can never pass for on.
  'not-data-checked:not-data-pressed:not-aria-disabled:hover:bg-bg-quaternary/60 not-data-checked:not-data-pressed:not-aria-disabled:hover:text-text-secondary',
  'dark:not-data-checked:not-data-pressed:not-aria-disabled:hover:bg-bg-secondary',
  'not-data-checked:not-data-pressed:not-aria-disabled:active:bg-bg-quaternary dark:not-data-checked:not-data-pressed:not-aria-disabled:active:bg-bg-tertiary',
  'data-pressed:border-neutral-400 data-pressed:bg-bg-primary data-pressed:font-semibold data-pressed:text-text-primary data-pressed:shadow-xs data-pressed:hover:border-neutral-500 dark:data-pressed:border-neutral-600 dark:data-pressed:bg-bg-quaternary dark:data-pressed:hover:border-neutral-500',
  'data-checked:border-neutral-400 data-checked:bg-bg-primary data-checked:font-semibold data-checked:text-text-primary data-checked:shadow-xs data-checked:hover:border-neutral-500 dark:data-checked:border-neutral-600 dark:data-checked:bg-bg-quaternary dark:data-checked:hover:border-neutral-500',
  'group-data-[glide]/seg:data-checked:border-transparent! group-data-[glide]/seg:data-checked:bg-transparent! group-data-[glide]/seg:data-checked:shadow-none!',
  'aria-disabled:cursor-not-allowed aria-disabled:border-transparent! aria-disabled:bg-transparent! aria-disabled:text-text-tertiary! aria-disabled:opacity-50 aria-disabled:shadow-none! disabled:cursor-not-allowed disabled:opacity-50'
)

function Toggle({ className, ...props }: TogglePrimitive.Props): React.JSX.Element {
  return <TogglePrimitive data-slot="toggle" className={cn(SEGMENT, className)} {...props} />
}

export { Toggle }
