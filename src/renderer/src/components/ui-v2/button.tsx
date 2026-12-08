import { CircleNotch, type IconProps } from '@phosphor-icons/react'
import type { FC, ReactElement, ReactNode } from 'react'
import { isValidElement } from 'react'
import type {
  ButtonProps as AriaButtonProps,
  LinkProps as AriaLinkProps
} from 'react-aria-components'
import { Button as AriaButton, Link as AriaLink } from 'react-aria-components'
import { ICON_SIZE } from '../icons'
import { cx, sortCx } from './cx'
import { isReactComponent } from './is-react-component'
import { Tooltip, type TooltipProps } from './tooltip'

const buttonStyles = sortCx({
  common: {
    root: [
      'group relative inline-flex h-max cursor-pointer items-center border-0 font-body whitespace-nowrap transition duration-100 ease-linear before:pointer-events-none before:absolute focus-visible:outline-2 focus-visible:outline-offset-2 data-focus-visible:outline-2 data-focus-visible:outline-offset-2 data-force-focus:outline-2 data-force-focus:outline-offset-2',
      // Disabled styles
      'disabled:cursor-not-allowed disabled:opacity-50 data-disabled:cursor-not-allowed data-disabled:opacity-50',
      // Icon defaults
      '*:data-icon:pointer-events-none *:data-icon:shrink-0 *:data-icon:transition-inherit-all'
    ].join(' '),
    icon: 'pointer-events-none shrink-0 transition-inherit-all'
  },
  sizes: {
    xs: {
      root: 'gap-1 rounded-[8px] px-2.5 py-1.5 text-sm font-semibold before:rounded-[7px] data-icon-only:p-2',
      linkRoot: 'gap-1 rounded-[4px] p-0 text-sm font-semibold *:data-text:underline-offset-3',
      iconSize: ICON_SIZE.xsButton
    },
    sm: {
      root: 'gap-1 rounded-[8px] px-3 py-2 text-sm font-semibold before:rounded-[7px] data-icon-only:p-2',
      linkRoot: 'gap-1 rounded-[4px] p-0 text-sm font-semibold *:data-text:underline-offset-3',
      iconSize: ICON_SIZE.button
    },
    md: {
      root: 'gap-1 rounded-[8px] px-3.5 py-2.5 text-sm font-semibold before:rounded-[7px] data-icon-only:p-2.5',
      linkRoot: 'gap-1 rounded-[4px] p-0 text-sm font-semibold *:data-text:underline-offset-4',
      iconSize: ICON_SIZE.button
    },
    lg: {
      root: 'gap-1.5 rounded-[8px] px-4 py-2.5 text-md font-semibold before:rounded-[7px] data-icon-only:p-3',
      linkRoot: 'gap-1.5 rounded-[4px] p-0 text-md font-semibold *:data-text:underline-offset-4',
      iconSize: ICON_SIZE.button
    },
    xl: {
      root: 'gap-1.5 rounded-[8px] px-4.5 py-3 text-md font-semibold before:rounded-[7px] data-icon-only:p-3.5',
      linkRoot: 'gap-1.5 rounded-[4px] p-0 text-md font-semibold *:data-text:underline-offset-4',
      iconSize: ICON_SIZE.button
    }
  },
  colors: {
    primary: {
      root: [
        'bg-brand-solid text-white shadow-xs-skeuomorphic ring-1 ring-transparent ring-inset',
        'hover:bg-brand-solid_hover data-hovered:bg-brand-solid_hover data-force-hover:bg-brand-solid_hover active:bg-brand-solid_hover data-pressed:bg-brand-solid_hover data-force-pressed:bg-brand-solid_hover data-loading:bg-brand-solid_hover',
        // Inner border gradient
        'before:inset-px before:border before:border-white/12 before:mask-b-from-0%',
        // Icon styles
        '*:data-icon:text-white/60 hover:*:data-icon:text-white/70 data-hovered:*:data-icon:text-white/70 data-force-hover:*:data-icon:text-white/70'
      ].join(' '),
      keyHint: 'text-white/80 ring-white/30'
    },
    secondary: {
      root: [
        'bg-bg-primary text-secondary shadow-xs-skeuomorphic ring-1 ring-primary ring-inset',
        'hover:bg-primary_hover hover:text-secondary_hover data-hovered:bg-primary_hover data-hovered:text-secondary_hover data-force-hover:bg-primary_hover data-force-hover:text-secondary_hover active:bg-primary_hover data-pressed:bg-primary_hover data-force-pressed:bg-primary_hover data-loading:bg-primary_hover',
        // Icon styles
        '*:data-icon:text-fg-quaternary hover:*:data-icon:text-fg-quaternary_hover data-hovered:*:data-icon:text-fg-quaternary_hover data-force-hover:*:data-icon:text-fg-quaternary_hover'
      ].join(' '),
      keyHint: 'text-quaternary ring-secondary'
    },
    tertiary: {
      root: [
        'bg-transparent text-tertiary',
        'hover:bg-primary_hover hover:text-tertiary_hover data-hovered:bg-primary_hover data-hovered:text-tertiary_hover data-force-hover:bg-primary_hover data-force-hover:text-tertiary_hover active:bg-primary_hover data-pressed:bg-primary_hover data-force-pressed:bg-primary_hover data-loading:bg-primary_hover',
        // Icon styles
        '*:data-icon:text-fg-quaternary hover:*:data-icon:text-fg-quaternary_hover data-hovered:*:data-icon:text-fg-quaternary_hover data-force-hover:*:data-icon:text-fg-quaternary_hover'
      ].join(' '),
      keyHint: 'text-quaternary ring-secondary'
    },
    'link-color': {
      root: [
        'bg-transparent text-brand-secondary',
        'hover:text-brand-secondary_hover data-hovered:text-brand-secondary_hover data-force-hover:text-brand-secondary_hover active:text-brand-secondary_hover data-pressed:text-brand-secondary_hover data-force-pressed:text-brand-secondary_hover',
        // Inner text underline
        '*:data-text:underline *:data-text:decoration-transparent hover:*:data-text:decoration-fg-brand-secondary_alt data-hovered:*:data-text:decoration-fg-brand-secondary_alt data-force-hover:*:data-text:decoration-fg-brand-secondary_alt',
        // Icon styles
        '*:data-icon:text-fg-brand-secondary_alt hover:*:data-icon:text-fg-brand-secondary_hover data-hovered:*:data-icon:text-fg-brand-secondary_hover data-force-hover:*:data-icon:text-fg-brand-secondary_hover'
      ].join(' '),
      keyHint: 'text-quaternary ring-secondary'
    },
    'link-gray': {
      root: [
        'bg-transparent text-tertiary',
        'hover:text-tertiary_hover data-hovered:text-tertiary_hover data-force-hover:text-tertiary_hover active:text-tertiary_hover data-pressed:text-tertiary_hover data-force-pressed:text-tertiary_hover',
        // Inner text underline
        '*:data-text:underline *:data-text:decoration-transparent hover:*:data-text:decoration-fg-quaternary data-hovered:*:data-text:decoration-fg-quaternary data-force-hover:*:data-text:decoration-fg-quaternary',
        // Icon styles
        '*:data-icon:text-fg-quaternary hover:*:data-icon:text-fg-quaternary_hover data-hovered:*:data-icon:text-fg-quaternary_hover data-force-hover:*:data-icon:text-fg-quaternary_hover'
      ].join(' '),
      keyHint: 'text-quaternary ring-secondary'
    },
    'primary-destructive': {
      root: [
        'bg-error-solid text-white shadow-xs-skeuomorphic ring-1 ring-transparent ring-inset',
        'hover:bg-error-solid_hover data-hovered:bg-error-solid_hover data-force-hover:bg-error-solid_hover active:bg-error-solid_hover data-pressed:bg-error-solid_hover data-force-pressed:bg-error-solid_hover data-loading:bg-error-solid_hover',
        // Inner border gradient
        'before:inset-px before:border before:border-white/12 before:mask-b-from-0%',
        // Icon styles
        '*:data-icon:text-white/60 hover:*:data-icon:text-white/70 data-hovered:*:data-icon:text-white/70 data-force-hover:*:data-icon:text-white/70'
      ].join(' '),
      keyHint: 'text-white/80 ring-white/30'
    },
    'secondary-destructive': {
      root: [
        'bg-bg-primary text-error-primary shadow-xs-skeuomorphic ring-1 ring-error_subtle ring-inset',
        'hover:bg-error-primary hover:text-error-primary_hover data-hovered:bg-error-primary data-hovered:text-error-primary_hover data-force-hover:bg-error-primary data-force-hover:text-error-primary_hover active:bg-error-primary data-pressed:bg-error-primary data-force-pressed:bg-error-primary data-loading:bg-error-primary',
        // Icon styles
        '*:data-icon:text-fg-error-secondary hover:*:data-icon:text-fg-error-primary data-hovered:*:data-icon:text-fg-error-primary data-force-hover:*:data-icon:text-fg-error-primary'
      ].join(' '),
      keyHint: 'text-quaternary ring-secondary'
    },
    'tertiary-destructive': {
      root: [
        'bg-transparent text-error-primary',
        'hover:bg-error-primary hover:text-error-primary_hover data-hovered:bg-error-primary data-hovered:text-error-primary_hover data-force-hover:bg-error-primary data-force-hover:text-error-primary_hover active:bg-error-primary data-pressed:bg-error-primary data-force-pressed:bg-error-primary data-loading:bg-error-primary',
        // Icon styles
        '*:data-icon:text-fg-error-secondary hover:*:data-icon:text-fg-error-primary data-hovered:*:data-icon:text-fg-error-primary data-force-hover:*:data-icon:text-fg-error-primary'
      ].join(' '),
      keyHint: 'text-quaternary ring-secondary'
    },
    'link-destructive': {
      root: [
        'bg-transparent text-error-primary',
        'hover:text-error-primary_hover data-hovered:text-error-primary_hover data-force-hover:text-error-primary_hover active:text-error-primary_hover data-pressed:text-error-primary_hover data-force-pressed:text-error-primary_hover',
        // Inner text underline
        '*:data-text:underline *:data-text:decoration-transparent *:data-text:underline-offset-2 hover:*:data-text:decoration-current data-hovered:*:data-text:decoration-current data-force-hover:*:data-text:decoration-current',
        // Icon styles
        '*:data-icon:text-fg-error-secondary hover:*:data-icon:text-fg-error-primary data-hovered:*:data-icon:text-fg-error-primary data-force-hover:*:data-icon:text-fg-error-primary'
      ].join(' '),
      keyHint: 'text-quaternary ring-secondary'
    }
  }
})

export type ButtonSize = keyof typeof buttonStyles.sizes
export type ButtonColor = keyof typeof buttonStyles.colors
export type ButtonIcon = FC<IconProps> | ReactNode

export interface CommonButtonProps {
  /** Disables the button and shows a disabled state. */
  isDisabled?: boolean
  /** Shows a loading spinner and disables interaction while keeping focusability. */
  isLoading?: boolean
  /** Size variant (xs to xl). */
  size?: ButtonSize
  /** Color / hierarchy variant. */
  color?: ButtonColor
  /** Phosphor icon component or element rendered before the label. */
  iconLeading?: ButtonIcon
  /** Phosphor icon component or element rendered after the label. */
  iconTrailing?: ButtonIcon
  /** Optional keyboard shortcut hint chip rendered after the label (e.g. "Enter", "Space"). */
  keyHint?: string
  /** Removes horizontal padding from the text wrapper. */
  noTextPadding?: boolean
  /** Keeps the label visible while loading. */
  showTextWhileLoading?: boolean
  /** Button label. Omitting it while passing an icon renders a square icon-only button. */
  children?: ReactNode
  /** Optional tooltip shown on hover/focus (recommended for icon-only buttons; keeps aria-label). */
  tooltip?: ReactNode
  /** Optional supporting description inside the tooltip. */
  tooltipDescription?: ReactNode
  /** Tooltip placement relative to the button. */
  tooltipPlacement?: TooltipProps['placement']
  /** Additional class names. */
  className?: string
  /** Forced state attributes (used by the dev component gallery; not overwritten by RAC). */
  'data-force-hover'?: boolean | ''
  'data-force-focus'?: boolean | ''
  'data-force-pressed'?: boolean | ''
}

export interface ButtonProps
  extends CommonButtonProps, Omit<AriaButtonProps, 'children' | 'className'> {}

export interface LinkButtonProps
  extends CommonButtonProps, Omit<AriaLinkProps, 'children' | 'className'> {
  href: NonNullable<AriaLinkProps['href']>
}

export type Props = ButtonProps | LinkButtonProps

export const Button: {
  (props: LinkButtonProps): ReactElement
  (props: ButtonProps): ReactElement
} = ({
  size = 'md',
  color = 'primary',
  children,
  className,
  noTextPadding,
  iconLeading: IconLeading,
  iconTrailing: IconTrailing,
  keyHint,
  isDisabled: disabled,
  isLoading: loading,
  showTextWhileLoading,
  tooltip,
  tooltipDescription,
  tooltipPlacement,
  ...props
}: Props) => {
  const href = 'href' in props ? props.href : undefined

  const isIcon = Boolean((IconLeading || IconTrailing) && !children && !keyHint)
  const isLinkType = color === 'link-gray' || color === 'link-color' || color === 'link-destructive'

  const skipTextPadding = isLinkType || noTextPadding
  const iconSize = buttonStyles.sizes[size].iconSize

  const commonChildren = (
    <>
      {isValidElement(IconLeading) && IconLeading}
      {isReactComponent(IconLeading) && (
        <IconLeading data-icon="leading" size={iconSize} className={buttonStyles.common.icon} />
      )}

      {loading && (
        <CircleNotch
          data-icon="loading"
          size={iconSize}
          className={cx(
            buttonStyles.common.icon,
            'animate-spin',
            !showTextWhileLoading && 'absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2'
          )}
        />
      )}

      {children && (
        <span data-text className={cx('transition-inherit-all', !skipTextPadding && 'px-0.5')}>
          {children}
        </span>
      )}

      {keyHint && (
        <span
          data-keyhint
          className={cx(
            'ml-1 rounded-[4px] px-1 text-xs font-medium ring-1 ring-inset select-none',
            buttonStyles.colors[color].keyHint
          )}
        >
          {keyHint}
        </span>
      )}

      {isValidElement(IconTrailing) && IconTrailing}
      {isReactComponent(IconTrailing) && (
        <IconTrailing data-icon="trailing" size={iconSize} className={buttonStyles.common.icon} />
      )}
    </>
  )

  const isDestructive =
    color === 'primary-destructive' ||
    color === 'secondary-destructive' ||
    color === 'tertiary-destructive' ||
    color === 'link-destructive'

  const rootClassName = cx(
    buttonStyles.common.root,
    isLinkType ? 'justify-normal' : 'justify-center',
    isDestructive ? 'outline-error' : 'outline-brand',
    isLinkType ? buttonStyles.sizes[size].linkRoot : buttonStyles.sizes[size].root,
    buttonStyles.colors[color].root,
    (loading || (href && disabled)) && 'pointer-events-none',
    loading &&
      (showTextWhileLoading
        ? '[&>*:not([data-icon=loading]):not([data-text])]:hidden'
        : '[&>*:not([data-icon=loading])]:invisible'),
    className
  )

  const wrapTooltip = (element: ReactElement): ReactElement =>
    tooltip ? (
      <Tooltip title={tooltip} description={tooltipDescription} placement={tooltipPlacement} arrow>
        {element}
      </Tooltip>
    ) : (
      element
    )

  if (href !== undefined) {
    const linkProps = props as Omit<LinkButtonProps, keyof CommonButtonProps>
    return wrapTooltip(
      <AriaLink
        {...linkProps}
        href={disabled ? undefined : href}
        isDisabled={disabled}
        data-loading={loading ? '' : undefined}
        data-icon-only={isIcon ? '' : undefined}
        className={rootClassName}
      >
        {commonChildren}
      </AriaLink>
    )
  }

  const btnProps = props as Omit<ButtonProps, keyof CommonButtonProps>
  return wrapTooltip(
    <AriaButton
      {...btnProps}
      type={btnProps.type ?? 'button'}
      isDisabled={disabled}
      isPending={loading}
      data-loading={loading ? '' : undefined}
      data-icon-only={isIcon ? '' : undefined}
      className={rootClassName}
    >
      {commonChildren}
    </AriaButton>
  )
}
