import { CaretRight, Check, DotsThreeVertical, type IconProps } from '@phosphor-icons/react'
import {
  isValidElement,
  type FC,
  type ReactElement,
  type ReactNode,
  type RefAttributes
} from 'react'
import {
  Button as AriaButton,
  Header as AriaHeader,
  Menu as AriaMenu,
  MenuItem as AriaMenuItem,
  MenuSection as AriaMenuSection,
  MenuTrigger as AriaMenuTrigger,
  Popover as AriaPopover,
  Separator as AriaSeparator,
  type ButtonProps as AriaButtonProps,
  type MenuItemProps as AriaMenuItemProps,
  type MenuProps as AriaMenuProps,
  type PopoverProps as AriaPopoverProps,
  type SeparatorProps as AriaSeparatorProps
} from 'react-aria-components'
import { ICON_SIZE } from '../icons'
import { cx } from './cx'
import { isReactComponent } from './is-react-component'

export type DropdownIcon = FC<IconProps> | ReactNode

export interface DropdownItemProps extends AriaMenuItemProps {
  /** Primary item label. */
  label?: string
  /** Optional right-aligned shortcut or addon text (e.g. "F2", "Alt+↑"). */
  addon?: string
  /** Leading Phosphor icon component or element. */
  icon?: DropdownIcon
  /** Renders the item in destructive red styling. */
  isDestructive?: boolean
  /** Shows a brand checkmark on the right when selected (or forced via prop). */
  isSelected?: boolean
  /** If true, renders an unstyled AriaMenuItem. */
  unstyled?: boolean
  /** Forced gallery states (not overwritten by RAC). */
  'data-force-hover'?: boolean | ''
  'data-force-focus'?: boolean | ''
}

export function DropdownItem({
  label,
  children,
  addon,
  icon: Icon,
  isDestructive = false,
  isSelected: isSelectedProp,
  unstyled,
  'data-force-hover': forceHover,
  'data-force-focus': forceFocus,
  ...props
}: DropdownItemProps): ReactElement {
  if (unstyled) {
    return (
      <AriaMenuItem id={label} textValue={label} {...props}>
        {children}
      </AriaMenuItem>
    )
  }

  const forcedHover = forceHover !== undefined && forceHover !== false
  const forcedFocus = forceFocus !== undefined && forceFocus !== false

  return (
    <AriaMenuItem
      textValue={props.textValue ?? label ?? (typeof children === 'string' ? children : undefined)}
      {...props}
      className={(state) =>
        cx(
          'group block px-1.5 py-px outline-hidden',
          state.isDisabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
          typeof props.className === 'function' ? props.className(state) : props.className
        )
      }
    >
      {(state) => {
        const hovered = (state.isHovered || forcedHover) && !state.isDisabled
        const focused = (state.isFocused || forcedFocus) && !state.isDisabled
        const focusVisible = (state.isFocusVisible || forcedFocus) && !state.isDisabled
        const selected = isSelectedProp ?? state.isSelected

        return (
          <div
            className={cx(
              'relative flex items-center rounded-[6px] py-2 outline-focus-ring transition duration-100 ease-linear',
              state.hasSubmenu ? 'pl-2.5 pr-1.5' : 'px-2.5',
              !state.isDisabled &&
                (isDestructive ? 'hover:bg-error-primary' : 'hover:bg-primary_hover'),
              (hovered || focused) && (isDestructive ? 'bg-error-primary' : 'bg-primary_hover'),
              focusVisible && 'outline-2 -outline-offset-2'
            )}
          >
            {isReactComponent(Icon) ? (
              <Icon
                aria-hidden="true"
                size={ICON_SIZE.menuRow}
                className={cx(
                  'mr-2 shrink-0',
                  isDestructive ? 'text-fg-error-secondary' : 'text-fg-quaternary'
                )}
              />
            ) : isValidElement(Icon) ? (
              <span className="mr-2 flex shrink-0 items-center">{Icon}</span>
            ) : null}

            <span
              className={cx(
                'grow truncate text-sm font-semibold',
                isDestructive
                  ? 'text-error-primary'
                  : hovered || focused
                    ? 'text-secondary_hover'
                    : 'text-secondary'
              )}
            >
              {label ?? (typeof children === 'function' ? children(state) : children)}
            </span>

            {addon && (
              <span className="ml-1 shrink-0 pr-1 text-xs font-medium text-quaternary">
                {addon}
              </span>
            )}

            {selected && (
              <Check
                aria-hidden="true"
                size={ICON_SIZE.menuRow}
                className="ml-2 shrink-0 text-fg-brand-primary"
              />
            )}

            {state.hasSubmenu && (
              <CaretRight
                aria-hidden="true"
                size={ICON_SIZE.menuRow}
                className="ml-auto shrink-0 text-fg-quaternary"
              />
            )}
          </div>
        )
      }}
    </AriaMenuItem>
  )
}

export function DropdownMenu<T extends object>(props: AriaMenuProps<T>): ReactElement {
  return (
    <AriaMenu
      {...props}
      className={(state) =>
        cx(
          'h-min overflow-y-auto py-1 outline-hidden select-none',
          typeof props.className === 'function' ? props.className(state) : props.className
        )
      }
    />
  )
}

export function DropdownPopover({ className, ...props }: AriaPopoverProps): ReactElement {
  return (
    <AriaPopover
      placement="bottom right"
      offset={4}
      {...props}
      className={(state) =>
        cx(
          'w-66 origin-(--trigger-anchor-point) overflow-auto rounded-[8px] bg-bg-primary shadow-lg ring-1 ring-secondary_alt ring-inset will-change-transform',
          state.isEntering && 'duration-150 ease-out animate-in fade-in',
          state.isExiting && 'duration-100 ease-in animate-out fade-out',
          typeof className === 'function' ? className(state) : className
        )
      }
    />
  )
}

export function DropdownSectionHeader({
  className,
  children
}: {
  className?: string
  children: ReactNode
}): ReactElement {
  return (
    <AriaHeader
      className={cx(
        'block h-auto border-0 bg-transparent px-3.5 pt-1.5 pb-1 text-xs font-semibold text-quaternary',
        className
      )}
    >
      {children}
    </AriaHeader>
  )
}

export function DropdownSeparator(props: AriaSeparatorProps): ReactElement {
  return (
    <AriaSeparator
      {...props}
      className={cx('my-1 h-px w-full border-0 bg-border-secondary', props.className)}
    />
  )
}

export function DropdownDotsButton(
  props: AriaButtonProps & RefAttributes<HTMLButtonElement>
): ReactElement {
  return (
    <AriaButton
      aria-label="Open menu"
      {...props}
      className={(state) =>
        cx(
          'inline-flex cursor-pointer items-center justify-center rounded-[6px] border-0 p-1.5 outline-focus-ring transition duration-100 ease-linear',
          state.isPressed || state.isHovered
            ? 'bg-primary_hover text-fg-quaternary_hover'
            : 'bg-transparent text-fg-quaternary',
          (state.isPressed || state.isFocusVisible) && 'outline-2 outline-offset-2',
          typeof props.className === 'function' ? props.className(state) : props.className
        )
      }
    >
      <DotsThreeVertical size={ICON_SIZE.button} />
    </AriaButton>
  )
}

/**
 * Static menu panel surface matching DropdownPopover, useful for inline menus and gallery previews.
 */
export function DropdownMenuSurface({
  className,
  children
}: {
  className?: string
  children: ReactNode
}): ReactElement {
  return (
    <div
      className={cx(
        'w-66 overflow-hidden rounded-[8px] bg-bg-primary shadow-lg ring-1 ring-secondary_alt ring-inset',
        className
      )}
    >
      {children}
    </div>
  )
}

export function DropdownRoot(props: React.ComponentProps<typeof AriaMenuTrigger>): ReactElement {
  return <AriaMenuTrigger {...props} />
}

export const Dropdown = Object.assign(DropdownRoot, {
  Root: DropdownRoot,
  Popover: DropdownPopover,
  Menu: DropdownMenu,
  Section: AriaMenuSection,
  SectionHeader: DropdownSectionHeader,
  Item: DropdownItem,
  Separator: DropdownSeparator,
  DotsButton: DropdownDotsButton,
  MenuSurface: DropdownMenuSurface
})
