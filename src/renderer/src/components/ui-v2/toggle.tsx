import type { ReactElement, ReactNode } from 'react'
import { Switch as AriaSwitch, type SwitchProps as AriaSwitchProps } from 'react-aria-components'
import { cx, sortCx } from './cx'

export type ToggleSize = 'sm' | 'md'

export interface ToggleBaseProps {
  /** Track and knob dimensions (`sm` 36×20 or `md` 44×24). */
  size?: ToggleSize
  /** Compact slim track variant with bordered knob. */
  slim?: boolean
  /** Additional classes merged onto the track element. */
  className?: string
  /** Hover state. */
  isHovered?: boolean
  /** Keyboard focus-visible state. */
  isFocusVisible?: boolean
  /** Checked (on) state. */
  isSelected?: boolean
  /** Disabled state. */
  isDisabled?: boolean
}

const trackStyles = sortCx({
  default: {
    sm: {
      root: 'h-5 w-9 p-0.5',
      knob: 'size-4',
      knobSelected: 'translate-x-4'
    },
    md: {
      root: 'h-6 w-11 p-0.5',
      knob: 'size-5',
      knobSelected: 'translate-x-5'
    }
  },
  slim: {
    sm: {
      root: 'h-4 w-8',
      knob: 'size-4',
      knobSelected: 'translate-x-4'
    },
    md: {
      root: 'h-5 w-10',
      knob: 'size-5',
      knobSelected: 'translate-x-5'
    }
  }
})

export function ToggleBase({
  className,
  isHovered = false,
  isDisabled = false,
  isFocusVisible = false,
  isSelected = false,
  slim = false,
  size = 'sm'
}: ToggleBaseProps): ReactElement {
  const sz = slim ? trackStyles.slim[size] : trackStyles.default[size]

  const bgClass = isSelected
    ? isHovered && !isDisabled
      ? 'bg-brand-solid_hover'
      : 'bg-brand-solid'
    : 'bg-tertiary'

  const ringClass = isSelected ? 'ring-1 ring-transparent' : 'ring-1 ring-control'

  return (
    <div
      className={cx(
        'shrink-0 rounded-full ring-inset outline-focus-ring transition duration-150 ease-linear',
        bgClass,
        ringClass,
        isDisabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        isFocusVisible && 'outline-2 outline-offset-2',
        sz.root,
        className
      )}
    >
      <div
        className={cx(
          'rounded-full bg-fg-white transition-transform duration-150 ease-in-out',
          slim ? 'border shadow-xs' : 'shadow-sm',
          slim &&
            (isSelected
              ? isHovered && !isDisabled
                ? 'border-toggle-slim-border_pressed-hover'
                : 'border-toggle-slim-border_pressed'
              : 'border-toggle-border'),
          sz.knob,
          isSelected && sz.knobSelected
        )}
      />
    </div>
  )
}

ToggleBase.displayName = 'ToggleBase'

const toggleLabelStyles = sortCx({
  sm: {
    root: 'gap-2',
    textWrapper: '',
    label: 'text-sm font-medium',
    hint: 'text-sm'
  },
  md: {
    root: 'gap-3',
    textWrapper: 'gap-0.5',
    label: 'text-md font-medium',
    hint: 'text-md'
  }
})

export interface ToggleProps extends AriaSwitchProps {
  /** Switch dimensions and label typography (`sm` or `md`). */
  size?: ToggleSize
  /** Primary label rendered beside the switch. */
  label?: ReactNode
  /** Supporting description rendered under the label. */
  hint?: ReactNode
  /** Compact slim variant. */
  slim?: boolean
  /** Forced gallery states (not overwritten by RAC). */
  'data-force-hover'?: boolean | ''
  'data-force-focus'?: boolean | ''
}

export function Toggle({
  label,
  hint,
  className,
  size = 'sm',
  slim = false,
  'data-force-hover': forceHover,
  'data-force-focus': forceFocus,
  ...ariaSwitchProps
}: ToggleProps): ReactElement {
  const sz = toggleLabelStyles[size]
  const forcedHover = forceHover !== undefined && forceHover !== false
  const forcedFocus = forceFocus !== undefined && forceFocus !== false

  return (
    <AriaSwitch
      {...ariaSwitchProps}
      className={(state) =>
        cx(
          'relative flex w-max max-w-full items-start',
          state.isDisabled ? 'cursor-not-allowed' : 'cursor-pointer',
          sz.root,
          typeof className === 'function' ? className(state) : className
        )
      }
    >
      {({ isSelected, isDisabled, isFocusVisible, isHovered }) => (
        <>
          <ToggleBase
            slim={slim}
            size={size}
            isHovered={isHovered || forcedHover}
            isDisabled={isDisabled}
            isFocusVisible={isFocusVisible || forcedFocus}
            isSelected={isSelected}
            className={slim ? 'mt-0.5' : ''}
          />

          {(label || hint) && (
            <div className={cx('flex flex-col', sz.textWrapper)}>
              {label && <p className={cx('m-0 text-secondary select-none', sz.label)}>{label}</p>}
              {hint && (
                <span
                  className={cx('text-tertiary', sz.hint)}
                  onClick={(event) => event.stopPropagation()}
                >
                  {hint}
                </span>
              )}
            </div>
          )}
        </>
      )}
    </AriaSwitch>
  )
}

Toggle.displayName = 'Toggle'
