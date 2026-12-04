import type * as React from 'react'
import { cn } from '../../lib/cn'

/** Name of a field, set small above its control. */
function Label({ className, ...props }: React.ComponentProps<'label'>): React.JSX.Element {
  return <label data-slot="label" className={cn('text-xs font-medium', className)} {...props} />
}

export { Label }
