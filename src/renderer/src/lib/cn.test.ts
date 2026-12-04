import { describe, expect, it } from 'vitest'
import { cn } from './cn'

describe('cn', () => {
  it('joins truthy class names and drops falsy values', () => {
    const off: boolean = false
    expect(cn('a', off && 'b', null, undefined, 'c')).toBe('a c')
  })

  it('resolves conflicting Tailwind utilities in favour of the later class', () => {
    expect(cn('px-2 py-1 text-sm', 'px-4')).toBe('py-1 text-sm px-4')
    expect(cn('bg-primary text-primary-foreground', 'bg-secondary')).toBe(
      'text-primary-foreground bg-secondary'
    )
  })

  it('supports object and array inputs', () => {
    expect(cn(['flex', { hidden: false, 'items-center': true }])).toBe('flex items-center')
  })
})
