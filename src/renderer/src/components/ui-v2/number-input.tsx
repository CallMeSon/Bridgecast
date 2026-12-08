import { CaretDown, CaretUp, Minus, Plus } from '@phosphor-icons/react'
import type { ReactElement, ReactNode, Ref } from 'react'
import {
  Button as AriaButton,
  Group as AriaGroup,
  Input as AriaInput,
  NumberField as AriaNumberField,
  type NumberFieldProps as AriaNumberFieldProps
} from 'react-aria-components'
import { ICON_SIZE } from '../icons'
import { cx, sortCx } from './cx'
import { HintText } from './hint-text'
import { Label } from './label'

export type NumberInputSize = 'sm' | 'md'

const numberSizes = sortCx({
  sm: {
    input: 'px-3 py-2 text-sm',
    unit: 'pr-3 text-sm',
    stepperWidth: 'w-7',
    horizBtn: 'w-9'
  },
  md: {
    input: 'px-3.5 py-2.5 text-md',
    unit: 'pr-3.5 text-md',
    stepperWidth: 'w-7.5',
    horizBtn: 'w-10'
  }
})

export interface NumberInputProps extends AriaNumberFieldProps {
  /** Input size (`sm` 36 px or `md` 44 px). */
  size?: NumberInputSize
  /** Label text displayed above the input. */
  label?: string
  /** Helper text displayed below the input. */
  hint?: ReactNode
  /** Error text displayed below the input (forces invalid styling when provided). */
  errorText?: ReactNode
  /** Placeholder text. */
  placeholder?: string
  /** Trailing unit label (e.g. "px", "fps"). */
  unit?: string
  /** Whether to show increment/decrement stepper buttons. Default: true. */
  showStepper?: boolean
  /** Stepper button layout when `showStepper` is true. */
  orientation?: 'vertical' | 'horizontal'
  /** Hides the required asterisk from the label. */
  hideRequiredIndicator?: boolean
  /** Class name for the inner input element. */
  inputClassName?: string
  /** Class name for the outer group wrapper. */
  wrapperClassName?: string
  /** Ref for the underlying input element. */
  ref?: Ref<HTMLInputElement>
  /** Ref for the outer group wrapper. */
  groupRef?: Ref<HTMLDivElement>
  /** Forced gallery states (not overwritten by RAC). */
  'data-force-hover'?: boolean | ''
  'data-force-focus'?: boolean | ''
}

export function NumberInput({
  size = 'md',
  label,
  hint,
  errorText,
  placeholder,
  unit,
  showStepper = true,
  orientation = 'vertical',
  hideRequiredIndicator,
  className,
  inputClassName,
  wrapperClassName,
  ref,
  groupRef,
  isInvalid: isInvalidProp,
  'data-force-hover': forceHover,
  'data-force-focus': forceFocus,
  ...props
}: NumberInputProps): ReactElement {
  const isInvalid = Boolean(isInvalidProp || errorText)
  const message = errorText ?? hint
  const sz = numberSizes[size]

  return (
    <AriaNumberField
      aria-label={!label ? placeholder : undefined}
      {...props}
      isInvalid={isInvalid}
      data-input-wrapper=""
      data-input-size={size}
      className={(state) =>
        cx(
          'group flex h-max w-full flex-col items-start justify-start gap-1.5',
          typeof className === 'function' ? className(state) : className
        )
      }
    >
      {({ isInvalid: fieldInvalid, isRequired, isDisabled }) => (
        <>
          {label && (
            <Label isRequired={hideRequiredIndicator ? false : isRequired} isInvalid={fieldInvalid}>
              {label}
            </Label>
          )}

          <AriaGroup
            ref={groupRef}
            isDisabled={isDisabled}
            isInvalid={fieldInvalid}
            data-force-hover={forceHover !== undefined && forceHover !== false ? '' : undefined}
            data-force-focus={forceFocus !== undefined && forceFocus !== false ? '' : undefined}
            className={({ isFocusWithin, isDisabled: grpDisabled, isInvalid: grpInvalid }) => {
              const focused =
                (isFocusWithin || Boolean(forceFocus !== undefined && forceFocus !== false)) &&
                !grpDisabled
              const ringClass = grpInvalid
                ? focused
                  ? 'ring-2 ring-error'
                  : 'ring-1 ring-error_subtle'
                : focused
                  ? 'ring-2 ring-brand'
                  : 'ring-1 ring-control'

              return cx(
                'relative flex w-full flex-row items-stretch overflow-hidden rounded-[8px] bg-bg-primary shadow-xs ring-inset transition-shadow duration-100 ease-linear',
                ringClass,
                grpDisabled && 'cursor-not-allowed opacity-50',
                wrapperClassName
              )
            }}
          >
            {showStepper && orientation === 'horizontal' && (
              <AriaButton
                slot="decrement"
                aria-label="Decrease"
                className={cx(
                  'flex shrink-0 cursor-pointer items-center justify-center border-0 border-r border-control bg-transparent text-fg-quaternary outline-brand transition duration-100 ease-linear hover:bg-primary_hover hover:text-fg-quaternary_hover focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
                  sz.horizBtn
                )}
              >
                <Minus size={ICON_SIZE.dense} />
              </AriaButton>
            )}

            <AriaInput
              ref={ref}
              placeholder={placeholder}
              className={cx(
                'm-0 min-w-0 flex-1 border-0 bg-transparent font-body text-primary tabular-nums ring-0 outline-hidden placeholder:text-placeholder disabled:cursor-not-allowed',
                showStepper && orientation === 'horizontal' && 'text-center',
                sz.input,
                inputClassName
              )}
            />

            {unit && (
              <span
                aria-hidden="true"
                className={cx(
                  'flex shrink-0 items-center whitespace-nowrap text-tertiary select-none',
                  sz.unit
                )}
              >
                {unit}
              </span>
            )}

            {showStepper && orientation === 'horizontal' && (
              <AriaButton
                slot="increment"
                aria-label="Increase"
                className={cx(
                  'flex shrink-0 cursor-pointer items-center justify-center border-0 border-l border-control bg-transparent text-fg-quaternary outline-brand transition duration-100 ease-linear hover:bg-primary_hover hover:text-fg-quaternary_hover focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
                  sz.horizBtn
                )}
              >
                <Plus size={ICON_SIZE.dense} />
              </AriaButton>
            )}

            {showStepper && orientation === 'vertical' && (
              <div
                className={cx('flex shrink-0 flex-col border-l border-control', sz.stepperWidth)}
              >
                <AriaButton
                  slot="increment"
                  aria-label="Increase"
                  className="flex flex-1 cursor-pointer items-center justify-center border-0 bg-transparent text-fg-quaternary outline-brand transition duration-100 ease-linear hover:bg-primary_hover hover:text-fg-quaternary_hover focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <CaretUp size={ICON_SIZE.badge} />
                </AriaButton>
                <AriaButton
                  slot="decrement"
                  aria-label="Decrease"
                  className="flex flex-1 cursor-pointer items-center justify-center border-0 border-t border-control bg-transparent text-fg-quaternary outline-brand transition duration-100 ease-linear hover:bg-primary_hover hover:text-fg-quaternary_hover focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <CaretDown size={ICON_SIZE.badge} />
                </AriaButton>
              </div>
            )}
          </AriaGroup>

          {message && (
            <HintText isInvalid={fieldInvalid} size={size === 'sm' ? 'sm' : 'md'}>
              {message}
            </HintText>
          )}
        </>
      )}
    </AriaNumberField>
  )
}

NumberInput.displayName = 'NumberInput'
