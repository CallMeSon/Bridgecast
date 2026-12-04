import type * as React from 'react'
import { Tabs as TabsPrimitive } from '@base-ui/react/tabs'
import { cn } from '../../lib/cn'

function Tabs(props: TabsPrimitive.Root.Props): React.JSX.Element {
  return <TabsPrimitive.Root data-slot="tabs" {...props} />
}

/** The row of tabs: one Tab stop, arrows move and choose, Home and End jump. */
function TabsList({ className, ...props }: TabsPrimitive.List.Props): React.JSX.Element {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      activateOnFocus
      className={cn('flex gap-4', className)}
      {...props}
    />
  )
}

/** A line tab: the chosen one has an accent underline, ink and weight (not colour alone). */
function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props): React.JSX.Element {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        'mb-[-1px] h-[var(--h-md)] cursor-pointer rounded-none border-0 border-b-2 border-transparent bg-transparent px-1 py-0 text-sm font-medium text-[var(--text-2)] outline-offset-[-2px] hover:text-[var(--text)]',
        'data-active:border-[var(--accent)] data-active:font-semibold data-active:text-[var(--accent-ink)]',
        className
      )}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger }
