import { describe, expect, it } from 'vitest'
import {
  STATUS_BADGE_KINDS,
  STATUS_BADGE_MAP,
  getStatusBadgeSpec,
  type StatusBadgeKind
} from './badge-status'

describe('STATUS_BADGE_MAP', () => {
  it('maps every canonical DESIGN.md status to its colour, label, and Untitled icon/dot', () => {
    expect(getStatusBadgeSpec('live')).toEqual({
      label: 'LIVE',
      color: 'brand',
      icon: 'dot'
    })
    expect(getStatusBadgeSpec('next')).toEqual({
      label: 'NEXT',
      color: 'blue',
      icon: 'arrow-right'
    })
    expect(getStatusBadgeSpec('preview')).toEqual({
      label: 'PREVIEW',
      color: 'blue',
      icon: 'eye'
    })
    expect(getStatusBadgeSpec('frozen')).toEqual({
      label: 'FROZEN',
      color: 'blue',
      icon: 'snowflake'
    })
    expect(getStatusBadgeSpec('black')).toEqual({
      label: 'BLACK',
      color: 'gray',
      icon: 'eye-off'
    })
    expect(getStatusBadgeSpec('kv')).toEqual({
      label: 'KV',
      color: 'gray',
      icon: 'image'
    })
    expect(getStatusBadgeSpec('standby')).toEqual({
      label: 'STANDBY',
      color: 'gray',
      icon: null
    })
    expect(getStatusBadgeSpec('ready')).toEqual({
      label: 'Ready',
      color: 'success',
      icon: 'check'
    })
    expect(getStatusBadgeSpec('loading')).toEqual({
      label: 'Loading',
      color: 'gray',
      icon: 'loading',
      spin: true
    })
    expect(getStatusBadgeSpec('importing')).toEqual({
      label: 'Importing',
      color: 'gray',
      icon: 'loading',
      spin: true
    })
    expect(getStatusBadgeSpec('hold')).toEqual({
      label: 'HOLD',
      color: 'warning',
      icon: 'alert-triangle'
    })
    expect(getStatusBadgeSpec('error')).toEqual({
      label: 'Error',
      color: 'error',
      icon: 'alert-triangle'
    })
  })

  it('covers all 12 status kinds without missing entries', () => {
    const expected: StatusBadgeKind[] = [
      'live',
      'next',
      'preview',
      'frozen',
      'black',
      'kv',
      'standby',
      'ready',
      'loading',
      'importing',
      'hold',
      'error'
    ]
    expect(STATUS_BADGE_KINDS).toEqual(expected)
    expect(Object.keys(STATUS_BADGE_MAP)).toHaveLength(12)
  })
})
