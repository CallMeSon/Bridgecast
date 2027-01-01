import type { FC, ReactElement, ReactNode, MouseEventHandler } from 'react'
import type { PressEvent } from 'react-aria-components'
import { Maximize01, Monitor01, Power01, Signal02, VolumeMax, VolumeX, Wifi } from '../../icons'
import { RemoteControl } from '../../icons/custom'
import { Button } from '../base/buttons/button'
import { ButtonWithTooltip } from '../button-with-tooltip'
import { cx } from '../cx'
import { headerPress, headerPressStart } from './header-press'

export type HeaderChipStatus = 'on' | 'off' | 'warning' | 'error' | 'none'
export type HeaderDensity = 'standard' | 'compact'

export interface HeaderStatusChipProps {
  icon: FC<{ className?: string }>
  /** Primary chip label (e.g. "HDMI", "OMT", "NDI", "Sound", "1920×1080", "Clicker"). */
  label: string
  status?: HeaderChipStatus
  /** Optional explicit status word (e.g. "On", "Off", "Error") in the accessible name; inline only for warning and error. */
  statusWord?: string
  /** Standard shows icon + label (+ optional statusWord); compact shows icon-only with tooltip. */
  density?: HeaderDensity
  /** Force icon-only in both densities (e.g. Clicker chip per DESIGN.md). */
  iconOnly?: boolean
  /** Use tabular numerals for changing values (e.g. Canvas resolution). */
  tabularNums?: boolean
  /** Highlight chip as pressed/active (e.g. while its popover is open). */
  isPressed?: boolean
  /** Emit an explicit pressed state, including false (e.g. the Clicker toggle). */
  pressed?: boolean
  /** Disclosure state for chips that open a dialog popover. */
  isExpanded?: boolean
  /** Optional tooltip description (defaults to statusWord when compact/iconOnly). */
  tooltipDescription?: ReactNode
  /** Content rendered inside the button after the label (e.g. a visually hidden status word). */
  children?: ReactNode
  testId?: string
  /** Optional accessible name override (defaults to the label, plus the status word when shown). */
  ariaLabel?: string
  /** Optional `data-state` on the button (the clicker chip's state). */
  dataState?: string
  onPress?: (e: PressEvent) => void
  /** Mouse-down handler on the button (the clicker chip keeps a click from leaving focus). */
  onMouseDown?: MouseEventHandler<HTMLButtonElement>
  className?: string
}

const DOT_STATUS_CLASS: Record<Exclude<HeaderChipStatus, 'none'>, string> = {
  on: 'bg-fg-success-secondary',
  off: 'bg-fg-quaternary',
  warning: 'bg-fg-warning-secondary',
  error: 'bg-fg-error-primary'
}

// On and off are told by the dot; only trouble gets a word.
const WORD_STATUS_CLASS: Record<'warning' | 'error', string> = {
  warning: 'text-warning-primary',
  error: 'text-error-primary'
}

// Icon only while the event tabs need the room (header-room.ts sets the header's data-room):
// first the chips whose dot tells the state, then the canvas number. Trouble keeps its word.
const ROOM = {
  1: {
    chip: 'in-data-[room~="1"]:size-9 in-data-[room~="1"]:gap-0 in-data-[room~="1"]:p-0 in-data-[room~="1"]:*:data-text:p-0',
    word: 'in-data-[room~="1"]:hidden'
  },
  2: {
    chip: 'in-data-[room~="2"]:size-9 in-data-[room~="2"]:gap-0 in-data-[room~="2"]:p-0 in-data-[room~="2"]:*:data-text:p-0',
    word: 'in-data-[room~="2"]:hidden'
  }
}

/**
 * Quiet operator header chip composed from ui-v2 `ButtonWithTooltip` and `Dot`.
 * Automatically collapses to icon-only with tooltip in compact density (< 1280 px).
 */
export function HeaderStatusChip({
  icon: Icon,
  label,
  status = 'none',
  statusWord,
  density = 'standard',
  iconOnly = false,
  tabularNums = false,
  isPressed = false,
  pressed,
  isExpanded,
  tooltipDescription,
  children,
  ariaLabel,
  testId,
  dataState,
  onPress,
  onMouseDown,
  className
}: HeaderStatusChipProps): ReactElement {
  const isCompactIconOnly = iconOnly || density === 'compact'
  const resolvedAriaLabel = ariaLabel ?? (statusWord ? `${label}: ${statusWord}` : label)
  const resolvedTooltipDesc = tooltipDescription ?? statusWord
  const room = status === 'warning' || status === 'error' ? null : ROOM[status === 'none' ? 2 : 1]

  const iconNode = (
    <span className="relative inline-flex shrink-0 items-center justify-center">
      <Icon aria-hidden="true" className="size-5 shrink-0" />
      {status !== 'none' && (
        <span
          aria-hidden="true"
          className={cx(
            'absolute -top-0.5 -right-0.5 size-2 rounded-full ring-2 ring-bg-primary',
            DOT_STATUS_CLASS[status]
          )}
        />
      )}
    </span>
  )

  return (
    <ButtonWithTooltip
      size="sm"
      color="tertiary"
      iconLeading={iconNode}
      aria-label={resolvedAriaLabel}
      aria-pressed={pressed ?? (isPressed || undefined)}
      aria-expanded={isExpanded}
      aria-haspopup={isExpanded === undefined ? undefined : 'dialog'}
      tooltip={label}
      tooltipDescription={resolvedTooltipDesc}
      tooltipPlacement="bottom"
      onPressStart={headerPressStart}
      onPress={headerPress(onPress)}
      onMouseDown={onMouseDown}
      {...{ 'data-testid': testId, 'data-state': dataState }}
      noTextPadding={isCompactIconOnly}
      className={cx(
        isCompactIconOnly ? 'size-9 gap-0 p-0' : 'gap-1.5 px-2.5',
        'hover:bg-secondary_hover',
        isPressed && 'bg-secondary_hover text-primary',
        status === 'off' && !isPressed && 'text-quaternary hover:text-tertiary',
        status === 'error' && 'text-error-primary hover:text-error-primary_hover',
        room?.chip,
        className
      )}
    >
      {!isCompactIconOnly && (
        <span
          className={cx(
            'inline-flex items-center gap-1.5',
            tabularNums && 'tabular-nums',
            room?.word
          )}
        >
          <span>{label}</span>
          {statusWord && (status === 'warning' || status === 'error') && (
            <span className={cx('text-xs font-medium', WORD_STATUS_CLASS[status])}>
              {statusWord}
            </span>
          )}
        </span>
      )}
      {children}
    </ButtonWithTooltip>
  )
}

export type OutputChipKind = 'hdmi' | 'omt' | 'ndi'

const OUTPUT_KIND_CONFIG: Record<
  OutputChipKind,
  { label: string; icon: FC<{ className?: string }> }
> = {
  hdmi: { label: 'HDMI', icon: Monitor01 },
  omt: { label: 'OMT', icon: Signal02 },
  ndi: { label: 'NDI', icon: Wifi }
}

const DEFAULT_OUTPUT_STATUS_WORD: Record<'on' | 'off' | 'error', string> = {
  on: 'On',
  off: 'Off',
  error: 'Error'
}

export interface OutputStatusChipProps {
  kind: OutputChipKind
  status: 'on' | 'off' | 'error'
  /** Optional custom status word; pass `false` to hide the inline status word while keeping the dot. */
  statusWord?: string | false
  density?: HeaderDensity
  isPressed?: boolean
  tooltipDescription?: ReactNode
  onPress?: () => void
  className?: string
}

/**
 * HDMI / OMT / NDI output status chip with status dot and, on trouble, a status word ("Error").
 */
export function OutputStatusChip({
  kind,
  status,
  statusWord,
  density = 'standard',
  isPressed = false,
  tooltipDescription,
  onPress,
  className
}: OutputStatusChipProps): ReactElement {
  const cfg = OUTPUT_KIND_CONFIG[kind]
  const resolvedWord =
    statusWord === false ? undefined : (statusWord ?? DEFAULT_OUTPUT_STATUS_WORD[status])

  return (
    <HeaderStatusChip
      icon={cfg.icon}
      label={cfg.label}
      status={status}
      statusWord={resolvedWord}
      density={density}
      isPressed={isPressed}
      tooltipDescription={tooltipDescription ?? DEFAULT_OUTPUT_STATUS_WORD[status]}
      onPress={onPress}
      className={className}
    />
  )
}

export interface SoundStatusChipProps {
  /** Whether sound output is active (not muted). */
  isOn: boolean
  /** Optional explicit status word (e.g. "On" / "Muted"). */
  statusWord?: string
  density?: HeaderDensity
  isPressed?: boolean
  tooltipDescription?: ReactNode
  onPress?: () => void
  className?: string
}

/** Header Sound status chip (`VolumeMax` when on, `VolumeX` when off/muted). */
export function SoundStatusChip({
  isOn,
  statusWord,
  density = 'standard',
  isPressed = false,
  tooltipDescription,
  onPress,
  className
}: SoundStatusChipProps): ReactElement {
  return (
    <HeaderStatusChip
      icon={isOn ? VolumeMax : VolumeX}
      label="Sound"
      status={isOn ? 'on' : 'off'}
      statusWord={statusWord}
      density={density}
      isPressed={isPressed}
      tooltipDescription={tooltipDescription ?? (isOn ? 'Sound on' : 'Muted')}
      onPress={onPress}
      className={className}
    />
  )
}

export interface CanvasStatusChipProps {
  /** Canvas size label, e.g. "1920×1080". */
  resolution: string
  density?: HeaderDensity
  isPressed?: boolean
  tooltipDescription?: ReactNode
  onPress?: () => void
  className?: string
}

/** Header Canvas size chip with tabular numerals. */
export function CanvasStatusChip({
  resolution,
  density = 'standard',
  isPressed = false,
  tooltipDescription,
  onPress,
  className
}: CanvasStatusChipProps): ReactElement {
  return (
    <HeaderStatusChip
      icon={Maximize01}
      label={resolution}
      status="none"
      density={density}
      tabularNums
      isPressed={isPressed}
      tooltipDescription={tooltipDescription ?? `Canvas ${resolution}`}
      onPress={onPress}
      className={className}
    />
  )
}

export interface ClickerStatusChipProps {
  /** Optional clicker state dot (`on` when background hook active, `off` when disabled, `none` default). */
  status?: HeaderChipStatus
  isPressed?: boolean
  tooltipDescription?: ReactNode
  onPress?: () => void
  className?: string
}

/** Header Clicker chip — icon-only with tooltip in both densities per DESIGN.md. */
export function ClickerStatusChip({
  status = 'none',
  isPressed = false,
  tooltipDescription = 'Background clicker keys',
  onPress,
  className
}: ClickerStatusChipProps): ReactElement {
  return (
    <HeaderStatusChip
      icon={RemoteControl}
      label="Clicker"
      status={status}
      iconOnly
      isPressed={isPressed}
      tooltipDescription={tooltipDescription}
      onPress={onPress}
      className={className}
    />
  )
}

export interface OffAirButtonProps {
  /** Disabled when nothing is on air. */
  isOnAir: boolean
  onPress?: () => void
  testId?: string
  className?: string
}

/**
 * Destructive primary "Off air" header button (never uses accent colour per DESIGN.md).
 */
export function OffAirButton({
  isOnAir,
  onPress,
  testId,
  className
}: OffAirButtonProps): ReactElement {
  return (
    <Button
      size="sm"
      color="primary-destructive"
      iconLeading={Power01}
      isDisabled={!isOnAir}
      onPressStart={headerPressStart}
      onPress={headerPress(onPress)}
      {...{ 'data-testid': testId }}
      className={className}
    >
      Off air
    </Button>
  )
}
