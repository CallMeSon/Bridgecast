import type { ReactElement } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Minus, Plus, RefreshCcw01 } from '../../icons'
import { ButtonWithTooltip } from '../button-with-tooltip'
import { cx } from '../cx'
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
  /** Render the mini-map together as a monitor overlay pair (parent must be `relative`). */
  showMinimap?: boolean
  onZoomOut?: () => void
  onZoomIn?: () => void
  onFit?: () => void
  onPan?: (direction: PanDirection) => void
  /** Optional extra classes on the toolbar root. */
  className?: string
}

const OVERLAY_BUTTON_CLASS =
  'size-7 rounded-sm p-0 text-white hover:bg-white/15 hover:text-white *:data-icon:size-4 *:data-icon:text-white hover:*:data-icon:text-white'

function ToolbarDivider(): ReactElement {
  return <span aria-hidden="true" className="my-1 w-px self-stretch bg-white/20" />
}

/**
 * Translucent bottom-right zoom toolbar overlay for the Program monitor.
 * Composed from ui-v2 `ButtonWithTooltip` and Untitled icons.
 */
export function ProgramZoomToolbar({
  level,
  zoomed = level > DEFAULT_MIN_ZOOM,
  viewportRect,
  labelFormat = 'multiplier',
  minLevel = DEFAULT_MIN_ZOOM,
  maxLevel = DEFAULT_MAX_ZOOM,
  isEmphasized = false,
  showMinimap = false,
  onZoomOut,
  onZoomIn,
  onFit,
  onPan,
  className
}: ProgramZoomToolbarProps): ReactElement {
  const canZoomOut = level > minLevel
  const canZoomIn = level < maxLevel
  const label = formatZoomLabel(level, labelFormat)
  const resolvedRect = viewportRect ?? viewportRectFromZoom(level)

  const toolbar = (
    <div
      role="toolbar"
      aria-label="Program zoom"
      className={cx(
        'inline-flex items-center rounded-md p-0.5 transition duration-150 ease-out',
        isEmphasized
          ? 'bg-black/75 opacity-100 ring-1 ring-white/35 ring-inset'
          : 'bg-black/55 opacity-65 ring-1 ring-white/15 ring-inset hover:bg-black/75 hover:opacity-100 hover:ring-white/35 focus-within:bg-black/75 focus-within:opacity-100 focus-within:ring-white/35',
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
        onPress={onZoomOut}
        className={OVERLAY_BUTTON_CLASS}
      />
      <ToolbarDivider />
      <span
        aria-live="polite"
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
        onPress={onZoomIn}
        className={OVERLAY_BUTTON_CLASS}
      />
      <ToolbarDivider />
      <ButtonWithTooltip
        size="xs"
        color="tertiary"
        iconLeading={RefreshCcw01}
        aria-label="Reset zoom to fit"
        tooltip="Fit"
        isDisabled={!zoomed}
        onPress={onFit}
        className={OVERLAY_BUTTON_CLASS}
      />

      {zoomed && (
        <>
          <ToolbarDivider />
          <ButtonWithTooltip
            size="xs"
            color="tertiary"
            iconLeading={ArrowLeft}
            aria-label="Pan left"
            tooltip="Pan left"
            onPress={() => onPan?.('left')}
            className={OVERLAY_BUTTON_CLASS}
          />
          <ButtonWithTooltip
            size="xs"
            color="tertiary"
            iconLeading={ArrowUp}
            aria-label="Pan up"
            tooltip="Pan up"
            onPress={() => onPan?.('up')}
            className={OVERLAY_BUTTON_CLASS}
          />
          <ButtonWithTooltip
            size="xs"
            color="tertiary"
            iconLeading={ArrowDown}
            aria-label="Pan down"
            tooltip="Pan down"
            onPress={() => onPan?.('down')}
            className={OVERLAY_BUTTON_CLASS}
          />
          <ButtonWithTooltip
            size="xs"
            color="tertiary"
            iconLeading={ArrowRight}
            aria-label="Pan right"
            tooltip="Pan right"
            onPress={() => onPan?.('right')}
            className={OVERLAY_BUTTON_CLASS}
          />
        </>
      )}
    </div>
  )

  if (!showMinimap) {
    return toolbar
  }

  return (
    <>
      {zoomed && (
        <ProgramZoomMinimap viewportRect={resolvedRect} className="absolute top-2 left-2 z-10" />
      )}
      <div className="absolute right-2 bottom-2 z-10">{toolbar}</div>
    </>
  )
}
