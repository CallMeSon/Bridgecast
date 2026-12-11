import type { ReactElement } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Minus, Plus, RefreshCcw01 } from '../../icons'
import { ButtonWithTooltip } from '../button-with-tooltip'
import { cx } from '../cx'
import { headerPress, headerPressStart } from './header-press'
import {
  DEFAULT_MAX_ZOOM,
  DEFAULT_MIN_ZOOM,
  formatZoomLabel,
  viewportRectFromZoom,
  viewportRectToPercentStyle,
  type ZoomLabelFormat,
  type ZoomViewportRect
} from './program-zoom'

export type PanDirection = 'left' | 'up' | 'down' | 'right'

export interface ProgramZoomMinimapProps {
  /** Normalized visible viewport rectangle in [0, 1] coordinates. */
  viewportRect: ZoomViewportRect
  ariaLabel?: string
  className?: string
}

/**
 * Top-left mini-map overlay for the Program monitor, shown only while zoomed.
 * Displays the clamped visible viewport rectangle over the 16:9 slide area.
 */
export function ProgramZoomMinimap({
  viewportRect,
  ariaLabel = 'Visible area',
  className
}: ProgramZoomMinimapProps): ReactElement {
  const rectStyle = viewportRectToPercentStyle(viewportRect)

  return (
    <div
      role="img"
      aria-label={ariaLabel}
      className={cx(
        'pointer-events-none relative aspect-video w-24 overflow-hidden rounded-sm bg-black/55 ring-1 ring-white/35 ring-inset',
        className
      )}
    >
      <span
        aria-hidden="true"
        style={rectStyle}
        className="absolute rounded-xs bg-white/20 ring-2 ring-white ring-inset"
      />
    </div>
  )
}

export interface ProgramZoomToolbarProps {
  /** Current zoom level (e.g. 1, 1.5, 2). */
  level: number
  /** Whether the preview is currently zoomed in (reveals pan buttons and optional mini-map). */
  zoomed?: boolean
  /** Disable every control in the toolbar (e.g. standby, KV, or black). */
  disabled?: boolean
  /** Per-direction disabled flags for pan arrows (at canvas edges). */
  panDisabled?: Partial<Record<PanDirection, boolean>>
  /** Normalized visible viewport rect for the mini-map (defaults to centered rect for `level`). */
  viewportRect?: ZoomViewportRect
  /** Label format: `'multiplier'` (`1×`, `2×`) or `'percent'` (`100%`, `200%`). */
  labelFormat?: ZoomLabelFormat
  /** Minimum zoom level (disables Zoom out when `level <= minLevel`). */
  minLevel?: number
  /** Maximum zoom level (disables Zoom in when `level >= maxLevel`). */
  maxLevel?: number
  /** Render the mini-map together as a monitor overlay pair (parent must be `relative`). */
  showMinimap?: boolean
  testId?: string
  scaleTestId?: string
  resetAriaLabel?: string
  onZoomOut?: () => void
  onZoomIn?: () => void
  onFit?: () => void
  onPan?: (direction: PanDirection) => void
  /** Hold-to-pan press start (pointer or Enter/Space). */
  onPanStart?: (direction: PanDirection) => void
  /** Hold-to-pan press end (`tap=true` on normal release, `false` on cancel/blur). */
  onPanEnd?: (direction: PanDirection, tap: boolean) => void
  className?: string
}

const PAN_ITEMS: readonly { dir: PanDirection; label: string; icon: typeof ArrowLeft }[] = [
  { dir: 'left', label: 'Pan left', icon: ArrowLeft },
  { dir: 'up', label: 'Pan up', icon: ArrowUp },
  { dir: 'down', label: 'Pan down', icon: ArrowDown },
  { dir: 'right', label: 'Pan right', icon: ArrowRight }
]

/** Joined cells of the Untitled button group: one outer radius, squared inside, 1px overlap. */
function cellClass(i: number, n: number): string {
  return cx(
    'focus-visible:z-10',
    i > 0 && '-ml-px',
    i === 0
      ? 'rounded-l-lg rounded-r-none'
      : i === n - 1
        ? 'rounded-l-none rounded-r-lg'
        : 'rounded-none'
  )
}

/**
 * Zoom button group for the Program status row (never over the picture). Joined secondary
 * buttons in the look of `base/button-group`: Zoom out, level, Zoom in, Reset, then the pan
 * arrows while zoomed. Plain buttons, not toggles: every item is an action.
 */
export function ProgramZoomToolbar({
  level,
  zoomed = level > DEFAULT_MIN_ZOOM,
  disabled = false,
  panDisabled,
  viewportRect,
  labelFormat = 'multiplier',
  minLevel = DEFAULT_MIN_ZOOM,
  maxLevel = DEFAULT_MAX_ZOOM,
  showMinimap = false,
  testId,
  scaleTestId,
  resetAriaLabel = 'Reset zoom',
  onZoomOut,
  onZoomIn,
  onFit,
  onPan,
  onPanStart,
  onPanEnd,
  className
}: ProgramZoomToolbarProps): ReactElement {
  const canZoomOut = !disabled && level > minLevel
  const canZoomIn = !disabled && level < maxLevel
  const canReset = !disabled && zoomed
  const label = formatZoomLabel(level, labelFormat)
  const resolvedRect = viewportRect ?? viewportRectFromZoom(level)
  const pan = zoomed && !disabled
  const n = 4 + (pan ? PAN_ITEMS.length : 0)

  const toolbar = (
    <div
      role="toolbar"
      aria-label="Program zoom"
      data-testid={testId}
      className={cx('inline-flex flex-none items-center', className)}
    >
      <ButtonWithTooltip
        size="xs"
        color="secondary"
        iconLeading={Minus}
        aria-label="Zoom out"
        tooltip="Zoom out"
        isDisabled={!canZoomOut}
        onPressStart={headerPressStart}
        onPress={headerPress(onZoomOut)}
        className={cellClass(0, n)}
      />
      <span
        aria-live="polite"
        data-testid={scaleTestId}
        className={cx(
          'inline-flex h-8 min-w-12 items-center justify-center bg-bg-primary px-2 text-xs font-semibold text-secondary tabular-nums ring-1 ring-primary select-none ring-inset',
          disabled && 'opacity-50',
          cellClass(1, n)
        )}
      >
        {label}
      </span>
      <ButtonWithTooltip
        size="xs"
        color="secondary"
        iconLeading={Plus}
        aria-label="Zoom in"
        tooltip="Zoom in"
        isDisabled={!canZoomIn}
        onPressStart={headerPressStart}
        onPress={headerPress(onZoomIn)}
        className={cellClass(2, n)}
      />
      <ButtonWithTooltip
        size="xs"
        color="secondary"
        iconLeading={RefreshCcw01}
        aria-label={resetAriaLabel}
        tooltip="Fit"
        isDisabled={!canReset}
        onPressStart={headerPressStart}
        onPress={headerPress(onFit)}
        className={cellClass(3, n)}
      />
      {pan &&
        PAN_ITEMS.map(({ dir, label: panLabel, icon }, i) => (
          <ButtonWithTooltip
            key={dir}
            size="xs"
            color="secondary"
            iconLeading={icon}
            aria-label={panLabel}
            tooltip={`${panLabel} (hold to keep moving)`}
            isDisabled={panDisabled?.[dir]}
            onPress={onPanStart ? undefined : () => onPan?.(dir)}
            onPressStart={onPanStart ? () => onPanStart(dir) : undefined}
            onPressEnd={onPanEnd ? () => onPanEnd(dir, true) : undefined}
            onBlur={onPanEnd ? () => onPanEnd(dir, false) : undefined}
            className={cellClass(4 + i, n)}
          />
        ))}
    </div>
  )

  if (!showMinimap) {
    return toolbar
  }

  return (
    <>
      {zoomed && !disabled && (
        <ProgramZoomMinimap viewportRect={resolvedRect} className="absolute top-2 left-2 z-10" />
      )}
      <div className="absolute right-2 bottom-2 z-10">{toolbar}</div>
    </>
  )
}
