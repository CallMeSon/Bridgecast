// Pure status -> badge specification map (DESIGN.md, "Status badges").
// Kept free of React/DOM imports so unit tests can verify it directly in Node.

export type BadgeColor = 'gray' | 'brand' | 'error' | 'warning' | 'success' | 'blue' | 'orange'
export type BadgeType = 'pill-color' | 'color' | 'modern'
export type BadgeSize = 'sm' | 'md' | 'lg'

export type StatusBadgeIconKey =
  | 'broadcast'
  | 'arrow-right'
  | 'eye'
  | 'snowflake'
  | 'eye-slash'
  | 'image'
  | 'check'
  | 'circle-notch'
  | 'warning'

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
  live: { label: 'LIVE', color: 'brand', icon: 'broadcast' },
  next: { label: 'NEXT', color: 'blue', icon: 'arrow-right' },
  preview: { label: 'PREVIEW', color: 'blue', icon: 'eye' },
  frozen: { label: 'FROZEN', color: 'blue', icon: 'snowflake' },
  black: { label: 'BLACK', color: 'gray', icon: 'eye-slash' },
  kv: { label: 'KV', color: 'gray', icon: 'image' },
  standby: { label: 'STANDBY', color: 'gray', icon: null },
  ready: { label: 'Ready', color: 'success', icon: 'check' },
  loading: { label: 'Loading', color: 'gray', icon: 'circle-notch', spin: true },
  importing: { label: 'Importing', color: 'gray', icon: 'circle-notch', spin: true },
  hold: { label: 'HOLD', color: 'warning', icon: 'warning' },
  error: { label: 'Error', color: 'error', icon: 'warning' }
} as const

export const STATUS_BADGE_KINDS = Object.keys(STATUS_BADGE_MAP) as readonly StatusBadgeKind[]

export function getStatusBadgeSpec(status: StatusBadgeKind): StatusBadgeSpec {
  return STATUS_BADGE_MAP[status]
}
