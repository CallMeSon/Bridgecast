import type * as React from 'react'
import { cn } from '../../lib/cn'

/**
 * The app's own live region for a short message with an action (the Black toast). It floats above
 * the element it sits in (which must be `relative`), takes no focus and works in every window:
 * no toast manager, nothing to mount at the root. The action is a button in the children.
 */
function Toast({ className, ...props }: React.ComponentProps<'div'>): React.JSX.Element {
  return (
    <div
      role="status"
      data-slot="toast"
      className={cn(
        'absolute bottom-[calc(100%+12px)] left-1/2 z-[15] flex min-h-11 -translate-x-1/2 items-center gap-3 rounded-[var(--r)] border border-[var(--line-hi)] bg-[var(--panel)] py-0 pr-2 pl-3 text-sm font-medium whitespace-nowrap text-[var(--text)] shadow-[var(--pop-shadow)]',
        'animate-in fade-in-0 slide-in-from-bottom-1 duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:animate-none [:root[data-reduce-motion]_&]:animate-none',
        className
      )}
      {...props}
    />
  )
}

export { Toast }
