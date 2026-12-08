import { createContext, useContext, type ReactElement, type ReactNode, type Ref } from 'react'
import {
  Radio as AriaRadio,
  RadioGroup as AriaRadioGroup,
  type RadioGroupProps as AriaRadioGroupProps,
  type RadioProps as AriaRadioProps
} from 'react-aria-components'
import { cx, sortCx } from './cx'
import { HintText } from './hint-text'
import { Label } from './label'

export type RadioSize = 'sm' | 'md'

export interface RadioGroupContextType {
  size?: RadioSize
}

const RadioGroupContext = createContext<RadioGroupContextType | null>(null)

export interface RadioButtonBaseProps {
  /** Circle diameter (`sm` 16 px or `md` 20 px). */
  size?: RadioSize
  /** Additional classes merged onto the circle element. */
  className?: string
  /** Draws the keyboard focus ring. */
  isFocusVisible?: boolean
  /** Draws hover tint when unselected. */
  isHovered?: boolean
  /** Selected state. */
  isSelected?: boolean
  /** Disabled state. */
  isDisabled?: boolean
}

export function RadioButtonBase({
  className,
  isFocusVisible = false,
  isHovered = false,
  isSelected = false,
  isDisabled = false,
  size = 'sm'
}: RadioButtonBaseProps): ReactElement {
  const bgRingClass = isSelected
    ? 'bg-brand-solid ring-brand-solid'
    : isDisabled
      ? 'bg-tertiary ring-control'
      : isHovered
        ? 'bg-primary_hover ring-control'
        : 'bg-bg-primary ring-control'

  return (
    <div
      className={cx(
        'flex shrink-0 appearance-none items-center justify-center rounded-full ring-1 ring-inset transition duration-100 ease-linear',
        size === 'md' ? 'size-5' : 'size-4',
        bgRingClass,
        isDisabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        isFocusVisible && 'outline-2 outline-offset-2 outline-focus-ring',
        className
      )}
    >
      <div
        className={cx(
          'rounded-full bg-fg-white transition-inherit-all',
          size === 'md' ? 'size-2' : 'size-1.5',
          isSelected ? 'opacity-100' : 'opacity-0'
        )}
      />
    </div>
  )
}

RadioButtonBase.displayName = 'RadioButtonBase'

const radioSizes = sortCx({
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

export interface RadioButtonProps extends AriaRadioProps {
  /** Controls circle size and typography. Inherited from `RadioGroup` when nested. */
  size?: RadioSize
  /** Primary label rendered beside the radio circle. */
  label?: ReactNode
  /** Supporting description rendered under the label. */
  hint?: ReactNode
  /** Ref to the underlying label element. */
  ref?: Ref<HTMLLabelElement>
  /** Forced gallery states (not overwritten by RAC). */
  'data-force-hover'?: boolean | ''
  'data-force-focus'?: boolean | ''
}

export function RadioButton({
  label,
  hint,
  className,
  size = 'sm',
  'data-force-hover': forceHover,
  'data-force-focus': forceFocus,
  ...ariaRadioProps
}: RadioButtonProps): ReactElement {
  const context = useContext(RadioGroupContext)
  const resolvedSize = context?.size ?? size
  const sz = radioSizes[resolvedSize]
  const forcedHover = forceHover !== undefined && forceHover !== false
  const forcedFocus = forceFocus !== undefined && forceFocus !== false

  return (
    <AriaRadio
      {...ariaRadioProps}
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
          <RadioButtonBase
            size={resolvedSize}
            isSelected={isSelected}
            isDisabled={isDisabled}
            isHovered={isHovered || forcedHover}
            isFocusVisible={isFocusVisible || forcedFocus}
            className={label || hint ? 'mt-0.5' : ''}
          />
          {(label || hint) && (
            <div className={cx('inline-flex flex-col', sz.textWrapper)}>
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
    </AriaRadio>
  )
}

RadioButton.displayName = 'RadioButton'

export interface RadioCardProps extends RadioButtonProps {}

export function RadioCard({
  label,
  hint,
  className,
  size = 'sm',
  'data-force-hover': forceHover,
  'data-force-focus': forceFocus,
  ...ariaRadioProps
}: RadioCardProps): ReactElement {
  const context = useContext(RadioGroupContext)
  const resolvedSize = context?.size ?? size
  const sz = radioSizes[resolvedSize]
  const forcedHover = forceHover !== undefined && forceHover !== false
  const forcedFocus = forceFocus !== undefined && forceFocus !== false

  return (
    <AriaRadio
      {...ariaRadioProps}
      className={(state) => {
        const hovered = (state.isHovered || forcedHover) && !state.isDisabled
        const focusVisible = (state.isFocusVisible || forcedFocus) && !state.isDisabled
        const surfaceClass = state.isSelected
          ? 'bg-brand-primary_alt ring-2 ring-brand'
          : hovered
            ? 'bg-primary_hover ring-1 ring-control'
            : 'bg-primary_alt ring-1 ring-control'
        return cx(
          'relative flex w-full items-start gap-2 rounded-[12px] p-4 ring-inset transition duration-100 ease-linear outline-focus-ring',
          surfaceClass,
          focusVisible && 'outline-2 outline-offset-2',
          state.isDisabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
          typeof className === 'function' ? className(state) : className
        )
      }}
    >
      {({ isSelected, isDisabled, isFocusVisible, isHovered }) => (
        <>
          <RadioButtonBase
            size={resolvedSize}
            isSelected={isSelected}
            isDisabled={isDisabled}
            isHovered={isHovered || forcedHover}
            isFocusVisible={false}
            className={cx(label || hint ? 'mt-0.5' : '', isFocusVisible && 'outline-none')}
          />
          {(label || hint) && (
            <div className={cx('inline-flex min-w-0 flex-1 flex-col', sz.textWrapper)}>
              {label && <p className={cx('m-0 text-secondary select-none', sz.label)}>{label}</p>}
              {hint && <span className={cx('text-tertiary', sz.hint)}>{hint}</span>}
            </div>
          )}
        </>
      )}
    </AriaRadio>
  )
}

RadioCard.displayName = 'RadioCard'

export interface RadioGroupProps extends RadioGroupContextType, AriaRadioGroupProps {
  /** Optional group label displayed above the options. */
  label?: string
  /** Optional helper or error text displayed below the options. */
  hint?: ReactNode
  /** RadioButton or RadioCard elements. */
  children: ReactNode
  /** Additional classes merged onto the group container. */
  className?: string
}

export function RadioGroup({
  label,
  hint,
  children,
  className,
  size = 'sm',
  ...props
}: RadioGroupProps): ReactElement {
  return (
    <RadioGroupContext.Provider value={{ size }}>
      <AriaRadioGroup {...props} className={cx('group flex flex-col gap-3.5', className)}>
        {({ isInvalid, isRequired }) => (
          <>
            {label && (
              <Label isInvalid={isInvalid} isRequired={isRequired}>
                {label}
              </Label>
            )}
            {children}
            {hint && <HintText isInvalid={isInvalid}>{hint}</HintText>}
          </>
        )}
      </AriaRadioGroup>
    </RadioGroupContext.Provider>
  )
}

RadioGroup.displayName = 'RadioGroup'
