import type { IconProps } from '@phosphor-icons/react'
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
  Group as AriaGroup,
  Input as AriaInput,
  TextField as AriaTextField,
  type InputProps as AriaInputProps,
  type TextFieldProps as AriaTextFieldProps
} from 'react-aria-components'
import { ICON_SIZE } from '../icons'
import { cx, sortCx } from './cx'
import { HintText } from './hint-text'
import { isReactComponent } from './is-react-component'
import { Label } from './label'

export type InputSize = 'sm' | 'md'
export type InputIcon = FC<IconProps> | ReactNode

const inputSizes = sortCx({
  sm: {
    input: 'px-3 py-2 text-sm',
    withLead: 'pl-9',
    withTrail: 'pr-9',
    leadIconPos: 'left-3',
    leadIconSize: ICON_SIZE.dense,
    unit: 'pr-3 text-sm',
    shortcut: 'right-2',
    trailingAction: 'right-1.5'
  },
  md: {
    input: 'px-3.5 py-2.5 text-md',
    withLead: 'pl-10.5',
    withTrail: 'pr-10',
    leadIconPos: 'left-3.5',
    leadIconSize: ICON_SIZE.button,
    unit: 'pr-3.5 text-md',
    shortcut: 'right-2',
    trailingAction: 'right-2'
  }
})

export interface InputBaseProps extends Omit<AriaInputProps, 'size'> {
  /** Whether the input is invalid. */
  isInvalid?: boolean
  /** Whether the input is disabled. */
  isDisabled?: boolean
  /** Whether the input is required. */
  isRequired?: boolean
  /** Input size (`sm` 36 px or `md` 44 px). */
  size?: InputSize
  /** Placeholder text. */
  placeholder?: string
  /** Class name for the leading icon. */
  iconClassName?: string
  /** Class name for the inner input element. */
  inputClassName?: string
  /** Class name for the outer group wrapper. */
  wrapperClassName?: string
  /** Optional keyboard shortcut chip rendered on the right (e.g. "⌘/"). */
  shortcut?: string | boolean
  /** Optional trailing unit label (e.g. "px", "fps"). */
  unit?: string
  /** Optional trailing action element (e.g. clear button or icon button). */
  trailingAction?: ReactNode
  /** Ref for the underlying input element. */
  ref?: Ref<HTMLInputElement>
  /** Ref for the outer group wrapper. */
  groupRef?: Ref<HTMLDivElement>
  /** Leading Phosphor icon component or element. */
  icon?: InputIcon
  /** Forced gallery states (not overwritten by RAC). */
  'data-force-hover'?: boolean | ''
  'data-force-focus'?: boolean | ''
}

type TextFieldContextProps = Partial<
  Pick<InputBaseProps, 'size' | 'wrapperClassName' | 'inputClassName' | 'iconClassName'>
>

const TextFieldContext = createContext<TextFieldContextProps>({})

export function InputBase({
  ref,
  shortcut,
  unit,
  trailingAction,
  groupRef,
  size = 'md',
  isInvalid,
  isDisabled,
  isRequired,
  icon: Icon,
  placeholder,
  wrapperClassName,
  inputClassName,
  iconClassName,
  type = 'text',
  'data-force-hover': forceHover,
  'data-force-focus': forceFocus,
  ...inputProps
}: InputBaseProps): ReactElement {
  const context = useContext(TextFieldContext)
  const inputSize = context?.size ?? size
  const sz = inputSizes[inputSize]
  const hasLeadingIcon = Boolean(Icon)
  const hasTrailingOverlay = Boolean(trailingAction || shortcut)

  return (
    <AriaGroup
      isDisabled={isDisabled}
      isInvalid={isInvalid}
      ref={groupRef}
      data-force-hover={forceHover !== undefined && forceHover !== false ? '' : undefined}
      data-force-focus={forceFocus !== undefined && forceFocus !== false ? '' : undefined}
      className={({ isFocusWithin, isDisabled: groupDisabled, isInvalid: groupInvalid }) => {
        const focused =
          (isFocusWithin || Boolean(forceFocus !== undefined && forceFocus !== false)) &&
          !groupDisabled
        const invalid = Boolean(groupInvalid || isInvalid)
        const ringClass = invalid
          ? focused
            ? 'ring-2 ring-error'
            : 'ring-1 ring-error_subtle'
          : focused
            ? 'ring-2 ring-brand'
            : 'ring-1 ring-control'

        return cx(
          'group/input relative flex w-full flex-row items-center rounded-[8px] bg-bg-primary shadow-xs ring-inset transition-shadow duration-100 ease-linear',
          ringClass,
          groupDisabled && 'cursor-not-allowed opacity-50',
          'group-disabled:cursor-not-allowed group-disabled:opacity-50',
          context?.wrapperClassName,
          wrapperClassName
        )
      }}
    >
      {isValidElement(Icon) && (
        <span
          aria-hidden="true"
          className={cx(
            'pointer-events-none absolute flex items-center text-fg-quaternary',
            sz.leadIconPos,
            context?.iconClassName,
            iconClassName
          )}
        >
          {Icon}
        </span>
      )}
      {isReactComponent(Icon) && (
        <Icon
          aria-hidden="true"
          size={sz.leadIconSize}
          className={cx(
            'pointer-events-none absolute shrink-0 text-fg-quaternary',
            sz.leadIconPos,
            context?.iconClassName,
            iconClassName
          )}
        />
      )}

      <AriaInput
        {...(inputProps as AriaInputProps)}
        ref={ref}
        required={isRequired}
        type={type}
        placeholder={placeholder}
        className={cx(
          'm-0 min-w-0 flex-1 border-0 bg-transparent font-body text-primary ring-0 outline-hidden placeholder:text-placeholder disabled:cursor-not-allowed',
          sz.input,
          hasLeadingIcon && sz.withLead,
          hasTrailingOverlay && sz.withTrail,
          context?.inputClassName,
          inputClassName
        )}
      />

      {unit && (
        <span
          aria-hidden="true"
          className={cx('shrink-0 whitespace-nowrap text-tertiary select-none', sz.unit)}
        >
          {unit}
        </span>
      )}

      {trailingAction && (
        <div className={cx('absolute flex items-center', sz.trailingAction)}>{trailingAction}</div>
      )}

      {shortcut && !trailingAction && (
        <span
          aria-hidden="true"
          className={cx(
            'pointer-events-none absolute rounded-[4px] px-1 text-xs font-medium text-quaternary ring-1 ring-secondary ring-inset select-none',
            sz.shortcut
          )}
        >
          {typeof shortcut === 'string' ? shortcut : '⌘K'}
        </span>
      )}
    </AriaGroup>
  )
}

InputBase.displayName = 'InputBase'

export interface TextFieldProps extends AriaTextFieldProps, TextFieldContextProps {}

export function TextField({
  className,
  size = 'md',
  inputClassName,
  wrapperClassName,
  iconClassName,
  ...props
}: TextFieldProps): ReactElement {
  return (
    <TextFieldContext.Provider value={{ inputClassName, wrapperClassName, iconClassName, size }}>
      <AriaTextField
        {...props}
        data-input-wrapper=""
        data-input-size={size}
        className={(state) =>
          cx(
            'group flex h-max w-full flex-col items-start justify-start gap-1.5',
            typeof className === 'function' ? className(state) : className
          )
        }
      />
    </TextFieldContext.Provider>
  )
}

TextField.displayName = 'TextField'

export interface InputProps
  extends
    AriaTextFieldProps,
    Pick<
      InputBaseProps,
      | 'ref'
      | 'placeholder'
      | 'icon'
      | 'shortcut'
      | 'unit'
      | 'trailingAction'
      | 'groupRef'
      | 'size'
      | 'wrapperClassName'
      | 'inputClassName'
      | 'iconClassName'
      | 'data-force-hover'
      | 'data-force-focus'
    > {
  /** Label text displayed above the input. */
  label?: string
  /** Helper text displayed below the input. */
  hint?: ReactNode
  /** Error text displayed below the input (forces invalid styling when provided). */
  errorText?: ReactNode
  /** Hides the required asterisk from the label. */
  hideRequiredIndicator?: boolean
}

export function Input({
  size = 'md',
  placeholder,
  icon,
  label,
  hint,
  errorText,
  shortcut,
  unit,
  trailingAction,
  hideRequiredIndicator,
  className,
  ref,
  groupRef,
  iconClassName,
  inputClassName,
  wrapperClassName,
  isInvalid: isInvalidProp,
  type = 'text',
  'data-force-hover': forceHover,
  'data-force-focus': forceFocus,
  ...props
}: InputProps): ReactElement {
  const isInvalid = Boolean(isInvalidProp || errorText)
  const message = errorText ?? hint

  return (
    <TextField
      aria-label={!label ? placeholder : undefined}
      {...props}
      isInvalid={isInvalid}
      size={size}
      className={className}
    >
      {({ isRequired, isInvalid: fieldInvalid }) => (
        <>
          {label && (
            <Label isRequired={hideRequiredIndicator ? false : isRequired} isInvalid={fieldInvalid}>
              {label}
            </Label>
          )}

          <InputBase
            ref={ref}
            groupRef={groupRef}
            size={size}
            isInvalid={fieldInvalid}
            placeholder={placeholder}
            icon={icon}
            shortcut={shortcut}
            unit={unit}
            trailingAction={trailingAction}
            iconClassName={iconClassName}
            inputClassName={inputClassName}
            wrapperClassName={wrapperClassName}
            type={type}
            data-force-hover={forceHover}
            data-force-focus={forceFocus}
          />

          {message && (
            <HintText isInvalid={fieldInvalid} size={size === 'sm' ? 'sm' : 'md'}>
              {message}
            </HintText>
          )}
        </>
      )}
    </TextField>
  )
}

Input.displayName = 'Input'
