import * as React from 'react'
import { Select as SelectPrimitive } from '@base-ui/react/select'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '../../lib/cn'
import { useCloseOnWindowLeave, usePortalContainer } from './portal'

export interface SelectOption {
  value: string
  label: React.ReactNode
  /** Shown but not choosable (a saved device that is not connected). */
  disabled?: boolean
}

interface SelectProps {
  /** Goes on the trigger, so a `<label htmlFor>` names it. */
  id?: string
  value: string
  options: readonly SelectOption[]
  onValueChange(value: string): void
  disabled?: boolean
  'aria-label'?: string
  /** Test id of the trigger (the old `<select>` carried it). */
  'data-testid'?: string
  className?: string
}

/**
 * Pick one of a few options. The list opens beside the trigger, in the window the trigger is
 * in (portal container), above the dock's sash (z 200), and owns the keyboard
 * (`data-no-shortcuts`), so Space, the arrows and F, B, K, N never reach the slides.
 */
function Select({
  id,
  value,
  options,
  onValueChange,
  disabled,
  className,
  'aria-label': ariaLabel,
  'data-testid': testId
}: SelectProps): React.JSX.Element {
  const container = usePortalContainer()
  const [open, setOpen] = React.useState(false)
  useCloseOnWindowLeave(() => setOpen(false))
  return (
    <SelectPrimitive.Root
      id={id}
      value={value}
      items={options}
      open={open}
      onOpenChange={setOpen}
      disabled={disabled}
      onValueChange={(v) => {
        if (typeof v === 'string') onValueChange(v)
      }}
    >
      <SelectPrimitive.Trigger
        data-slot="select-trigger"
        data-value={value}
        data-testid={testId}
        aria-label={ariaLabel}
        className={cn(
          'flex h-[var(--h-md)] w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-[var(--r)] border border-[var(--edge)] bg-[var(--bg)] px-3 py-0 text-left font-[inherit] text-[var(--text)]',
          'disabled:cursor-default disabled:text-[var(--text-3)]',
          className
        )}
      >
        <SelectPrimitive.Value className="min-w-0 truncate" />
        <SelectPrimitive.Icon className="flex flex-none text-[var(--text-2)]">
          <ChevronDown size={16} aria-hidden="true" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal container={container}>
        <SelectPrimitive.Positioner
          alignItemWithTrigger={false}
          sideOffset={4}
          collisionPadding={8}
          className="z-[200] outline-none"
        >
          <SelectPrimitive.Popup
            data-slot="select-content"
            data-no-shortcuts=""
            className="max-h-[var(--available-height)] min-w-[var(--anchor-width)] overflow-y-auto rounded-[var(--r-lg)] border border-[var(--line-hi)] bg-[var(--panel)] p-1 text-[var(--text)] shadow-[var(--pop-shadow)] outline-none"
          >
            <SelectPrimitive.List>
              {options.map((o) => (
                <SelectPrimitive.Item
                  key={o.value}
                  value={o.value}
                  disabled={o.disabled}
                  data-slot="select-item"
                  data-value={o.value}
                  className="flex min-h-8 cursor-pointer items-center gap-2 rounded-[var(--r-sm)] py-1 pr-3 pl-2 outline-none data-disabled:cursor-default data-disabled:text-[var(--text-3)] data-highlighted:bg-[var(--raised-hi)] data-selected:font-semibold"
                >
                  <SelectPrimitive.ItemIndicator
                    keepMounted
                    className="flex size-4 flex-none items-center justify-center opacity-0 data-selected:opacity-100"
                  >
                    <Check size={16} aria-hidden="true" />
                  </SelectPrimitive.ItemIndicator>
                  <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                </SelectPrimitive.Item>
              ))}
            </SelectPrimitive.List>
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}

export { Select }
