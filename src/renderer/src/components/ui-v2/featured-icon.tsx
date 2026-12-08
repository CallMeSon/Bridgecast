import type { IconProps } from '@phosphor-icons/react'
import type { ComponentPropsWithoutRef, FC, ReactElement, ReactNode } from 'react'
import { isValidElement } from 'react'
import { ICON_SIZE } from '../icons'
import { cx, sortCx } from './cx'
import { isReactComponent } from './is-react-component'

export type FeaturedIconSize = 'sm' | 'md' | 'lg' | 'xl'
export type FeaturedIconColor = 'brand' | 'gray' | 'success' | 'warning' | 'error'
export type FeaturedIconTheme = 'light' | 'gradient' | 'dark' | 'modern' | 'outline'
export type FeaturedIconGlyph = FC<IconProps> | ReactNode

const ICON_PX: Record<FeaturedIconSize, number> = {
  sm: ICON_SIZE.dense,
  md: ICON_SIZE.button,
  lg: ICON_SIZE.gallery,
  xl: 28
}

const GRADIENT_ICON_PX: Record<FeaturedIconSize, number> = {
  sm: ICON_SIZE.dense,
  md: ICON_SIZE.dense,
  lg: ICON_SIZE.button,
  xl: ICON_SIZE.button
}

const styles = sortCx({
  light: {
    base: 'rounded-full',
    sizes: {
      sm: 'size-8',
      md: 'size-10',
      lg: 'size-12',
      xl: 'size-14'
    },
    colors: {
      brand: 'bg-brand-secondary text-featured-icon-light-fg-brand',
      gray: 'bg-tertiary text-featured-icon-light-fg-gray',
      error: 'bg-error-secondary text-featured-icon-light-fg-error',
      warning: 'bg-warning-secondary text-featured-icon-light-fg-warning',
      success: 'bg-success-secondary text-featured-icon-light-fg-success'
    }
  },

  gradient: {
    base: 'rounded-full text-fg-white before:absolute before:inset-0 before:size-full before:rounded-full before:border before:mask-b-from-0% after:absolute after:block after:rounded-full',
    sizes: {
      sm: 'size-8 after:size-6',
      md: 'size-10 after:size-7',
      lg: 'size-12 after:size-8',
      xl: 'size-14 after:size-10'
    },
    colors: {
      brand: 'before:border-utility-brand-200 before:bg-utility-brand-50 after:bg-brand-solid',
      gray: 'before:border-utility-neutral-200 before:bg-utility-neutral-50 after:bg-secondary-solid',
      error: 'before:border-utility-red-200 before:bg-utility-red-50 after:bg-error-solid',
      warning:
        'before:border-utility-yellow-200 before:bg-utility-yellow-50 after:bg-warning-solid',
      success: 'before:border-utility-green-200 before:bg-utility-green-50 after:bg-success-solid'
    }
  },

  dark: {
    base: 'text-fg-white shadow-xs-skeuomorphic before:pointer-events-none before:absolute before:inset-px before:border before:border-white/12 before:mask-b-from-0%',
    sizes: {
      sm: 'size-8 rounded-[6px] before:rounded-[5px]',
      md: 'size-10 rounded-[8px] before:rounded-[7px]',
      lg: 'size-12 rounded-[10px] before:rounded-[9px]',
      xl: 'size-14 rounded-[12px] before:rounded-[11px]'
    },
    colors: {
      brand: 'bg-brand-solid before:border-utility-brand-200/12',
      gray: 'bg-secondary-solid before:border-utility-neutral-200/12',
      error: 'bg-error-solid before:border-utility-red-200/12',
      warning: 'bg-warning-solid before:border-utility-yellow-200/12',
      success: 'bg-success-solid before:border-utility-green-200/12'
    }
  },

  modern: {
    base: 'bg-bg-primary shadow-xs-skeuomorphic ring-1 ring-primary ring-inset',
    sizes: {
      sm: 'size-8 rounded-[6px]',
      md: 'size-10 rounded-[8px]',
      lg: 'size-12 rounded-[10px]',
      xl: 'size-14 rounded-[12px]'
    },
    colors: {
      brand: 'text-fg-brand-primary',
      gray: 'text-fg-secondary',
      error: 'text-fg-error-primary',
      warning: 'text-fg-warning-primary',
      success: 'text-fg-success-primary'
    }
  },

  outline: {
    base: 'rounded-full before:pointer-events-none before:absolute before:rounded-full before:border-2 after:pointer-events-none after:absolute after:rounded-full after:border-2',
    sizes: {
      sm: 'size-8 before:size-6 after:size-8.5',
      md: 'size-10 before:size-7 after:size-9.5',
      lg: 'size-12 before:size-8 after:size-10.5',
      xl: 'size-14 before:size-9 after:size-11.5'
    },
    colors: {
      brand:
        'text-fg-brand-primary before:border-fg-brand-primary/30 after:border-fg-brand-primary/10',
      gray: 'text-fg-tertiary before:border-fg-tertiary/30 after:border-fg-tertiary/10',
      error:
        'text-fg-error-primary before:border-fg-error-primary/30 after:border-fg-error-primary/10',
      warning:
        'text-fg-warning-primary before:border-fg-warning-primary/30 after:border-fg-warning-primary/10',
      success:
        'text-fg-success-primary before:border-fg-success-primary/30 after:border-fg-success-primary/10'
    }
  }
})

export interface FeaturedIconProps extends Omit<ComponentPropsWithoutRef<'div'>, 'color'> {
  /** Phosphor icon component or rendered element. */
  icon?: FeaturedIconGlyph
  /** Container and icon dimensions. */
  size?: FeaturedIconSize
  /** Semantic color token set. */
  color?: FeaturedIconColor
  /** Visual surface treatment (Untitled UI themes). */
  theme?: FeaturedIconTheme
}

export function FeaturedIcon({
  size = 'md',
  theme = 'light',
  color = 'brand',
  icon: Icon,
  className,
  children,
  ...rest
}: FeaturedIconProps): ReactElement {
  const iconPx = theme === 'gradient' ? GRADIENT_ICON_PX[size] : ICON_PX[size]

  return (
    <div
      {...rest}
      data-featured-icon=""
      className={cx(
        'relative inline-flex shrink-0 items-center justify-center',
        styles[theme].base,
        styles[theme].sizes[size],
        styles[theme].colors[color],
        className
      )}
    >
      {isReactComponent(Icon) && <Icon data-icon="" size={iconPx} className="z-1 shrink-0" />}
      {isValidElement(Icon) && <span className="z-1 inline-flex shrink-0">{Icon}</span>}
      {children}
    </div>
  )
}
