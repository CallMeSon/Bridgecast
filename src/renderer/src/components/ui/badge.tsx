import type * as React from 'react'
import { mergeProps } from '@base-ui/react/merge-props'
import { useRender } from '@base-ui/react/use-render'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '../../lib/cn'

const badgeVariants = cva(
  [
    'group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden',
    'rounded-4xl border border-transparent px-2 py-0.5 text-xs font-semibold tracking-[0.04em] whitespace-nowrap select-none',
    'data-[icon-only]:w-5 data-[icon-only]:p-0',
    'in-[.ptitle,.otab]:data-[icon-only]:w-auto in-[.ptitle]:data-[icon-only]:[&>svg]:size-[18px]',
    "[&>svg]:pointer-events-none [&>svg]:shrink-0 [&>svg:not([class*='size-'])]:size-3"
  ].join(' '),
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground',
        secondary: 'bg-secondary text-secondary-foreground',
        outline: 'border-border text-foreground',
        live: 'border-[var(--accent-edge)] bg-fill text-on-accent in-[.ptitle,.otab]:data-[icon-only]:border-transparent in-[.ptitle,.otab]:data-[icon-only]:bg-transparent in-[.ptitle,.otab]:data-[icon-only]:text-ink in-[.prepare-banner[data-state=live]]:border-on-accent in-[.prepare-banner[data-state=live]]:bg-transparent in-[.prepare-banner[data-state=live]]:text-on-accent',
        next: 'border-signal text-ink in-[.th]:bg-card',
        frozen:
          'border-tag-frozen text-tag-frozen in-[.ptitle,.otab]:data-[icon-only]:border-transparent in-[.ptitle,.otab]:data-[icon-only]:bg-transparent',
        kv: 'bg-tag-kv text-on-tag-kv in-[.ptitle,.otab]:data-[icon-only]:border-transparent in-[.ptitle,.otab]:data-[icon-only]:bg-transparent in-[.ptitle,.otab]:data-[icon-only]:text-tag-kv',
        black:
          'bg-foreground text-card in-[.ptitle,.otab]:data-[icon-only]:border-transparent in-[.ptitle,.otab]:data-[icon-only]:bg-transparent in-[.ptitle,.otab]:data-[icon-only]:text-foreground',
        standby: 'border-border text-text-2'
      }
    },
    defaultVariants: {
      variant: 'default'
    }
  }
)

function Badge({
  className,
  variant = 'default',
  render,
  ...props
}: useRender.ComponentProps<'span'> & VariantProps<typeof badgeVariants>): React.JSX.Element {
  return useRender({
    defaultTagName: 'span',
    props: mergeProps<'span'>(
      {
        className: cn(badgeVariants({ variant }), className)
      },
      props
    ),
    render,
    state: {
      slot: 'badge',
      variant
    }
  })
}

// eslint-disable-next-line react-refresh/only-export-components -- shadcn UI module exports variants alongside the component
export { Badge, badgeVariants }
