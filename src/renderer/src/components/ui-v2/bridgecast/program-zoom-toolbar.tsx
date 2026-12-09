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
  /** Optional accessible label. */
  ariaLabel?: string
  /** Optional extra classes on the minimap root. */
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
  /** Keep the toolbar at full emphasis (e.g. while hovered or showcased in gallery). */
  isEmphasized?: boolean
  /** Reveal at full opacity when an ancestor `.group/monitor` is hovered. */
  hoverGroup?: boolean
  /** Render the mini-map together as a monitor overlay pair (parent must be `relative`). */
  showMinimap?: boolean
  /** Optional `data-testid` on the toolbar root. */
  testId?: string
  /** Optional `data-testid` on the zoom scale readout. */
  scaleTestId?: string
  /** Accessible label for the reset zoom button. */
  resetAriaLabel?: string
  onZoomOut?: () => void
  onZoomIn?: () => void
  onFit?: () => void
  onPan?: (direction: PanDirection) => void
  /** Hold-to-pan press start (pointer or Enter/Space). */
  onPanStart?: (direction: PanDirection) => void
  /** Hold-to-pan press end (`tap=true` on normal release, `false` on cancel/blur). */
  onPanEnd?: (direction: PanDirection, tap: boolean) => void
  /** Optional extra classes on the toolbar root. */
  className?: string
}

const OVERLAY_BUTTON_CLASS =
  'size-7 rounded-sm p-0 text-white hover:bg-white/15 hover:text-white *:data-icon:size-4 *:data-icon:text-white hover:*:data-icon:text-white'

function ToolbarDivider(): ReactElement {
  return <span aria-hidden="true" className="my-1 w-px self-stretch bg-white/20" />
}

const PAN_ITEMS: readonly { dir: PanDirection; label: string; icon: typeof ArrowLeft }[] = [
  { dir: 'left', label: 'Pan left', icon: ArrowLeft },
  { dir: 'up', label: 'Pan up', icon: ArrowUp },
  { dir: 'down', label: 'Pan down', icon: ArrowDown },
  { dir: 'right', label: 'Pan right', icon: ArrowRight }
]

/**
 * Translucent bottom-right zoom toolbar overlay for the Program monitor.
 * Composed from ui-v2 `ButtonWithTooltip` and Untitled icons.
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
  isEmphasized = false,
  hoverGroup = false,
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

  const toolbar = (
    <div
      role="toolbar"
      aria-label="Program zoom"
      data-testid={testId}
      className={cx(
        'inline-flex items-center rounded-md p-0.5 transition duration-150 ease-out',
        isEmphasized
          ? 'bg-black/75 opacity-100 ring-1 ring-white/35 ring-inset'
          : cx(
              'bg-black/55 opacity-65 ring-1 ring-white/15 ring-inset hover:bg-black/75 hover:opacity-100 hover:ring-white/35 focus-within:bg-black/75 focus-within:opacity-100 focus-within:ring-white/35',
              hoverGroup &&
                'group-hover/monitor:bg-black/75 group-hover/monitor:opacity-100 group-hover/monitor:ring-white/35'
            ),
        className
      )}
    >
      <ButtonWithTooltip
        size="xs"
        color="tertiary"
        iconLeading={Minus}
        aria-label="Zoom out"
        tooltip="Zoom out"
        isDisabled={!canZoomOut}
        onPressStart={headerPressStart}
        onPress={headerPress(onZoomOut)}
        className={OVERLAY_BUTTON_CLASS}
      />
      <ToolbarDivider />
      <span
        aria-live="polite"
        data-testid={scaleTestId}
        className="inline-flex h-7 min-w-9 items-center justify-center px-1 text-xs font-semibold text-white tabular-nums select-none"
      >
        {label}
      </span>
      <ToolbarDivider />
      <ButtonWithTooltip
        size="xs"
        color="tertiary"
        iconLeading={Plus}
        aria-label="Zoom in"
        tooltip="Zoom in"
        isDisabled={!canZoomIn}
        onPressStart={headerPressStart}
        onPress={headerPress(onZoomIn)}
        className={OVERLAY_BUTTON_CLASS}
      />
      <ToolbarDivider />
      <ButtonWithTooltip
        size="xs"
        color="tertiary"
        iconLeading={RefreshCcw01}
        aria-label={resetAriaLabel}
        tooltip="Fit"
        isDisabled={!canReset}
        onPressStart={headerPressStart}
        onPress={headerPress(onFit)}
        className={OVERLAY_BUTTON_CLASS}
      />

      {zoomed && !disabled && (
        <>
          <ToolbarDivider />
          {PAN_ITEMS.map(({ dir, label: panLabel, icon }) => (
            <ButtonWithTooltip
              key={dir}
              size="xs"
              color="tertiary"
              iconLeading={icon}
              aria-label={panLabel}
              tooltip={`${panLabel} (hold to keep moving)`}
              isDisabled={disabled || panDisabled?.[dir]}
              onPress={onPanStart ? undefined : () => onPan?.(dir)}
              onPressStart={onPanStart ? () => onPanStart(dir) : undefined}
              onPressEnd={onPanEnd ? () => onPanEnd(dir, true) : undefined}
              onBlur={onPanEnd ? () => onPanEnd(dir, false) : undefined}
              className={OVERLAY_BUTTON_CLASS}
            />
          ))}
        </>
      )}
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
