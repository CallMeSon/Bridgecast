// Pure status -> badge specification map (DESIGN.md, "Status badges").
// Kept free of React/DOM imports so unit tests can verify it directly in Node.

import type { BadgeColors, BadgeTypes, Sizes } from './base/badges/badge-types'

export type BadgeColor = Extract<
  BadgeColors,
  'gray' | 'brand' | 'error' | 'warning' | 'success' | 'blue' | 'orange'
>
export type BadgeType = BadgeTypes
export type BadgeSize = Sizes

export type StatusBadgeIconKey =
  | 'dot'
  | 'arrow-right'
  | 'eye'
  | 'snowflake'
  | 'eye-off'
  | 'image'
  | 'check'
  | 'loading'
  | 'alert-triangle'

export type StatusBadgeKind =
  | 'live'
  | 'next'
  | 'preview'
  | 'frozen'
  | 'black'
  | 'kv'
  | 'standby'
  | 'ready'
  | 'loading'
  | 'importing'
  | 'hold'
  | 'error'

export interface StatusBadgeSpec {
  readonly label: string
  readonly color: BadgeColor
  readonly icon: StatusBadgeIconKey | null
  readonly spin?: boolean
}

export const STATUS_BADGE_MAP: Readonly<Record<StatusBadgeKind, StatusBadgeSpec>> = {
  live: { label: 'LIVE', color: 'brand', icon: 'dot' },
  next: { label: 'NEXT', color: 'blue', icon: 'arrow-right' },
  preview: { label: 'PREVIEW', color: 'blue', icon: 'eye' },
  frozen: { label: 'FROZEN', color: 'blue', icon: 'snowflake' },
  black: { label: 'BLACK', color: 'gray', icon: 'eye-off' },
  kv: { label: 'KV', color: 'gray', icon: 'image' },
  standby: { label: 'STANDBY', color: 'gray', icon: null },
  ready: { label: 'Ready', color: 'success', icon: 'check' },
  loading: { label: 'Loading', color: 'gray', icon: 'loading', spin: true },
  importing: { label: 'Importing', color: 'gray', icon: 'loading', spin: true },
  hold: { label: 'HOLD', color: 'warning', icon: 'alert-triangle' },
  error: { label: 'Error', color: 'error', icon: 'alert-triangle' }
} as const

export const STATUS_BADGE_KINDS = Object.keys(STATUS_BADGE_MAP) as readonly StatusBadgeKind[]

export function getStatusBadgeSpec(status: StatusBadgeKind): StatusBadgeSpec {
  return STATUS_BADGE_MAP[status]
}
