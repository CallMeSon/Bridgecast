import type { IconProps } from '@phosphor-icons/react'
import type { ComponentPropsWithRef, FC, ReactElement, ReactNode } from 'react'
import { createContext, isValidElement, useContext } from 'react'
import type {
  TabListProps as AriaTabListProps,
  TabProps as AriaTabProps,
  TabRenderProps as AriaTabRenderProps
} from 'react-aria-components'
import {
  Tab as AriaTab,
  TabList as AriaTabList,
  TabPanel as AriaTabPanel,
  Tabs as AriaTabs,
  TabsContext,
  useSlottedContext
} from 'react-aria-components'
import { ICON_SIZE } from '../icons'
import { cx } from './cx'
import { isReactComponent } from './is-react-component'

export type TabOrientation = 'horizontal' | 'vertical'
export type HorizontalTabType =
  'button-brand' | 'button-gray' | 'button-border' | 'button-minimal' | 'underline'
export type VerticalTabType =
  'button-brand' | 'button-gray' | 'button-border' | 'button-minimal' | 'line'
export type TabType<K extends TabOrientation = 'horizontal'> = K extends 'horizontal'
  ? HorizontalTabType
  : VerticalTabType
export type TabSize = 'sm' | 'md'
export type TabIcon = FC<IconProps> | ReactNode

const TAB_ICON_SIZE: Record<TabSize, number> = {
  sm: ICON_SIZE.tab,
  md: ICON_SIZE.button
}

function getTabStyles({
  isFocusVisible,
  isSelected,
  isHovered
}: AriaTabRenderProps): Record<HorizontalTabType | VerticalTabType, string> {
  const active = isSelected || isHovered
  return {
    'button-brand': cx(
      'border-0 rounded-[6px] outline-brand',
      isFocusVisible && 'outline-2 -outline-offset-2',
      'data-force-focus:outline-2 data-force-focus:-outline-offset-2',
      'data-force-hover:bg-brand-primary_alt data-force-hover:text-brand-secondary data-force-hover:*:data-icon:text-fg-brand-secondary_hover',
      active
        ? 'bg-brand-primary_alt text-brand-secondary *:data-icon:text-fg-brand-secondary_hover'
        : 'bg-transparent text-quaternary *:data-icon:text-fg-quaternary'
    ),
    'button-gray': cx(
      'border-0 rounded-[6px] outline-brand',
      isFocusVisible && 'outline-2 -outline-offset-2',
      'data-force-focus:outline-2 data-force-focus:-outline-offset-2',
      'data-force-hover:bg-primary_hover data-force-hover:text-secondary data-force-hover:*:data-icon:text-fg-secondary_hover',
      active
        ? 'bg-primary_hover text-secondary *:data-icon:text-fg-secondary_hover'
        : 'bg-transparent text-quaternary *:data-icon:text-fg-quaternary'
    ),
    'button-border': cx(
      'border-0 rounded-[6px] outline-brand',
      isFocusVisible && 'outline-2 -outline-offset-2',
      'data-force-focus:outline-2 data-force-focus:-outline-offset-2',
      'data-force-hover:bg-primary_alt data-force-hover:text-secondary data-force-hover:shadow-sm data-force-hover:*:data-icon:text-fg-secondary_hover',
      active
        ? 'bg-primary_alt text-secondary shadow-sm *:data-icon:text-fg-secondary_hover'
        : 'bg-transparent text-quaternary *:data-icon:text-fg-quaternary'
    ),
    'button-minimal': cx(
      'border-0 rounded-[8px] outline-brand',
      isFocusVisible && 'outline-2 -outline-offset-2',
      'data-force-focus:outline-2 data-force-focus:-outline-offset-2',
      'data-force-hover:bg-primary_alt data-force-hover:text-secondary data-force-hover:shadow-xs data-force-hover:ring-1 data-force-hover:ring-primary data-force-hover:ring-inset',
      active
        ? 'bg-primary_alt text-secondary shadow-xs ring-1 ring-primary ring-inset *:data-icon:text-fg-secondary_hover'
        : 'bg-transparent text-quaternary *:data-icon:text-fg-quaternary'
    ),
    underline: cx(
      'rounded-none border-x-0 border-t-0 border-b-2 border-solid bg-transparent outline-brand',
      isFocusVisible && 'outline-2 -outline-offset-2',
      'data-force-focus:outline-2 data-force-focus:-outline-offset-2',
      'data-force-hover:border-brand-solid data-force-hover:text-brand-secondary data-force-hover:*:data-icon:text-fg-brand-secondary_hover',
      active
        ? 'border-brand-solid text-brand-secondary *:data-icon:text-fg-brand-secondary_hover'
        : 'border-transparent text-quaternary *:data-icon:text-fg-quaternary'
    ),
    line: cx(
      'rounded-none border-y-0 border-r-0 border-l-2 border-solid bg-transparent outline-brand',
      isFocusVisible && 'outline-2 -outline-offset-2',
      'data-force-focus:outline-2 data-force-focus:-outline-offset-2',
      'data-force-hover:border-brand-solid data-force-hover:text-brand-secondary data-force-hover:*:data-icon:text-fg-brand-secondary_hover',
      active
        ? 'border-brand-solid text-brand-secondary *:data-icon:text-fg-brand-secondary_hover'
        : 'border-transparent text-quaternary *:data-icon:text-fg-quaternary'
    )
  }
}

const sizeStyles: Record<
  TabSize,
  { base: string } & Record<HorizontalTabType | VerticalTabType, string>
> = {
  sm: {
    base: 'text-sm gap-1.5',
    'button-brand': 'px-2.5 py-2',
    'button-gray': 'px-2.5 py-2',
    'button-border': 'px-2.5 py-2',
    'button-minimal': 'px-2.5 py-2',
    underline: 'px-0.5 pt-0 pb-2.5',
    line: 'py-0.5 pr-3 pl-2.5'
  },
  md: {
    base: 'text-md gap-1.5',
    'button-brand': 'px-3 py-2.5',
    'button-gray': 'px-3 py-2.5',
    'button-border': 'px-3 py-2.5',
    'button-minimal': 'px-3 py-2.5',
    underline: 'px-0.5 pt-0 pb-2.5',
    line: 'py-1 pr-3.5 pl-3'
  }
}

function getListStyles(
  type: HorizontalTabType | VerticalTabType,
  size: TabSize,
  orientation: TabOrientation,
  fullWidth?: boolean
): string {
  switch (type) {
    case 'button-brand':
    case 'button-gray':
      return cx('flex gap-1', orientation === 'vertical' && !fullWidth && 'w-max')
    case 'button-border':
      return cx(
        'inline-flex gap-1 bg-secondary_alt ring-1 ring-secondary ring-inset',
        fullWidth ? 'w-full' : 'w-max',
        size === 'md' ? 'rounded-[12px] p-1.5' : 'rounded-[10px] p-1'
      )
    case 'button-minimal':
      return cx(
        'inline-flex gap-0.5 rounded-[8px] bg-secondary_alt ring-1 ring-secondary ring-inset',
        fullWidth ? 'w-full' : 'w-max'
      )
    case 'underline':
      return cx('flex', fullWidth ? 'w-full gap-4' : 'gap-3')
    case 'line':
      return cx('flex gap-2', orientation === 'vertical' && !fullWidth && 'w-max')
  }
}

export interface TabListComponentProps<
  T extends object,
  K extends TabOrientation = 'horizontal'
> extends Omit<AriaTabListProps<T>, 'items'> {
  /** Tab size (sm = 14px, md = 16px). */
  size?: TabSize
  /** Visual variant. */
  type?: TabType<K>
  /** Orientation of the tab list. */
  orientation?: K
  /** Optional dynamic items array. */
  items?: T[]
  /** Stretch tabs equally across the full width. */
  fullWidth?: boolean
}

interface TabListContextValue {
  size: TabSize
  type: HorizontalTabType | VerticalTabType
  orientation: TabOrientation
  fullWidth?: boolean
}

const TabListContext = createContext<TabListContextValue>({
  size: 'sm',
  type: 'button-brand',
  orientation: 'horizontal'
})

export function TabList<K extends TabOrientation = 'horizontal'>({
  size = 'sm',
  type = 'button-brand' as TabType<K>,
  orientation: orientationProp,
  fullWidth,
  className,
  children,
  ...otherProps
}: TabListComponentProps<TabComponentProps, K>): ReactElement {
  const context = useSlottedContext(TabsContext)
  const orientation: TabOrientation = orientationProp ?? context?.orientation ?? 'horizontal'

  return (
    <TabListContext.Provider value={{ size, type, orientation, fullWidth }}>
      <AriaTabList
        {...otherProps}
        className={(state) =>
          cx(
            'group font-body',
            getListStyles(type, size, orientation, fullWidth),
            orientation === 'vertical' && 'flex-col',
            orientation === 'horizontal' &&
              type === 'underline' &&
              'relative before:pointer-events-none before:absolute before:inset-x-0 before:bottom-0 before:h-px before:bg-border-secondary',
            typeof className === 'function' ? className(state) : className
          )
        }
      >
        {children ??
          (otherProps.items ? (item) => <Tab {...item}>{item.children}</Tab> : undefined)}
      </AriaTabList>
    </TabListContext.Provider>
  )
}

export function TabPanel(props: ComponentPropsWithRef<typeof AriaTabPanel>): ReactElement {
  return (
    <AriaTabPanel
      {...props}
      className={(state) =>
        cx(
          'outline-brand focus-visible:outline-2 focus-visible:outline-offset-2',
          typeof props.className === 'function' ? props.className(state) : props.className
        )
      }
    />
  )
}

export interface TabComponentProps extends AriaTabProps {
  /** Tab label text (alternative to children). */
  label?: ReactNode
  /** Tab children or render prop. */
  children?: ReactNode | ((props: AriaTabRenderProps) => ReactNode)
  /** Leading Phosphor icon component or element. */
  icon?: TabIcon
  /** Optional count badge displayed after the label. */
  badge?: number | string
  /** Forced gallery states. */
  'data-force-hover'?: boolean | ''
  'data-force-focus'?: boolean | ''
}

export function Tab({
  label,
  children,
  badge,
  icon: Icon,
  className,
  ...otherProps
}: TabComponentProps): ReactElement {
  const { size, type, fullWidth } = useContext(TabListContext)
  const iconSize = TAB_ICON_SIZE[size]

  return (
    <AriaTab
      {...otherProps}
      className={(state) =>
        cx(
          'relative z-10 inline-flex h-max cursor-pointer items-center justify-center whitespace-nowrap transition duration-100 ease-linear',
          'disabled:cursor-not-allowed disabled:opacity-50 data-disabled:cursor-not-allowed data-disabled:opacity-50',
          fullWidth && 'w-full flex-1',
          sizeStyles[size].base,
          sizeStyles[size][type],
          state.isSelected ? 'font-semibold' : 'font-medium',
          getTabStyles(state)[type],
          typeof className === 'function' ? className(state) : className
        )
      }
    >
      {(state) => (
        <>
          {isValidElement(Icon) && Icon}
          {isReactComponent(Icon) && (
            <Icon data-icon="" size={iconSize} className="shrink-0 transition-inherit-all" />
          )}

          <span className="inline-flex items-center gap-1.5">
            {typeof children === 'function' ? children(state) : (children ?? label)}
            {badge !== undefined && badge !== null && (
              <span className="inline-flex items-center rounded-full bg-tertiary px-1.5 text-xs font-medium text-secondary tabular-nums">
                {badge}
              </span>
            )}
          </span>
        </>
      )}
    </AriaTab>
  )
}

export interface TabsProps extends ComponentPropsWithRef<typeof AriaTabs> {}

function TabsRoot({ className, ...props }: TabsProps): ReactElement {
  return (
    <AriaTabs
      {...props}
      className={(state) =>
        cx('flex w-full flex-col', typeof className === 'function' ? className(state) : className)
      }
    />
  )
}

export const Tabs = Object.assign(TabsRoot, {
  List: TabList,
  Item: Tab,
  Panel: TabPanel
})
