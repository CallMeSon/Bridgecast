import { useEffect, useRef, useState } from 'react'
import type { Canvas } from '../../../shared/canvas'
import type { EventMeta } from '../../../shared/types'
import type { ProgramState } from '../../../shared/program'
import { pickDisplay, type DisplayInfo } from '../../../shared/displays'
import { eventOwnsCanvas } from '../canvas-toast'
import { needsCanvasConfirm } from '../model'
import { useNdiStatus, useOmtStatus } from '../omt'
import { hasConnections } from '../../../shared/omt'
import { CanvasSetting } from './CanvasPicker'
import { XClose } from './icons'
import { Button } from './ui-v2/base/buttons/button'
import { Dialog, DialogContent, DialogTitle } from './ui-v2/bridgecast/dialog'

interface Props {
  event: EventMeta
  program: ProgramState
  onSaved(ev: EventMeta): void
  /** Closes the dialog; `restoreFocus` is false when the click went elsewhere. */
  onClose(restoreFocus: boolean): void
}

/**
 * "Canvas for this event": the event's own output size, or Use default to
 * follow the machine canvas of the output settings. A centred modal like AddWebDialog,
 * in a portal so a short window cannot clip it; Escape, Close or a click outside closes it (a
 * click outside does not take the focus back).
 */
export function EventCanvasDialog({ event, program, onSaved, onClose }: Props): React.JSX.Element {
  const api = window.api
  const box = useRef<HTMLDivElement>(null)
  const [hdmiDisplay, setHdmiDisplay] = useState<DisplayInfo | null>(null)
  const [machine, setMachine] = useState<Canvas | null>(null)
  const omt = useOmtStatus()
  const ndi = useNdiStatus()

  useEffect(() => {
    let alive = true
    const load = async (): Promise<void> => {
      const [s, displays] = await Promise.all([api.getSettings(), api.listDisplays()])
      if (!alive) return
      setHdmiDisplay(pickDisplay(displays, s.hdmi.displayId))
      setMachine(s.canvas)
    }
    void load()
    const off = api.onDisplaysChanged(() => void load())
    return () => {
      alive = false
      off()
    }
  }, [api])

  return (
    <Dialog open onOpenChange={(_, reason) => onClose(reason === 'escape' || reason === 'close')}>
      <DialogContent
        size="default"
        data-testid="event-canvas-dialog"
        // The current choice; with a custom size, its Width field.
        initialFocus={() =>
          box.current?.querySelector<HTMLElement>('.canvas-opt[aria-pressed="true"]') ??
          box.current?.querySelector<HTMLElement>('.canvas-custom input') ??
          box.current?.querySelector<HTMLElement>('button')
        }
        finalFocus={false}
        contain
      >
        <div ref={box} className="flex flex-col gap-4 overflow-y-auto p-6">
          <div className="flex items-center justify-between gap-3">
            <DialogTitle>Canvas for this event</DialogTitle>
            <Button size="sm" color="secondary" iconLeading={XClose} onPress={() => onClose(true)}>
              Close
            </Button>
          </div>
          <p className="hint m-0 text-sm text-tertiary">
            {event.name}. Use default follows the canvas in the output settings.
          </p>
          <CanvasSetting
            value={event.canvas ?? null}
            allowDefault
            hdmiDisplay={hdmiDisplay}
            defaultCanvas={machine}
            confirm={needsCanvasConfirm(program, event.id)}
            networkReceivers={hasConnections(omt, ndi)}
            savedForEvent={eventOwnsCanvas(program, event.id) ? undefined : event.name}
            apply={async (c) => onSaved(await api.setEventCanvas(event.id, c))}
          />
        </div>
      </DialogContent>
    </Dialog>
  )
}
