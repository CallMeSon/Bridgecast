import type * as React from 'react'
import { Button as ButtonPrimitive } from '@base-ui/react/button'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '../../lib/cn'

const buttonVariants = cva(
  [
    'group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding',
    'text-sm font-medium whitespace-nowrap transition-colors duration-120 motion-reduce:transition-none [:root[data-reduce-motion]_&]:transition-none',
    'outline-none select-none cursor-pointer',
    'in-[:root:not([data-input=mouse])]:focus-visible:border-ring in-[:root:not([data-input=mouse])]:focus-visible:ring-3 in-[:root:not([data-input=mouse])]:focus-visible:ring-ring/50',
    'disabled:cursor-not-allowed disabled:border-[var(--line)] disabled:bg-transparent disabled:text-[var(--text-3)]',
    'aria-disabled:cursor-not-allowed aria-disabled:border-[var(--line)] aria-disabled:bg-transparent aria-disabled:text-[var(--text-3)]',
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_kbd]:ml-1"
  ].join(' '),
  {
    variants: {
      variant: {
        default:
          'border-[var(--accent-edge)] bg-primary text-primary-foreground not-disabled:not-aria-disabled:hover:brightness-[1.08] [&_kbd]:border-on-accent/55 [&_kbd]:bg-transparent [&_kbd]:text-on-accent',
        outline:
          'border-border bg-secondary text-foreground not-disabled:not-aria-disabled:hover:border-input not-disabled:not-aria-disabled:hover:bg-accent not-disabled:not-aria-disabled:active:bg-border aria-expanded:border-input aria-expanded:bg-accent aria-pressed:border-foreground',
        ghost:
          'border-transparent bg-transparent text-muted-foreground not-disabled:not-aria-disabled:hover:bg-secondary not-disabled:not-aria-disabled:hover:text-foreground not-disabled:not-aria-disabled:active:bg-accent aria-expanded:bg-secondary aria-expanded:text-foreground',
        destructive:
          'border-destructive bg-destructive text-alert-ink transition-none not-disabled:not-aria-disabled:hover:border-alert-hi not-disabled:not-aria-disabled:hover:bg-alert-hi',
        hold: 'border-input bg-secondary font-semibold text-foreground transition-none not-disabled:not-aria-disabled:hover:bg-accent not-disabled:not-aria-disabled:active:bg-border not-disabled:not-aria-disabled:aria-pressed:border-signal not-disabled:not-aria-disabled:aria-pressed:bg-soft not-disabled:not-aria-disabled:aria-pressed:text-ink not-disabled:not-aria-disabled:aria-pressed:hover:bg-[var(--accent-soft-hi)] not-disabled:not-aria-disabled:aria-pressed:[&_kbd]:border-signal not-disabled:not-aria-disabled:aria-pressed:[&_kbd]:text-ink disabled:aria-pressed:bg-secondary'
      },
      size: {
        default:
          'h-9 gap-1.5 px-2.5 in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        sm: 'h-8 gap-1 rounded-[min(var(--radius-md),10px)] px-2.5 in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5',
        icon: 'size-9 p-0',
        'icon-sm':
          'size-8 p-0 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-md',
        transport:
          'h-13 gap-2 px-4 font-semibold in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3',
        'transport-sm': 'h-10 gap-1.5 px-3 font-semibold'
      }
    },
    defaultVariants: {
      variant: 'default',
      size: 'default'
    }
  }
)

function Button({
  className,
  variant = 'default',
  size = 'default',
  type = 'button',
  ...props
}: React.ComponentProps<typeof ButtonPrimitive> &
  VariantProps<typeof buttonVariants>): React.JSX.Element {
  return (
    <ButtonPrimitive
      data-slot="button"
      data-variant={variant}
      data-size={size}
      type={type}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

// eslint-disable-next-line react-refresh/only-export-components -- shadcn UI module exports variants alongside the component
export { Button, buttonVariants }
