import type * as React from 'react'
import { cn } from '../../lib/cn'

function Kbd({ className, ...props }: React.ComponentProps<'kbd'>): React.JSX.Element {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        'pointer-events-none inline-flex h-5 w-fit min-w-5 items-center justify-center gap-1 rounded-[var(--r-sm)] border border-border bg-transparent px-1.5 font-mono text-xs leading-none font-medium text-[var(--text-3)] select-none',
        'in-[.tbtn.hold[aria-pressed=true]:not(:disabled)]:border-signal in-[.tbtn.hold[aria-pressed=true]:not(:disabled)]:text-ink',
        'in-[.tbtn.hold:disabled]:border-[var(--line)] in-[.tbtn.hold:disabled]:text-[var(--text-3)]',
        'in-[.cbtn:disabled]:border-border in-[.cbtn:disabled]:text-[var(--text-3)]',
        'in-data-[slot=tooltip-content]:border-transparent in-data-[slot=tooltip-content]:bg-background/20 in-data-[slot=tooltip-content]:text-background dark:in-data-[slot=tooltip-content]:bg-background/10',
        "[&_svg:not([class*='size-'])]:size-3",
        className
      )}
      {...props}
    />
  )
}

function KbdGroup({ className, ...props }: React.ComponentProps<'span'>): React.JSX.Element {
  return (
    <span
      data-slot="kbd-group"
      className={cn('inline-flex items-center gap-1', className)}
      {...props}
    />
  )
}

export { Kbd, KbdGroup }
