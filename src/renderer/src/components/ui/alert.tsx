import type * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '../../lib/cn'

const alertVariants = cva('group/alert text-left text-xs text-foreground', {
  variants: {
    variant: {
      default:
        'flex items-start gap-2.5 rounded-[var(--r)] border border-border bg-secondary px-3 py-2 font-semibold',
      banner:
        'mx-4 mt-2 flex flex-none items-start gap-3 rounded-[var(--r)] border border-border border-l-4 border-l-foreground bg-accent p-3 [&.hold-warning]:border-l-[6px]',
      popover:
        'absolute top-[calc(100%+8px)] right-2 z-20 flex w-[min(420px,calc(100vw-16px))] flex-wrap items-start gap-x-3 gap-y-2 rounded-[var(--r-lg)] border border-signal bg-card px-3 pt-3 pb-3.5 shadow-[var(--pop-shadow)]',
      destructive:
        'flex items-start gap-2.5 rounded-[var(--r)] border border-destructive/40 bg-card px-3 py-2 text-destructive'
    }
  },
  defaultVariants: {
    variant: 'default'
  }
})

function Alert({
  className,
  variant = 'default',
  role = 'alert',
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof alertVariants>): React.JSX.Element {
  return (
    <div
      data-slot="alert"
      data-variant={variant}
      role={role}
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  )
}

function AlertTitle({ className, ...props }: React.ComponentProps<'div'>): React.JSX.Element {
  return <div data-slot="alert-title" className={cn('font-semibold', className)} {...props} />
}

function AlertDescription({ className, ...props }: React.ComponentProps<'div'>): React.JSX.Element {
  return (
    <div
      data-slot="alert-description"
      className={cn('text-xs leading-snug text-muted-foreground', className)}
      {...props}
    />
  )
}

function AlertAction({ className, ...props }: React.ComponentProps<'div'>): React.JSX.Element {
  return (
    <div
      data-slot="alert-action"
      className={cn('flex flex-none items-center gap-2', className)}
      {...props}
    />
  )
}

// eslint-disable-next-line react-refresh/only-export-components -- shadcn UI module exports variants alongside the component
export { Alert, AlertTitle, AlertDescription, AlertAction, alertVariants }
