import { describe, expect, it } from 'vitest'
import { badgeVariants } from './badge'
import { alertVariants } from './alert'

describe('badgeVariants', () => {
  it('supports every Bridgecast status variant without transition-all', () => {
    for (const variant of [
      'default',
      'secondary',
      'outline',
      'live',
      'next',
      'frozen',
      'kv',
      'black',
      'standby'
    ] as const) {
      const cls = badgeVariants({ variant })
      expect(cls).not.toContain('transition')
    }

    expect(badgeVariants({ variant: 'live' })).toContain('bg-fill')
    expect(badgeVariants({ variant: 'frozen' })).toContain('text-tag-frozen')
    expect(badgeVariants({ variant: 'kv' })).toContain('bg-tag-kv')
    expect(badgeVariants({ variant: 'black' })).toContain('bg-foreground')
    expect(badgeVariants({ variant: 'next' })).toContain('border-signal')
    expect(badgeVariants({ variant: 'standby' })).toContain('border-border')
  })
})

describe('alertVariants', () => {
  it('supports default, banner, popover, and destructive variants', () => {
    expect(alertVariants({ variant: 'default' })).toContain('bg-secondary')
    expect(alertVariants({ variant: 'banner' })).toContain('border-l-4')
    expect(alertVariants({ variant: 'popover' })).toContain('border-signal')
    expect(alertVariants({ variant: 'destructive' })).toContain('text-destructive')
  })
})
