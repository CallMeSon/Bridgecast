import { X } from '@phosphor-icons/react'
import type { ComponentPropsWithoutRef, ReactElement, ReactNode } from 'react'
import type {
  DialogProps as AriaDialogProps,
  ModalOverlayProps as AriaModalOverlayProps
} from 'react-aria-components'
import {
  Dialog as AriaDialog,
  DialogTrigger as AriaDialogTrigger,
  Heading as AriaHeading,
  Modal as AriaModal,
  ModalOverlay as AriaModalOverlay
} from 'react-aria-components'
import { Button } from './button'
import { cx } from './cx'

export const DialogTrigger = AriaDialogTrigger

export type ModalSize = 'sm' | 'md' | 'lg'

const MODAL_SIZE_CLASSES: Record<ModalSize, string> = {
  sm: 'max-w-[400px]',
  md: 'max-w-[480px]',
  lg: 'max-w-[560px]'
}

export function ModalOverlay({ className, ...props }: AriaModalOverlayProps): ReactElement {
  return (
    <AriaModalOverlay
      {...props}
      className={(state) =>
        cx(
          'fixed inset-0 z-50 flex min-h-dvh w-full items-center justify-center bg-overlay/70 px-4 py-8 outline-none backdrop-blur-[6px] sm:px-8',
          typeof className === 'function' ? className(state) : className
        )
      }
    />
  )
}

export interface ModalProps extends AriaModalOverlayProps {
  /** Maximum dialog width: sm (400px, alert default), md (480px), lg (560px). */
  size?: ModalSize
}

export function Modal({ size = 'sm', className, ...props }: ModalProps): ReactElement {
  return (
    <AriaModal
      {...props}
      className={(state) =>
        cx(
          'w-full rounded-[16px] bg-bg-primary align-middle shadow-xl ring-1 ring-secondary_alt ring-inset outline-none',
          MODAL_SIZE_CLASSES[size],
          typeof className === 'function' ? className(state) : className
        )
      }
    />
  )
}

export function Dialog({ className, ...props }: AriaDialogProps): ReactElement {
  return (
    <AriaDialog
      {...props}
      className={cx(
        'relative flex max-h-[calc(100dvh-64px)] w-full flex-col gap-5 overflow-y-auto p-6 font-body outline-none',
        className
      )}
    />
  )
}

export interface ModalScrimProps extends ComponentPropsWithoutRef<'div'> {}

/**
 * Static inline scrim container used by the dev gallery to display modals open without portalling.
 */
export function ModalScrim({ className, ...props }: ModalScrimProps): ReactElement {
  return (
    <div
      {...props}
      className={cx(
        'relative flex items-center justify-center rounded-[12px] bg-overlay/70 p-8',
        className
      )}
    />
  )
}

export interface ModalPanelProps extends ComponentPropsWithoutRef<'div'> {
  /** Maximum dialog width: sm (400px), md (480px), lg (560px). */
  size?: ModalSize
}

/**
 * Static modal panel surface matching `Modal` + `Dialog` (used for inline gallery previews).
 */
export function ModalPanel({ size = 'sm', className, ...props }: ModalPanelProps): ReactElement {
  return (
    <div
      {...props}
      className={cx(
        'relative flex w-full flex-col gap-5 rounded-[16px] bg-bg-primary p-6 font-body shadow-xl ring-1 ring-secondary_alt ring-inset',
        MODAL_SIZE_CLASSES[size],
        className
      )}
    />
  )
}

export interface ModalHeaderProps {
  /** Optional leading FeaturedIcon or custom element. */
  icon?: ReactNode
  /** Dialog title (text-lg font-semibold per DESIGN.md). */
  title: ReactNode
  /** Optional supporting description below the title. */
  description?: ReactNode
  /** When provided, renders a top-right close (X) button. */
  onClose?: () => void
  /** Aria label for the close button. */
  closeLabel?: string
  /** Optional additional class names. */
  className?: string
}

export function ModalHeader({
  icon,
  title,
  description,
  onClose,
  closeLabel = 'Close',
  className
}: ModalHeaderProps): ReactElement {
  return (
    <div className={cx('flex items-start gap-4', className)}>
      {icon}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <AriaHeading slot="title" level={3} className="m-0 text-lg font-semibold text-primary">
          {title}
        </AriaHeading>
        {description && <p className="m-0 text-sm text-tertiary">{description}</p>}
      </div>
      {onClose && (
        <Button
          size="xs"
          color="tertiary"
          iconLeading={X}
          aria-label={closeLabel}
          onPress={onClose}
          className="-mt-1 -mr-1 shrink-0"
        />
      )}
    </div>
  )
}

export interface ModalFooterProps extends ComponentPropsWithoutRef<'div'> {
  /** `stretch` makes buttons fill equal widths (alert dialogs); `end` aligns them right. */
  align?: 'stretch' | 'end'
}

export function ModalFooter({
  align = 'stretch',
  className,
  ...props
}: ModalFooterProps): ReactElement {
  return (
    <div
      {...props}
      className={cx(
        'flex items-center gap-3',
        align === 'stretch' ? '[&>*]:flex-1' : 'justify-end',
        className
      )}
    />
  )
}
