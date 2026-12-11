import type { ComponentType, SVGProps } from 'react'
import { RemoteControl } from './remote-control'

export { RemoteControl }

/**
 * Custom Bridgecast icons in Untitled UI style.
 *
 * Rules (per DESIGN.md and the UI v2 plan):
 * - Only add a custom icon when `@untitledui/icons` (free set) has no suitable match.
 * - One file per icon in `src/renderer/src/components/icons/custom/`, re-exported here.
 * - SVG geometry: `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`,
 *   `strokeWidth={2}`, `strokeLinecap="round"`, `strokeLinejoin="round"`.
 * - Component API: `size` (default `24`), `color`, `className`, `aria-hidden`
 *   (compatible with `@untitledui/icons` `FC<SVGProps<SVGSVGElement> & { color?: string; size?: number }>`).
 * - Every custom icon must be listed in `CUSTOM_ICONS` below with its nearest Untitled
 *   neighbour so the dev gallery renders them side by side at 16 / 20 / 24 px (light & dark)
 *   for owner approval.
 */

export interface CustomIconProps extends SVGProps<SVGSVGElement> {
  color?: string
  size?: number
}

export type CustomIconComponent = ComponentType<CustomIconProps>

export interface CustomIconEntry {
  name: string
  component: CustomIconComponent
  nearestUntitled: string
}

export const CUSTOM_ICONS: readonly CustomIconEntry[] = [
  { name: 'RemoteControl', component: RemoteControl, nearestUntitled: 'Tv01' }
]
