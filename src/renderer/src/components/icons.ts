// Icon sizing and default weight constants for Phosphor (@phosphor-icons/react), per DESIGN.md.

export const ICON_WEIGHT = 'regular' as const
export const ICON_WEIGHT_ACTIVE = 'fill' as const

export const ICON_SIZE = {
  /** Small status badges (12 px). */
  badge: 12,
  /** Medium status badges (14 px). */
  badgeMd: 14,
  /** Dock tab close button (12 px). */
  tabClose: 12,
  /** Dense rows in lists and tables (16 px). */
  dense: 16,
  /** Extra-small buttons (16 px). */
  xsButton: 16,
  /** Dock and navigation tabs (16 px). */
  tab: 16,
  /** Menu and select rows (16 px). */
  menuRow: 16,
  /** Standard buttons (20 px). */
  button: 20,
  /** Component gallery specimens (24 px). */
  gallery: 24
} as const

export type IconSizeRole = keyof typeof ICON_SIZE
