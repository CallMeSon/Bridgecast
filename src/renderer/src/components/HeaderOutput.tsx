import { useEffect, useId, useRef, useState } from 'react'
import { listenOperatorWindows } from '../operator-windows'
import { hasConnections, ndiBadge, omtBadge } from '../../../shared/omt'
import { pickDisplay } from '../../../shared/displays'
import { pptOwnsSound } from '../../../shared/audio-levels'
import type { ProgramState } from '../../../shared/program'
import type { EventMeta } from '../../../shared/types'
import { eventOwnsCanvas } from '../canvas-toast'
import { hdmiBadge, needsCanvasConfirm } from '../model'
import { AudioSection } from './AudioSection'
import { CanvasSetting } from './CanvasPicker'
import { HdmiSection } from './HdmiSection'
import { NdiSection } from './NdiSection'
import { NetworkSection } from './NetworkSection'
import { OmtSection } from './OmtSection'
import { AnchoredPopover } from './ui-v2/bridgecast/anchored'
import { useCloseOnWindowLeave } from './ui/portal'
import type { OutputSettingsState } from './useOutputSettings'
import {
  HeaderStatusChip,
  type HeaderChipStatus,
  type HeaderDensity
} from './ui-v2/bridgecast/header-status-chips'
import { Maximize01, Monitor01, Signal02, VolumeMax, VolumeX, Wifi } from './icons'

type ChipId = 'hdmi' | 'omt' | 'ndi' | 'sound' | 'canvas'

interface OpenChip {
  id: ChipId
  /** Anchor point (viewport pixels): the chip's bottom-left corner. */
  at: { x: number; y: number }
}

const CHIP_LABEL: Record<ChipId, string> = {
  hdmi: 'HDMI output',
  omt: 'OMT output',
  ndi: 'NDI output',
  sound: 'Sound',
  canvas: 'Canvas'
}

const hdmiDot = (tone: 'ok' | 'off' | 'warn' | 'error'): HeaderChipStatus =>
  tone === 'ok' ? 'on' : tone === 'warn' ? 'warning' : tone

const netDot = (tone: 'off' | 'neutral' | 'ok' | 'error'): HeaderChipStatus =>
  tone === 'ok' ? 'on' : tone === 'neutral' ? 'warning' : tone

const stateWord = (status: HeaderChipStatus): string | undefined =>
  status === 'none'
    ? undefined
    : status === 'on'
      ? 'On'
      : status === 'off'
        ? 'Off'
        : status === 'error'
          ? 'Error'
          : 'Warning'

/**
 * The header's output chips (HDMI, OMT, NDI, Sound, Canvas), UI v2 on the outside,
 * the same popover sections as before on the inside (OutputMenu until Phase 4.6
 * restyles the popover contents). The chips open at their own corner and own the
 * keyboard while a popover is open, so show keys never reach the Program from it.
 */
export function HeaderOutput({
  program,
  event,
  onEventUpdated,
  out,
  density
}: {
  program: ProgramState
  event?: EventMeta
  onEventUpdated?(ev: EventMeta): void
  out: OutputSettingsState
  density: HeaderDensity
}): React.JSX.Element {
  const { hdmi, audio, canvas, omt, ndi, sendContentOnly, displays } = out
  const [open, setOpen] = useState<OpenChip | null>(null)
  const restore = useRef<HTMLButtonElement | null>(null)
  const baseId = useId()
  useCloseOnWindowLeave(() => setOpen(null))

  // Reread the saved settings and the screens whenever a popover opens (main may re-save the
  // HDMI display id, or the Settings dialog may have changed the sound).
  const { reload } = out
  useEffect(() => {
    if (open) reload()
  }, [open, reload])

  useEffect(() => {
    if (!open) return
    // Capture on window: runs before Home's and the console's bubbling key listeners.
    const keys = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (e.key === 'Tab') {
        // The popover is manually anchored and rendered in a portal, so it is not the next
        // DOM stop after its chip. Keep keyboard users moving into its first control.
        if (!e.shiftKey && t === restore.current) {
          const first = document.querySelector<HTMLElement>(
            '[data-testid="output-popover"] button:not([disabled]), [data-testid="output-popover"] [role="combobox"]:not([aria-disabled="true"])'
          )
          if (first) {
            e.preventDefault()
            e.stopPropagation()
            first.focus()
          }
        }
        return
      }
      // A select inside owns its keys: its open list (in the body, outside this popover) takes
      // all of them, its trigger all but Escape, which closes the popover as before.
      if (t?.closest?.('[role=listbox]')) return
      if (e.key !== 'Escape' && t?.closest?.('[data-slot=select-trigger]')) return
      // A text field applies its value on Enter; stopping it here would keep it from React.
      if (e.key === 'Enter' && t?.tagName === 'INPUT') return
      // A section inside (canvas or frame-rate question) handles its own Esc first.
      if (e.key !== 'Escape') {
        e.stopPropagation()
        return
      }
      if (t?.closest?.('[role=group][data-no-shortcuts]')) return
      e.stopPropagation()
      e.preventDefault()
      setOpen(null)
      restore.current?.focus()
    }
    const away = (e: PointerEvent): void => {
      const t = e.target as HTMLElement | null
      // The open list of a select is in the body, not in the popover, but it belongs to it.
      if (
        t?.closest?.('[data-slot=popover-content], [role=listbox]') ||
        t?.closest?.('[data-output-chips]')
      )
        return
      setOpen(null)
    }
    const offKeys = listenOperatorWindows('keydown', keys, true)
    const offAway = listenOperatorWindows('pointerdown', away, true)
    return () => {
      offKeys()
      offAway()
    }
  }, [open])

  const openAt = (id: ChipId, e: { target: Element }): void => {
    const el = e.target as HTMLElement
    const button = el.closest('button') ?? el
    const r = button.getBoundingClientRect()
    restore.current = button instanceof HTMLButtonElement ? button : null
    // A second press on the same chip closes its popover, like the old trigger.
    setOpen((cur) => (cur?.id === id ? null : { id, at: { x: r.left, y: r.bottom } }))
  }

  const isOpen = (id: ChipId): boolean => open?.id === id

  const body = (id: ChipId): React.ReactNode => {
    switch (id) {
      case 'hdmi':
        return hdmi ? (
          <HdmiSection
            hdmi={hdmi}
            displays={displays}
            status={out.status}
            onSaved={(s) => {
              out.setHdmi(s.hdmi)
              out.setAudio(s.audio)
              out.setCanvas(s.canvas)
            }}
          />
        ) : null
      case 'omt':
        return omt ? (
          <>
            <OmtSection
              omt={omt}
              status={out.omtStatus}
              onSaved={(s) => {
                out.setOmt(s.omt)
                out.setAudio(s.audio)
                out.setCanvas(s.canvas)
              }}
            />
            {networkShared()}
          </>
        ) : null
      case 'ndi':
        return ndi ? (
          <>
            <NdiSection
              ndi={ndi}
              status={out.ndiStatus}
              onSaved={(s) => {
                out.setNdi(s.ndi)
                out.setAudio(s.audio)
                out.setCanvas(s.canvas)
              }}
            />
            {networkShared()}
          </>
        ) : null
      case 'sound':
        return audio ? (
          <AudioSection
            audio={audio}
            onSaved={(s) => out.setAudio(s.audio)}
            pptSound={pptOwnsSound(program.shown?.playback, navigator.platform)}
          />
        ) : null
      case 'canvas':
        return (
          <section className="pop-section canvas-section" data-testid="canvas-section">
            <div className="pop-head">
              <h3 className="pop-title">Canvas</h3>
            </div>
            <span className="hint">
              {event
                ? `${event.name}. Use default follows the default canvas (${canvas!.width}×${canvas!.height}).`
                : 'Default size for events without their own.'}
            </span>
            {event ? (
              <CanvasSetting
                key={event.id}
                value={event.canvas ?? null}
                allowDefault
                defaultCanvas={canvas}
                hdmiDisplay={hdmi ? pickDisplay(displays, hdmi.displayId) : null}
                confirm={needsCanvasConfirm(program, event.id)}
                networkReceivers={hasConnections(out.omtStatus, out.ndiStatus)}
                savedForEvent={eventOwnsCanvas(program, event.id) ? undefined : event.name}
                apply={async (c) => {
                  const ev = await window.api.setEventCanvas(event.id, c)
                  onEventUpdated?.(ev)
                }}
              />
            ) : (
              <CanvasSetting
                value={canvas!}
                allowDefault={false}
                hdmiDisplay={hdmi ? pickDisplay(displays, hdmi.displayId) : null}
                confirm={needsCanvasConfirm(program)}
                networkReceivers={hasConnections(out.omtStatus, out.ndiStatus)}
                apply={async (c) => {
                  // allowDefault is false: the picker never hands over null here.
                  if (c) out.setCanvas((await window.api.setDefaultCanvas(c)).canvas)
                }}
              />
            )}
          </section>
        )
    }
  }

  const networkShared = (): React.ReactNode =>
    omt && ndi && sendContentOnly !== null ? (
      <NetworkSection
        variant="shared"
        fps={omt.fps}
        sendContentOnly={sendContentOnly}
        omtStatus={out.omtStatus}
        ndiStatus={out.ndiStatus}
        onSaved={(s) => {
          out.setOmt(s.omt)
          out.setNdi(s.ndi)
          out.setSendContentOnly(s.sendContentOnly)
        }}
      />
    ) : null

  if (!hdmi || !audio || !omt || !ndi || sendContentOnly === null || !canvas) {
    // Settings still loading: one quiet HDMI chip, no popover.
    return (
      <div data-output-chips className="flex items-center gap-0.5">
        <HeaderStatusChip icon={Monitor01} label="HDMI" status="off" density={density} />
      </div>
    )
  }

  const badge = hdmiBadge(out.status, hdmi)
  const omtTone = omtBadge(out.omtStatus)
  const ndiTone = ndiBadge(out.ndiStatus)
  const canvasText = `${program.canvas.width}×${program.canvas.height}`
  const target = badge.tone === 'ok' ? displays.find((d) => d.id === hdmi.displayId) : undefined

  const chip = (
    id: ChipId,
    icon: typeof Monitor01,
    label: string,
    status: HeaderChipStatus,
    statusWord: string | undefined,
    tip: string,
    extra?: React.ReactNode,
    ariaLabel?: string,
    tabularNums?: boolean
  ): React.JSX.Element | null =>
    out.headerHidden.includes(id) ? null : (
      <HeaderStatusChip
        key={id}
        icon={icon}
        label={label}
        status={status}
        statusWord={statusWord}
        density={density}
        isPressed={isOpen(id)}
        isExpanded={isOpen(id)}
        ariaLabel={ariaLabel}
        tabularNums={tabularNums}
        testId={`output-chip-${id}`}
        tooltipDescription={tip}
        onPress={(e) => openAt(id, e)}
      >
        {extra}
      </HeaderStatusChip>
    )

  return (
    <div data-output-chips className="flex items-center gap-1">
      {chip(
        'hdmi',
        Monitor01,
        'HDMI',
        hdmiDot(badge.tone),
        stateWord(hdmiDot(badge.tone)),
        target ? `${badge.text} · ${target.label}, ${target.width}x${target.height}` : badge.text,
        <span data-testid="hdmi-status" data-tone={badge.tone} className="sr-only">
          {badge.text}
        </span>
      )}
      {chip(
        'omt',
        Signal02,
        'OMT',
        netDot(omtTone.tone),
        stateWord(netDot(omtTone.tone)),
        omtTone.text,
        <span data-testid="omt-status" data-tone={omtTone.tone} className="sr-only">
          {omtTone.text}
        </span>
      )}
      {chip(
        'ndi',
        Wifi,
        'NDI',
        netDot(ndiTone.tone),
        stateWord(netDot(ndiTone.tone)),
        ndiTone.text,
        <span data-testid="ndi-status" data-tone={ndiTone.tone} className="sr-only">
          {ndiTone.text}
        </span>
      )}
      {chip(
        'sound',
        audio.muted ? VolumeX : VolumeMax,
        'Sound',
        audio.muted ? 'off' : 'on',
        stateWord(audio.muted ? 'off' : 'on'),
        audio.muted ? 'Sound settings (muted)' : 'Sound settings'
      )}
      {chip(
        'canvas',
        Maximize01,
        canvasText,
        'none',
        undefined,
        `Canvas ${canvasText}`,
        <span data-testid="canvas-badge" className="sr-only">
          {canvasText}
        </span>,
        undefined,
        true
      )}
      {open && (
        <AnchoredPopover at={open.at} className="w-80 rounded-xl">
          <div
            id={`${baseId}-${open.id}`}
            role="dialog"
            aria-label={CHIP_LABEL[open.id]}
            className="output-pop flex min-h-0 flex-col gap-4 overflow-y-auto p-4"
            data-slot="popover-content"
            data-open=""
            data-no-shortcuts=""
            data-testid="output-popover"
            data-popover={open.id}
          >
            {body(open.id)}
          </div>
        </AnchoredPopover>
      )}
    </div>
  )
}
