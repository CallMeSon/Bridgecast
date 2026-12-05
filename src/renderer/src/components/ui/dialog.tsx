import * as React from 'react'
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { AlertDialog as AlertDialogPrimitive } from '@base-ui/react/alert-dialog'
import { cn } from '../../lib/cn'
import { dialogLook } from './dialog-look'
import { useCloseOnWindowLeave, usePortalContainer } from './portal'

/** Why a dialog asks to close: `window` is its window going away (pop-out closed or docked back). */
export type DialogCloseReason = 'escape' | 'close' | 'outside' | 'window' | 'other'

function reasonOf(r: string): DialogCloseReason {
  if (r === 'escape-key') return 'escape'
  if (r === 'close-press') return 'close'
  if (r === 'outside-press') return 'outside'
  return 'other'
}

interface DialogProps {
  open: boolean
  /** Only ever asks to close (`open` is false): every dialog here is opened by its owner. */
  onOpenChange(open: boolean, reason: DialogCloseReason): void
  /** A question that needs an answer: role alertdialog, and a click outside does not close it. */
  alert?: boolean
  children: React.ReactNode
}

const AlertContext = React.createContext(false)

/** A modal dialog in the window of the panel that renders it (see `PortalContainer`). */
function Dialog({ open, onOpenChange, alert = false, children }: DialogProps): React.JSX.Element {
  useCloseOnWindowLeave(() => onOpenChange(false, 'window'))
  const Root = alert ? AlertDialogPrimitive.Root : DialogPrimitive.Root
  return (
    <AlertContext.Provider value={alert}>
      <Root open={open} onOpenChange={(o, d) => onOpenChange(o, reasonOf(d.reason))}>
        {children}
      </Root>
    </AlertContext.Provider>
  )
}

interface DialogContentProps extends DialogPrimitive.Popup.Props {
  /** `lg`: 560 px, no padding of its own (the Settings head and body carry theirs). */
  size?: 'default' | 'lg'
  /** Props of the full-window grid around the box (drag and drop, keys kept out of a parent). */
  viewportProps?: React.ComponentProps<'div'>
}

/** Scrim, grid and box in a portal; the box traps Tab and owns the keys (`data-no-shortcuts`). */
function DialogContent({
  size = 'default',
  className,
  viewportProps,
  children,
  ...props
}: DialogContentProps): React.JSX.Element {
  const container = usePortalContainer()
  const alert = React.useContext(AlertContext)
  const Primitive = alert ? AlertDialogPrimitive : DialogPrimitive
  return (
    <Primitive.Portal container={container}>
      <Primitive.Backdrop data-slot="dialog-overlay" className={dialogLook.backdrop} />
      <Primitive.Viewport
        data-slot="dialog-viewport"
        {...viewportProps}
        className={dialogLook.viewport}
      >
        <Primitive.Popup
          data-slot="dialog-content"
          data-no-shortcuts=""
          className={cn(dialogLook.popup, size === 'lg' && dialogLook.popupLg, className)}
          {...props}
        >
          {children}
        </Primitive.Popup>
      </Primitive.Viewport>
    </Primitive.Portal>
  )
}

/** Names the dialog (`aria-labelledby` is wired by Base UI). */
function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props): React.JSX.Element {
  const alert = React.useContext(AlertContext)
  const Title = alert ? AlertDialogPrimitive.Title : DialogPrimitive.Title
  return (
    <Title data-slot="dialog-title" className={cn('flex-1 font-semibold', className)} {...props} />
  )
}

/** The text under the title (`aria-describedby` is wired by Base UI). */
function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props): React.JSX.Element {
  const alert = React.useContext(AlertContext)
  const Description = alert ? AlertDialogPrimitive.Description : DialogPrimitive.Description
  return (
    <Description
      data-slot="dialog-description"
      className={cn('m-0 text-sm text-[var(--text-2)]', className)}
      {...props}
    />
  )
}

export { Dialog, DialogContent, DialogTitle, DialogDescription }
