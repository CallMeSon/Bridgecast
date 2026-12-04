import { describe, expect, it } from 'vitest'
import { buttonVariants } from './button'

describe('buttonVariants', () => {
  it('supports every Bridgecast variant and size', () => {
    expect(buttonVariants({ variant: 'default' })).toContain('bg-primary')
    expect(buttonVariants({ variant: 'outline' })).toContain('bg-secondary')
    expect(buttonVariants({ variant: 'ghost' })).toContain('bg-transparent')
    expect(buttonVariants({ variant: 'destructive' })).toContain('bg-destructive')
    expect(buttonVariants({ variant: 'hold' })).toContain('transition-none')

    expect(buttonVariants({ size: 'sm' })).toContain('h-8')
    expect(buttonVariants({ size: 'default' })).toContain('h-9')
    expect(buttonVariants({ size: 'icon' })).toContain('size-9')
    expect(buttonVariants({ size: 'icon-sm' })).toContain('size-8')
    expect(buttonVariants({ size: 'transport' })).toContain('h-13')
    expect(buttonVariants({ size: 'transport-sm' })).toContain('h-10')
  })

  it('keeps aria-disabled interactive (no pointer-events-none) while styling disabled states', () => {
    const cls = buttonVariants({ variant: 'outline', size: 'sm' })
    expect(cls).toContain('aria-disabled:cursor-not-allowed')
    expect(cls).toContain('disabled:cursor-not-allowed')
    expect(cls).not.toContain('aria-disabled:pointer-events-none')
    expect(cls).not.toContain('disabled:pointer-events-none')
  })
})
