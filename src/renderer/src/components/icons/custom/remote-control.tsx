import type { CustomIconProps } from './index'

/** Clicker remote. The free Untitled set has no remote control. */
export function RemoteControl({ size = 24, color, ...props }: CustomIconProps): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color ?? 'currentColor'}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <rect x="7" y="2" width="10" height="20" rx="3" />
      <circle cx="12" cy="7" r="1.5" />
      <path d="M10.5 12h.01M13.5 12h.01M10.5 16h.01M13.5 16h.01" />
    </svg>
  )
}
