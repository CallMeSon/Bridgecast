import type * as React from 'react'
import { Switch as SwitchPrimitive } from '@base-ui/react/switch'
import { cn } from '../../lib/cn'

/** The look, also drawn where the row itself is the control (a menu item). */
export const SWITCH_TRACK = cn(
  'peer group/switch relative inline-flex shrink-0 cursor-pointer items-center rounded-full border border-transparent p-0 transition-colors duration-150 outline-none select-none',
  'motion-reduce:transition-none [:root[data-reduce-motion]_&]:transition-none',
  'after:absolute after:-inset-x-3 after:-inset-y-2',
  'in-[:root:not([data-input=mouse])]:focus-visible:border-ring in-[:root:not([data-input=mouse])]:focus-visible:ring-3 in-[:root:not([data-input=mouse])]:focus-visible:ring-ring/50',
  'data-[size=default]:h-[18.4px] data-[size=default]:w-[32px] data-[size=sm]:h-[14px] data-[size=sm]:w-[24px]',
  'data-checked:border-[var(--accent-edge)] data-checked:bg-primary data-unchecked:border-input data-unchecked:bg-accent',
  'data-disabled:cursor-not-allowed data-disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50'
)

export const SWITCH_THUMB = cn(
  'pointer-events-none block rounded-full ring-0 transition-transform duration-150 motion-reduce:transition-none [:root[data-reduce-motion]_&]:transition-none',
  'group-data-[size=default]/switch:size-3.5 group-data-[size=sm]/switch:size-2.5',
  'group-data-[size=default]/switch:data-checked:translate-x-[15px] group-data-[size=default]/switch:data-unchecked:translate-x-[1px]',
  'group-data-[size=sm]/switch:data-checked:translate-x-[11px] group-data-[size=sm]/switch:data-unchecked:translate-x-[1px]',
  'data-checked:bg-on-accent data-unchecked:bg-text-2'
)

function Switch({
  className,
  size = 'default',
  nativeButton = true,
  render = <button type="button" />,
  ...props
}: SwitchPrimitive.Root.Props & {
  size?: 'sm' | 'default'
}): React.JSX.Element {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      nativeButton={nativeButton}
      render={render}
      className={cn(SWITCH_TRACK, className)}
      {...props}
    >
      <SwitchPrimitive.Thumb data-slot="switch-thumb" className={SWITCH_THUMB} />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
