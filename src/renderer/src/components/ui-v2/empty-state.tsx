import type { ComponentPropsWithoutRef, ReactElement, ReactNode } from 'react'
import { createContext, useContext } from 'react'
import { cx } from './cx'
import {
  FeaturedIcon as BaseFeaturedIcon,
  type FeaturedIconColor,
  type FeaturedIconGlyph,
  type FeaturedIconProps,
  type FeaturedIconTheme
} from './featured-icon'

export type EmptyStateSize = 'sm' | 'md'

const EmptyStateContext = createContext<{ size: EmptyStateSize }>({ size: 'md' })

export interface EmptyStateProps extends Omit<ComponentPropsWithoutRef<'div'>, 'title'> {
  /** Controls icon size, typography scale and vertical spacing. */
  size?: EmptyStateSize
  /** Optional shorthand featured icon glyph (when not using compound subcomponents). */
  icon?: FeaturedIconGlyph
  /** Featured icon theme for the shorthand `icon` prop. Defaults to `'modern'`. */
  iconTheme?: FeaturedIconTheme
  /** Featured icon color for the shorthand `icon` prop. Defaults to `'gray'`. */
  iconColor?: FeaturedIconColor
  /** Optional shorthand heading. */
  title?: ReactNode
  /** Optional shorthand supporting text. */
  description?: ReactNode
  /** Optional shorthand actions (primary / secondary buttons). */
  actions?: ReactNode
}

function EmptyStateRoot({
  size = 'md',
  icon,
  iconTheme = 'modern',
  iconColor = 'gray',
  title,
  description,
  actions,
  className,
  children,
  ...rest
}: EmptyStateProps): ReactElement {
  const hasShorthand = Boolean(icon || title || description || actions)

  return (
    <EmptyStateContext.Provider value={{ size }}>
      <div
        {...rest}
        className={cx(
          'mx-auto flex w-full max-w-lg flex-col items-center justify-center text-center font-body',
          size === 'sm' ? 'px-5 py-6' : 'px-6 py-8',
          className
        )}
      >
        {hasShorthand ? (
          <>
            {icon && (
              <EmptyStateHeader>
                <EmptyStateFeaturedIcon icon={icon} theme={iconTheme} color={iconColor} />
              </EmptyStateHeader>
            )}
            {(title || description) && (
              <EmptyStateContent>
                {title && <EmptyStateTitle>{title}</EmptyStateTitle>}
                {description && <EmptyStateDescription>{description}</EmptyStateDescription>}
              </EmptyStateContent>
            )}
            {actions && <EmptyStateFooter>{actions}</EmptyStateFooter>}
            {children}
          </>
        ) : (
          children
        )}
      </div>
    </EmptyStateContext.Provider>
  )
}

function EmptyStateHeader({ className, ...props }: ComponentPropsWithoutRef<'div'>): ReactElement {
  const { size } = useContext(EmptyStateContext)
  return <div {...props} className={cx('relative', size === 'sm' ? 'mb-4' : 'mb-5', className)} />
}

function EmptyStateFeaturedIcon({
  color = 'gray',
  theme = 'modern',
  size,
  ...props
}: FeaturedIconProps): ReactElement {
  const { size: rootSize } = useContext(EmptyStateContext)
  const resolvedSize = size ?? (rootSize === 'sm' ? 'md' : 'lg')
  return <BaseFeaturedIcon {...props} color={color} theme={theme} size={resolvedSize} />
}

function EmptyStateContent({ className, ...props }: ComponentPropsWithoutRef<'div'>): ReactElement {
  const { size } = useContext(EmptyStateContext)
  return (
    <div
      {...props}
      className={cx(
        'flex w-full max-w-[352px] flex-col items-center justify-center gap-1',
        size === 'sm' ? 'mb-5' : 'mb-6',
        className
      )}
    />
  )
}

function EmptyStateTitle({ className, ...props }: ComponentPropsWithoutRef<'h3'>): ReactElement {
  const { size } = useContext(EmptyStateContext)
  return (
    <h3
      {...props}
      className={cx(
        'm-0 font-semibold text-primary',
        size === 'sm' ? 'text-sm' : 'text-md',
        className
      )}
    />
  )
}

function EmptyStateDescription({
  className,
  ...props
}: ComponentPropsWithoutRef<'p'>): ReactElement {
  const { size } = useContext(EmptyStateContext)
  return (
    <p
      {...props}
      className={cx('m-0 text-tertiary', size === 'sm' ? 'text-xs' : 'text-sm', className)}
    />
  )
}

function EmptyStateFooter({ className, ...props }: ComponentPropsWithoutRef<'div'>): ReactElement {
  return (
    <div {...props} className={cx('flex flex-wrap items-center justify-center gap-3', className)} />
  )
}

export const EmptyState = Object.assign(EmptyStateRoot, {
  Header: EmptyStateHeader,
  FeaturedIcon: EmptyStateFeaturedIcon,
  Content: EmptyStateContent,
  Title: EmptyStateTitle,
  Description: EmptyStateDescription,
  Footer: EmptyStateFooter
})
