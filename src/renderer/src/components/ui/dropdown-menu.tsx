import * as React from 'react'
import { Menu as MenuPrimitive } from '@base-ui/react/menu'
import { Check } from 'lucide-react'
import { cn } from '../../lib/cn'
import { Kbd } from './kbd'
import { useCloseOnWindowEvents, useCloseOnWindowLeave, usePortalContainer } from './portal'

type AnchorProp = React.ComponentProps<typeof MenuPrimitive.Positioner>['anchor']

interface DropdownMenuProps {
  open: boolean
  /** The owner keeps the state; `false` is Escape, a click away, an item, the window blurring or going away. */
  onOpenChange(open: boolean): void
  /** A point anchor (right-click) goes stale when the window is resized: close then. */
  closeOnResize?: boolean
  children: React.ReactNode
}

/**
 * A menu opened by a trigger or at a point. Not modal: a modal Base UI menu locks the scroll of
 * the main window even when it is open in a pop-out. Closes on window blur (W-B5) and when its
 * window closes or the panel docks back (W-B4).
 */
function DropdownMenu({
  open,
  onOpenChange,
  closeOnResize,
  children
}: DropdownMenuProps): React.JSX.Element {
  const close = React.useCallback(() => onOpenChange(false), [onOpenChange])
  useCloseOnWindowLeave(close)
  useCloseOnWindowEvents(open, close, closeOnResize)
  return (
    <MenuPrimitive.Root open={open} onOpenChange={(o) => onOpenChange(o)} modal={false}>
      {children}
    </MenuPrimitive.Root>
  )
}

function DropdownMenuTrigger(props: MenuPrimitive.Trigger.Props): React.JSX.Element {
  return <MenuPrimitive.Trigger data-slot="menu-trigger" {...props} />
}

const SIZES = {
  sm: 'min-w-[200px]',
  md: 'min-w-[232px]',
  tabs: 'min-w-[232px] max-w-80'
} as const

interface DropdownMenuContentProps extends Omit<MenuPrimitive.Popup.Props, 'finalFocus'> {
  size?: keyof typeof SIZES
  /** Virtual anchor (a point) instead of the trigger. */
  anchor?: AnchorProp
  side?: 'bottom' | 'top' | 'left' | 'right'
  align?: 'start' | 'center' | 'end'
  /**
   * Where focus goes when the menu closes with the keyboard (Escape, Enter on an item): the
   * trigger when omitted. A mouse close leaves no focus behind, so the next Space is still Next.
   */
  returnTo?: (doc: Document) => HTMLElement | null
}

/**
 * The list, in the window of its trigger (portal container), above the dock's sash (z 200), a
 * keyboard owner (`data-no-shortcuts`), and never taller or wider than the window (400x300
 * pop-out): it scrolls.
 */
function DropdownMenuContent({
  size = 'md',
  anchor,
  side = 'bottom',
  align = 'end',
  returnTo,
  className,
  children,
  ...props
}: DropdownMenuContentProps): React.JSX.Element {
  const container = usePortalContainer()
  return (
    <MenuPrimitive.Portal container={container}>
      <MenuPrimitive.Positioner
        anchor={anchor}
        side={side}
        align={align}
        sideOffset={anchor ? 0 : 4}
        collisionPadding={8}
        className="z-[200] outline-none"
      >
        <MenuPrimitive.Popup
          data-slot="menu-content"
          data-no-shortcuts=""
          finalFocus={(type) =>
            type === 'keyboard'
              ? ((container && returnTo?.(container.ownerDocument)) ?? true)
              : false
          }
          className={cn(
            'max-h-[var(--available-height)] max-w-[var(--available-width)] overflow-x-hidden overflow-y-auto rounded-[var(--r-lg)] border border-[var(--line-hi)] bg-[var(--panel)] p-1 text-[var(--text)] shadow-[var(--pop-shadow)] outline-none select-none',
            'animate-in fade-in-0 zoom-in-95 duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:animate-none [:root[data-reduce-motion]_&]:animate-none',
            SIZES[size],
            className
          )}
          {...props}
        >
          {children}
        </MenuPrimitive.Popup>
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  )
}

const itemClass =
  'group/item flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-[var(--r-sm)] px-2 text-left outline-none data-disabled:cursor-default data-disabled:text-[var(--text-3)] data-highlighted:bg-[var(--raised-hi)] data-disabled:data-highlighted:bg-transparent [&_svg]:pointer-events-none [&_svg]:shrink-0'

interface ItemExtras {
  /** A 16 px slot before the label (`null` keeps the slot empty so labels line up). */
  icon?: React.ReactNode
  /** Key hint at the end. */
  shortcut?: React.ReactNode
  /** Short consequence or reason ("HOLD first"); stays readable when the item is disabled. */
  note?: React.ReactNode
  /** The note goes under the label instead of beside it. */
  noteBelow?: boolean
}

function ItemBody({
  icon,
  shortcut,
  note,
  noteBelow,
  children
}: ItemExtras & { children: React.ReactNode }): React.JSX.Element {
  return (
    <>
      {icon !== undefined && (
        <span className="flex size-4 flex-none items-center justify-center">{icon}</span>
      )}
      {children}
      {note && (
        <span
          className={cn(
            'text-xs text-[var(--text-3)]',
            noteBelow ? 'basis-full pl-6' : 'ml-auto pl-3'
          )}
        >
          {note}
        </span>
      )}
      {shortcut && <Kbd className="ml-auto">{shortcut}</Kbd>}
    </>
  )
}

/** `noteBelow` wraps, so the item cannot be one line. */
const wrap = (below?: boolean): string => (below ? 'flex-wrap py-1' : '')

function DropdownMenuItem({
  icon,
  shortcut,
  note,
  noteBelow,
  className,
  children,
  ...props
}: MenuPrimitive.Item.Props & ItemExtras): React.JSX.Element {
  return (
    <MenuPrimitive.Item
      data-slot="menu-item"
      className={cn(itemClass, wrap(noteBelow), className)}
      {...props}
    >
      <ItemBody icon={icon} shortcut={shortcut} note={note} noteBelow={noteBelow}>
        {children}
      </ItemBody>
    </MenuPrimitive.Item>
  )
}

const checkedClass = 'data-checked:font-semibold'

/** Ticked choice (a panel on screen). Stays open until the owner closes it. */
function DropdownMenuCheckboxItem({
  className,
  children,
  ...props
}: MenuPrimitive.CheckboxItem.Props): React.JSX.Element {
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="menu-checkbox-item"
      className={cn(itemClass, checkedClass, className)}
      {...props}
    >
      <span className="flex size-4 flex-none items-center justify-center">
        <MenuPrimitive.CheckboxItemIndicator
          keepMounted
          className="flex opacity-0 data-checked:opacity-100"
        >
          <Check size={14} aria-hidden="true" />
        </MenuPrimitive.CheckboxItemIndicator>
      </span>
      {children}
    </MenuPrimitive.CheckboxItem>
  )
}

function DropdownMenuRadioGroup(props: MenuPrimitive.RadioGroup.Props): React.JSX.Element {
  return <MenuPrimitive.RadioGroup data-slot="menu-radio-group" {...props} />
}

/** One of a group: a tick, or (`mark="dot"`) a radio dot. The chosen one is bold. */
function DropdownMenuRadioItem({
  mark = 'check',
  className,
  children,
  ...props
}: MenuPrimitive.RadioItem.Props & { mark?: 'check' | 'dot' }): React.JSX.Element {
  return (
    <MenuPrimitive.RadioItem
      data-slot="menu-radio-item"
      className={cn(itemClass, checkedClass, className)}
      {...props}
    >
      {mark === 'dot' ? (
        <span className="size-3 flex-none rounded-full shadow-[inset_0_0_0_1.5px_var(--edge)] group-data-checked/item:shadow-[inset_0_0_0_4px_var(--text)]" />
      ) : (
        <span className="flex size-4 flex-none items-center justify-center">
          <MenuPrimitive.RadioItemIndicator
            keepMounted
            className="flex opacity-0 data-checked:opacity-100"
          >
            <Check size={14} aria-hidden="true" />
          </MenuPrimitive.RadioItemIndicator>
        </span>
      )}
      {children}
    </MenuPrimitive.RadioItem>
  )
}

function DropdownMenuGroup(props: MenuPrimitive.Group.Props): React.JSX.Element {
  return <MenuPrimitive.Group data-slot="menu-group" {...props} />
}

/** The name of a group of choices. Plain text: the group names itself with `aria-labelledby`. */
function DropdownMenuLabel({
  className,
  ...props
}: React.ComponentProps<'div'>): React.JSX.Element {
  return (
    <div
      data-slot="menu-label"
      className={cn('px-3 pt-2 pb-0.5 text-xs text-[var(--text-3)]', className)}
      {...props}
    />
  )
}

function DropdownMenuSeparator(): React.JSX.Element {
  return (
    <MenuPrimitive.Separator
      data-slot="menu-separator"
      className="my-1 h-px border-0 bg-[var(--line)]"
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator
}
