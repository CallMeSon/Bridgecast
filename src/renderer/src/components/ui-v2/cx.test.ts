import { describe, expect, it } from 'vitest'
import { cx, sortCx } from './cx'

describe('cx', () => {
  it('joins truthy class strings with single spaces', () => {
    expect(cx('a', 'b', 'c')).toBe('a b c')
  })

  it('skips falsy and whitespace-only values', () => {
    expect(cx('a', false, null, undefined, '', '   ', 'b')).toBe('a b')
  })

  it('trims leading and trailing whitespace around tokens', () => {
    expect(cx('  foo  ', ' bar ')).toBe('foo bar')
  })

  it('returns an empty string when nothing is truthy', () => {
    expect(cx(false, null, undefined, '')).toBe('')
  })
})

describe('sortCx', () => {
  it('returns the exact object passed in', () => {
    const map = { root: 'flex', icon: 'size-5' }
    expect(sortCx(map)).toBe(map)
  })
})
