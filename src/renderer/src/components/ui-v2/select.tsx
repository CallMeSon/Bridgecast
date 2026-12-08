import { CaretDown, Check, type IconProps } from '@phosphor-icons/react'
import {
  createContext,
  isValidElement,
  useContext,
  type FC,
  type ReactElement,
  type ReactNode,
  type Ref
} from 'react'
import {
  Button as AriaButton,
  ListBox as AriaListBox,
  ListBoxItem as AriaListBoxItem,
  Popover as AriaPopover,
  Select as AriaSelect,
  SelectValue as AriaSelectValue,
  Text as AriaText,
  type ListBoxItemProps as AriaListBoxItemProps,
  type PopoverProps as AriaPopoverProps,
  type SelectProps as AriaSelectProps
} from 'react-aria-components'
import { ICON_SIZE } from '../icons'
import { cx, sortCx } from './cx'
import { HintText } from './hint-text'
import { isReactComponent } from './is-react-component'
import { Label } from './label'

export type SelectSize = 'sm' | 'md'
export type SelectIcon = FC<IconProps> | ReactNode

export interface SelectItemType {
  id: string | number
  label?: string
  supportingText?: string
  isDisabled?: boolean
  icon?: SelectIcon
}

const selectSizes = sortCx({
  sm: {
    trigger: 'py-2 pl-3 pr-2.5 gap-2 text-sm',
    item: 'px-2 py-2 gap-2 text-sm',
    itemPad: 'px-1',
    iconSize: ICON_SIZE.menuRow,
    chevronSize: ICON_SIZE.menuRow,
    checkSize: ICON_SIZE.menuRow,
    popoverMaxH: 'max-h-56'
  },
  md: {
    trigger: 'py-2.5 px-3.5 gap-2 text-md',
    item: 'px-2 py-2.5 gap-2 text-md',
    itemPad: 'px-1.5',
    iconSize: ICON_SIZE.button,
    chevronSize: ICON_SIZE.button,
    checkSize: ICON_SIZE.button,
    popoverMaxH: 'max-h-64'
  }
})

const SelectContext = createContext<{ size: SelectSize }>({ size: 'md' })

export interface SelectPopoverProps extends AriaPopoverProps {
  size?: SelectSize
}

export function SelectPopover({
  size = 'md',
  className,
  ...props
}: SelectPopoverProps): ReactElement {
  return (
    <AriaPopover
      placement="bottom"
      containerPadding={0}
      offset={4}
      {...props}
      className={(state) =>
        cx(
          'w-(--trigger-width) origin-(--trigger-anchor-point) overflow-x-hidden overflow-y-auto rounded-[8px] bg-bg-primary py-1 shadow-lg ring-1 ring-secondary_alt ring-inset outline-hidden will-change-transform',
          state.isEntering && 'duration-150 ease-out animate-in fade-in',
          state.isExiting && 'duration-100 ease-in animate-out fade-out',
          selectSizes[size].popoverMaxH,
          typeof className === 'function' ? className(state) : className
        )
      }
    />
  )
}

export interface SelectItemProps
  extends Omit<AriaListBoxItemProps<SelectItemType>, 'id' | 'value'>, SelectItemType {
  /** Override the item value object if needed. */
  value?: SelectItemType
  /** Forced gallery states (not overwritten by RAC). */
  'data-force-hover'?: boolean | ''
  'data-force-focus'?: boolean | ''
  'data-force-selected'?: boolean | ''
}

export function SelectItem({
  label,
  id,
  value,
  supportingText,
  isDisabled,
  icon: Icon,
  className,
  children,
  'data-force-hover': forceHover,
  'data-force-focus': forceFocus,
  'data-force-selected': forceSelected,
  ...props
}: SelectItemProps): ReactElement {
  const { size } = useContext(SelectContext)
  const sz = selectSizes[size]
  const labelOrChildren = label ?? (typeof children === 'string' ? children : '')
  const textValue = supportingText ? `${labelOrChildren} ${supportingText}` : labelOrChildren

  const forcedHover = forceHover !== undefined && forceHover !== false
  const forcedFocus = forceFocus !== undefined && forceFocus !== false
  const forcedSelected = forceSelected !== undefined && forceSelected !== false

  return (
    <AriaListBoxItem
      id={id}
      value={
        value ?? {
          id,
          label: labelOrChildren,
          supportingText,
          isDisabled,
          icon: Icon
        }
      }
      textValue={textValue}
      isDisabled={isDisabled}
      {...props}
      className={(state) =>
        cx(
          'w-full py-px outline-hidden',
          sz.itemPad,
          typeof className === 'function' ? className(state) : className
        )
      }
    >
      {(state) => {
        const selected = state.isSelected || forcedSelected
        const hovered = state.isHovered || forcedHover
        const focused = state.isFocused || forcedFocus
        const focusVisible = state.isFocusVisible || forcedFocus

        return (
          <div
            className={cx(
              'flex items-center rounded-[6px] outline-hidden select-none',
              (focused || hovered || selected) && !state.isDisabled && 'bg-primary_hover',
              state.isDisabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
              focusVisible && !state.isDisabled && 'ring-2 ring-focus-ring ring-inset',
              sz.item
            )}
          >
            {isReactComponent(Icon) ? (
              <Icon
                data-icon="leading"
                aria-hidden="true"
                size={sz.iconSize}
                className="shrink-0 text-fg-secondary"
              />
            ) : isValidElement(Icon) ? (
              Icon
            ) : null}

            <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
              <AriaText
                slot="label"
                className="truncate font-medium whitespace-nowrap text-primary"
              >
                {label ?? (typeof children === 'function' ? children(state) : children)}
              </AriaText>
              {supportingText && (
                <AriaText
                  slot="description"
                  className="font-normal whitespace-nowrap text-tertiary"
                >
                  {supportingText}
                </AriaText>
              )}
            </div>

            {selected && (
              <Check
                aria-hidden="true"
                size={sz.checkSize}
                className="ml-auto shrink-0 text-fg-brand-primary"
              />
            )}
          </div>
        )
      }}
    </AriaListBoxItem>
  )
}

export interface SelectProps extends Omit<AriaSelectProps<SelectItemType>, 'children' | 'items'> {
  /** Options rendered in the popover list box. */
  items?: SelectItemType[]
  /** Trigger and popover size (`sm` or `md`). */
  size?: SelectSize
  /** Label displayed above the trigger. */
  label?: string
  /** Helper text displayed below the trigger. */
  hint?: ReactNode
  /** Error text displayed below the trigger (forces invalid styling). */
  errorText?: ReactNode
  /** Placeholder when no item is selected. */
  placeholder?: string
  /** Leading fallback icon when the selected item has no icon of its own. */
  icon?: SelectIcon
  /** Hides the required asterisk from the label. */
  hideRequiredIndicator?: boolean
  /** Additional classes for the popover. */
  popoverClassName?: string
  /** Ref for the trigger button. */
  triggerRef?: Ref<HTMLButtonElement>
  /** Forced gallery states (not overwritten by RAC). */
  'data-force-hover'?: boolean | ''
  'data-force-focus'?: boolean | ''
  /** Either `Select.Item` elements or a render function over `items`. */
  children: ReactNode | ((item: SelectItemType) => ReactNode)
}

function SelectRoot({
  placeholder = 'Select',
  icon,
  size = 'md',
  children,
  items,
  label,
  hint,
  errorText,
  hideRequiredIndicator,
  className,
  popoverClassName,
  triggerRef,
  isInvalid: isInvalidProp,
  'data-force-hover': forceHover,
  'data-force-focus': forceFocus,
  ...rest
}: SelectProps): ReactElement {
  const isInvalid = Boolean(isInvalidProp || errorText)
  const message = errorText ?? hint
  const sz = selectSizes[size]
  const forcedFocus = forceFocus !== undefined && forceFocus !== false
  const forcedHover = forceHover !== undefined && forceHover !== false

  return (
    <SelectContext.Provider value={{ size }}>
      <AriaSelect
        aria-label={!label ? placeholder : undefined}
        {...rest}
        isInvalid={isInvalid}
        className={(state) =>
          cx(
            'group flex w-full flex-col gap-1.5',
            typeof className === 'function' ? className(state) : className
          )
        }
      >
        {(state) => {
          const active = (state.isFocused || state.isOpen || forcedFocus) && !state.isDisabled
          return (
            <>
              {label && (
                <Label
                  isRequired={hideRequiredIndicator ? false : state.isRequired}
                  isInvalid={state.isInvalid}
                >
                  {label}
                </Label>
              )}

              <AriaButton
                ref={triggerRef}
                data-force-hover={forcedHover ? '' : undefined}
                data-force-focus={forcedFocus ? '' : undefined}
                className={cx(
                  'relative flex w-full items-center border-0 rounded-[8px] text-left shadow-xs ring-inset outline-hidden transition duration-100 ease-linear',
                  forcedHover && !state.isDisabled ? 'bg-primary_hover' : 'bg-bg-primary',
                  state.isInvalid
                    ? active
                      ? 'ring-2 ring-error'
                      : 'ring-1 ring-error_subtle'
                    : active
                      ? 'ring-2 ring-brand'
                      : 'ring-1 ring-control',
                  state.isDisabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
                )}
              >
                <AriaSelectValue<SelectItemType>
                  className={cx(
                    'flex h-max w-full items-center justify-start truncate text-left font-medium',
                    sz.trigger
                  )}
                >
                  {(valState) => {
                    const selectedItem = valState.selectedItems[0]
                    const Icon = selectedItem?.icon ?? icon

                    return (
                      <>
                        {isReactComponent(Icon) ? (
                          <Icon
                            data-icon="leading"
                            aria-hidden="true"
                            size={sz.iconSize}
                            className="shrink-0 text-fg-secondary"
                          />
                        ) : isValidElement(Icon) ? (
                          Icon
                        ) : null}

                        {selectedItem ? (
                          <span className="truncate font-medium text-primary">
                            {selectedItem.label}
                          </span>
                        ) : (
                          <span className="truncate font-normal text-placeholder">
                            {placeholder}
                          </span>
                        )}

                        <CaretDown
                          aria-hidden="true"
                          size={sz.chevronSize}
                          className="ml-auto shrink-0 text-fg-quaternary"
                        />
                      </>
                    )
                  }}
                </AriaSelectValue>
              </AriaButton>

              <SelectPopover size={size} className={popoverClassName}>
                <AriaListBox items={items} className="size-full outline-hidden">
                  {children}
                </AriaListBox>
              </SelectPopover>

              {message && (
                <HintText isInvalid={state.isInvalid} size={size === 'sm' ? 'sm' : 'md'}>
                  {message}
                </HintText>
              )}
            </>
          )
        }}
      </AriaSelect>
    </SelectContext.Provider>
  )
}

/**
 * Static list box surface matching SelectPopover, useful for inline lists and gallery previews.
 */
export function SelectListSurface({
  size = 'md',
  className,
  children
}: {
  size?: SelectSize
  className?: string
  children: ReactNode
}): ReactElement {
  return (
    <SelectContext.Provider value={{ size }}>
      <div
        className={cx(
          'w-full overflow-hidden rounded-[8px] bg-bg-primary py-1 shadow-lg ring-1 ring-secondary_alt ring-inset',
          className
        )}
      >
        {children}
      </div>
    </SelectContext.Provider>
  )
}

export const Select = Object.assign(SelectRoot, {
  Item: SelectItem,
  Popover: SelectPopover,
  ListSurface: SelectListSurface
})
