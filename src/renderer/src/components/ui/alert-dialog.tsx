import * as React from 'react'
import { AlertDialog as AlertDialogPrimitive } from '@base-ui/react/alert-dialog'
import { cn } from '../../lib/cn'
import type { DialogCloseReason } from './dialog'
import { dialogLook } from './dialog-look'
import { useCloseOnWindowLeave, usePortalContainer } from './portal'

interface AlertDialogProps {
  open: boolean
  onOpenChange(open: boolean, reason: DialogCloseReason): void
  children: React.ReactNode
}

/**
 * A question that only its buttons and Escape answer (an outside click does not dismiss it).
 * Same window, scrim and look as `Dialog`.
 */
function AlertDialog({ open, onOpenChange, children }: AlertDialogProps): React.JSX.Element {
  useCloseOnWindowLeave(() => onOpenChange(false, 'window'))
  return (
    <AlertDialogPrimitive.Root
      open={open}
      onOpenChange={(o, d) =>
        onOpenChange(
          o,
          d.reason === 'escape-key' ? 'escape' : d.reason === 'close-press' ? 'close' : 'other'
        )
      }
    >
      {children}
    </AlertDialogPrimitive.Root>
  )
}

function AlertDialogContent({
  className,
  children,
  ...props
}: AlertDialogPrimitive.Popup.Props): React.JSX.Element {
  const container = usePortalContainer()
  return (
    <AlertDialogPrimitive.Portal container={container}>
      <AlertDialogPrimitive.Backdrop
        data-slot="alert-dialog-overlay"
        className={dialogLook.backdrop}
      />
      <AlertDialogPrimitive.Viewport
        data-slot="alert-dialog-viewport"
        className={dialogLook.viewport}
      >
        <AlertDialogPrimitive.Popup
          data-slot="alert-dialog-content"
          data-no-shortcuts=""
          className={cn(dialogLook.popup, className)}
          {...props}
        >
          {children}
        </AlertDialogPrimitive.Popup>
      </AlertDialogPrimitive.Viewport>
    </AlertDialogPrimitive.Portal>
  )
}

function AlertDialogTitle({
  className,
  ...props
}: AlertDialogPrimitive.Title.Props): React.JSX.Element {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn('flex-1 font-semibold', className)}
      {...props}
    />
  )
}

export { AlertDialog, AlertDialogContent, AlertDialogTitle }
