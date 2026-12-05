import type * as React from 'react'
import { Input as InputPrimitive } from '@base-ui/react/input'
import { cn } from '../../lib/cn'

/** Text field on the page ground: Edge border, 40 px, the global focus ring. */
function Input({ className, type, ...props }: InputPrimitive.Props): React.JSX.Element {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        'h-[var(--h-md)] w-full min-w-0 rounded-[var(--r)] border border-[var(--edge)] bg-[var(--bg)] px-3 py-0 font-[inherit] text-[var(--text)] placeholder:text-[var(--text-3)]',
        'disabled:cursor-default disabled:text-[var(--text-3)]',
        type === 'number' && 'font-mono',
        className
      )}
      {...props}
    />
  )
}

export { Input }
