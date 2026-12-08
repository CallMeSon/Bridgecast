import type { IconProps } from '@phosphor-icons/react'
import {
  type FC,
  type PropsWithChildren,
  type ReactElement,
  type ReactNode,
  type RefAttributes,
  createContext,
  isValidElement,
  useContext
} from 'react'
import {
  ToggleButton as AriaToggleButton,
  ToggleButtonGroup as AriaToggleButtonGroup,
  type ToggleButtonGroupProps,
  type ToggleButtonProps
} from 'react-aria-components'
import { ICON_SIZE } from '../icons'
import { cx, sortCx } from './cx'
import { isReactComponent } from './is-react-component'

const buttonGroupStyles = sortCx({
  common: {
    root: [
      'group/button-group inline-flex h-max cursor-pointer items-center border-0 bg-bg-primary font-body font-semibold whitespace-nowrap text-secondary shadow-skeuomorphic ring-1 ring-primary outline-brand transition duration-100 ease-linear ring-inset',
      // Hover and focus styles
      'hover:bg-primary_hover hover:text-secondary_hover data-hovered:bg-primary_hover data-hovered:text-secondary_hover data-force-hover:bg-primary_hover data-force-hover:text-secondary_hover',
      'active:bg-primary_hover data-pressed:bg-primary_hover data-force-pressed:bg-primary_hover',
      'focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 data-focus-visible:z-10 data-focus-visible:outline-2 data-focus-visible:outline-offset-2 data-force-focus:z-10 data-force-focus:outline-2 data-force-focus:outline-offset-2',
      // Selected styles
      'data-selected:bg-primary_hover data-selected:text-secondary_hover',
      // Disabled styles (after selected so selected+disabled stays dimmed)
      'disabled:cursor-not-allowed disabled:text-secondary/50! disabled:*:opacity-50 data-disabled:cursor-not-allowed data-disabled:text-secondary/50! data-disabled:*:opacity-50'
    ].join(' '),
    icon: 'pointer-events-none shrink-0 text-fg-quaternary transition-[inherit] group-hover/button-group:text-fg-quaternary_hover group-data-hovered/button-group:text-fg-quaternary_hover group-data-force-hover/button-group:text-fg-quaternary_hover group-data-selected/button-group:text-fg-quaternary_hover'
  },
  sizes: {
    sm: {
      root: 'gap-1.5 px-3.5 py-2 text-sm not-last:pr-[calc(calc(var(--spacing)*3.5)+1px)] first:rounded-l-[8px] last:rounded-r-[8px] data-icon-leading:pl-3 data-icon-only:px-2.5',
      iconSize: ICON_SIZE.button
    },
    md: {
      root: 'gap-1.5 px-4 py-2.5 text-sm not-last:pr-[calc(calc(var(--spacing)*4)+1px)] first:rounded-l-[8px] last:rounded-r-[8px] data-icon-leading:pl-3.5 data-icon-only:px-3',
      iconSize: ICON_SIZE.button
    },
    lg: {
      root: 'gap-2 px-4.5 py-2.5 text-md not-last:pr-[calc(calc(var(--spacing)*4.5)+1px)] first:rounded-l-[8px] last:rounded-r-[8px] data-icon-leading:pl-4 data-icon-only:px-3.5',
      iconSize: ICON_SIZE.button
    }
  }
})

export type ButtonGroupSize = keyof typeof buttonGroupStyles.sizes

const ButtonGroupContext = createContext<{ size: ButtonGroupSize }>({ size: 'md' })

export interface ButtonGroupItemProps
  extends Omit<ToggleButtonProps, 'className' | 'children'>, RefAttributes<HTMLButtonElement> {
  /** Phosphor icon component or element rendered before the label. */
  iconLeading?: FC<IconProps> | ReactNode
  /** Phosphor icon component or element rendered after the label. */
  iconTrailing?: FC<IconProps> | ReactNode
  /** Optional text label. Omitting it while passing an icon renders an icon-only segment. */
  children?: ReactNode
  /** Additional class names. */
  className?: string
  /** Forced state attributes (used by the dev component gallery; not overwritten by RAC). */
  'data-force-hover'?: boolean | ''
  'data-force-focus'?: boolean | ''
  'data-force-pressed'?: boolean | ''
}

export function ButtonGroupItem({
  iconLeading: IconLeading,
  iconTrailing: IconTrailing,
  children,
  className,
  ...otherProps
}: PropsWithChildren<ButtonGroupItemProps>): ReactElement {
  const { size } = useContext(ButtonGroupContext)
  const isIcon = Boolean((IconLeading || IconTrailing) && !children)
  const iconSize = buttonGroupStyles.sizes[size].iconSize

  return (
    <AriaToggleButton
      {...otherProps}
      data-icon-only={isIcon ? '' : undefined}
      data-icon-leading={IconLeading ? '' : undefined}
      className={cx(buttonGroupStyles.common.root, buttonGroupStyles.sizes[size].root, className)}
    >
      {isReactComponent(IconLeading) && (
        <IconLeading size={iconSize} className={buttonGroupStyles.common.icon} />
      )}
      {isValidElement(IconLeading) && IconLeading}

      {children}

      {isReactComponent(IconTrailing) && (
        <IconTrailing size={iconSize} className={buttonGroupStyles.common.icon} />
      )}
      {isValidElement(IconTrailing) && IconTrailing}
    </AriaToggleButton>
  )
}

export interface ButtonGroupProps
  extends Omit<ToggleButtonGroupProps, 'orientation' | 'className'>, RefAttributes<HTMLDivElement> {
  /** Controls the padding, text size and icon size of every item in the group. */
  size?: ButtonGroupSize
  /** Additional class names. */
  className?: string
}

export function ButtonGroup({
  children,
  size = 'md',
  selectionMode = 'single',
  className,
  ...otherProps
}: ButtonGroupProps): ReactElement {
  return (
    <ButtonGroupContext.Provider value={{ size }}>
      <AriaToggleButtonGroup
        selectionMode={selectionMode}
        className={cx(
          'relative z-0 inline-flex w-max -space-x-px rounded-[8px] shadow-xs',
          className
        )}
        {...otherProps}
      >
        {children}
      </AriaToggleButtonGroup>
    </ButtonGroupContext.Provider>
  )
}
