import { useId, useRef, useState } from 'react'
import { displayCanvas, type Canvas } from '../../../shared/canvas'
import { pickDisplay } from '../../../shared/displays'
import type { EventOutputs, NewEventOptions } from '../../../shared/event-outputs'
import { errorMessage, hasFiles } from '../model'
import {
  addDeckFiles,
  canvasChoices,
  canvasOfChoice,
  checkEventName,
  EVENT_NAME_MAX,
  NEW_EVENT_CANVAS_CHOICE
} from '../new-event'
import type { OutputSettingsState } from './useOutputSettings'
import { AlertCircle, Upload01, XClose } from './icons'
import { Button } from './ui-v2/base/buttons/button'
import { Dialog, DialogContent, DialogTitle } from './ui-v2/bridgecast/dialog'
import { FieldInput } from './ui-v2/bridgecast/field-input'
import { SwitchControl } from './ui-v2/bridgecast/settings-controls'
import { SelectField } from './ui-v2/patterns/select-field'

interface Props {
  /** Names of the existing events, to refuse a duplicate. */
  existing: readonly string[]
  /** This PC's output settings: the default canvas, the HDMI display and what is on now. */
  output: OutputSettingsState
  /**
   * Creates and opens the event with its canvas and outputs, then imports `files` into it as
   * decks. Rejects with a user-facing message when main refuses.
   */
  onSubmit(name: string, files: File[], options: NewEventOptions): Promise<void>
  /** Closes the dialog; `restoreFocus` is true when the keyboard closed it. */
  onClose(restoreFocus: boolean): void
}

/** Every file inside a dropped folder, subfolders included. */
async function filesInFolder(dir: FileSystemDirectoryEntry): Promise<File[]> {
  const reader = dir.createReader()
  const entries: FileSystemEntry[] = []
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject)
    )
    if (batch.length === 0) break
    entries.push(...batch)
  }
  const files: File[] = []
  for (const entry of entries) {
    if (entry.isDirectory) {
      files.push(...(await filesInFolder(entry as FileSystemDirectoryEntry)))
    } else {
      files.push(
        await new Promise<File>((resolve, reject) =>
          (entry as FileSystemFileEntry).file(resolve, reject)
        )
      )
    }
  }
  return files
}

/** The files of a drop; a dropped folder gives the files inside it. */
async function filesOfDrop(dt: DataTransfer): Promise<File[]> {
  const items = Array.from(dt.items ?? []).filter((it) => it.kind === 'file')
  if (items.length === 0) return Array.from(dt.files)
  // Entries must be read before the first await: the drop's items are gone after it.
  const picked = items.map((it) => ({ entry: it.webkitGetAsEntry?.(), file: it.getAsFile() }))
  const files: File[] = []
  for (const { entry, file } of picked) {
    if (entry?.isDirectory) {
      files.push(...(await filesInFolder(entry as FileSystemDirectoryEntry).catch(() => [])))
    } else if (file) files.push(file)
  }
  return files
}

const OUTPUTS: readonly { key: keyof EventOutputs; label: string }[] = [
  { key: 'hdmi', label: 'HDMI' },
  { key: 'omt', label: 'OMT' },
  { key: 'ndi', label: 'NDI' }
]

/**
 * "New event": a modal with a Name field, the event's Canvas and Outputs, and an optional list
 * of decks to import (files or a folder, dropped or chosen). Canvas and Outputs start from this
 * PC's settings, so an event created without touching them changes nothing. Focus stays inside
 * (Tab wraps), Escape or Cancel closes it (the scrim too, until something is typed or chosen), Enter creates. The caller returns focus to the opener on `onClose(true)`.
 */
export function NewEventDialog({ existing, output, onSubmit, onClose }: Props): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [skipped, setSkipped] = useState(0)
  const [over, setOver] = useState(false)
  const filePicker = useRef<HTMLInputElement>(null)
  const folderPicker = useRef<HTMLInputElement | null>(null)
  const [canvasChoice, setCanvasChoice] = useState(NEW_EVENT_CANVAS_CHOICE)
  const [custom, setCustom] = useState({ width: '', height: '' })
  const [canvasError, setCanvasError] = useState<string | null>(null)
  const customWidth = useRef<HTMLInputElement>(null)
  // What is on now on this PC: an untouched dialog saves exactly that.
  const [outputs, setOutputs] = useState<EventOutputs>(() => ({
    hdmi: output.hdmi?.enabled ?? false,
    omt: output.omt?.enabled ?? false,
    ndi: output.ndi?.enabled ?? false
  }))
  const [outputs0] = useState(outputs)
  const hdmiDisplay = pickDisplay(output.displays, output.hdmi?.displayId ?? null)
  const display: Canvas | null = displayCanvas(hdmiDisplay)
  const choices = canvasChoices(output.canvas, display)

  const addFiles = (added: File[]): void => {
    const r = addDeckFiles(files, added)
    setFiles(r.files)
    setSkipped(r.skipped)
  }
  const onPicked = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const picked = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (picked.length) addFiles(picked)
  }
  const onDrop = (e: DragEvent): void => {
    const dt = e.dataTransfer
    if (!dt || !hasFiles(dt.types)) return
    e.preventDefault()
    setOver(false)
    if (busy) return
    void filesOfDrop(dt).then(addFiles)
  }

  const submit = async (): Promise<void> => {
    if (busy) return
    const checked = checkEventName(name, existing)
    if (!checked.ok) {
      setError(checked.error)
      input.current?.focus()
      return
    }
    const canvas = canvasOfChoice(canvasChoice, custom, display)
    if (!canvas.ok) {
      setCanvasError(canvas.error)
      customWidth.current?.focus()
      return
    }
    setBusy(true)
    try {
      await onSubmit(checked.name, files, { canvas: canvas.canvas, outputs })
      onClose(true)
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
      input.current?.focus()
    }
  }

  const close = (restoreFocus: boolean): void => {
    if (!busy) onClose(restoreFocus)
  }
  // A form with something typed or chosen survives a stray click outside (Escape and Cancel still close).
  const dirty =
    name !== '' ||
    files.length > 0 ||
    canvasChoice !== NEW_EVENT_CANVAS_CHOICE ||
    OUTPUTS.some((o) => outputs[o.key] !== outputs0[o.key])

  const errorId = `${id}-error`
  const fieldLabel = 'text-sm font-medium text-secondary'
  const hint = 'm-0 text-sm text-tertiary'
  const errorLine = 'm-0 flex items-start gap-1.5 text-sm text-error-primary'
  return (
    <Dialog
      open
      onOpenChange={(_, reason) => {
        if (reason === 'outside' && dirty) return
        if (reason === 'window') onClose(false)
        else close(reason !== 'other')
      }}
    >
      <DialogContent
        data-testid="new-event-dialog"
        initialFocus={input}
        finalFocus={false}
        // The whole window takes a drop, not only the dialog.
        viewportEvents={{
          dragover: (e) => {
            if (!e.dataTransfer || !hasFiles(e.dataTransfer.types)) return
            e.preventDefault()
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
            setOver(true)
          },
          dragleave: (e) => {
            if (e.target === e.currentTarget) setOver(false)
          },
          drop: onDrop
        }}
      >
        <form
          className="flex flex-col gap-4 overflow-y-auto p-6"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <DialogTitle>New event</DialogTitle>
          <div className="flex flex-col gap-1.5">
            <FieldInput
              label="Name"
              inputRef={input}
              maxLength={EVENT_NAME_MAX}
              placeholder="Annual gala"
              value={name}
              autoComplete="off"
              isRequired
              isInvalid={error !== null}
              describedBy={error ? errorId : undefined}
              testId="new-event-name"
              onChange={(v) => {
                setName(v)
                setError(null)
              }}
            />
            {error && (
              <p id={errorId} className={errorLine} role="alert" data-testid="new-event-error">
                <AlertCircle className="mt-0.5 size-4 flex-none" aria-hidden="true" />
                {error}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <label id={`${id}-canvas-label`} className={fieldLabel}>
              Canvas
            </label>
            <SelectField
              aria-labelledby={`${id}-canvas-label`}
              value={canvasChoice}
              disabled={busy}
              data-testid="new-event-canvas"
              onValueChange={(v) => {
                setCanvasChoice(v)
                setCanvasError(null)
              }}
              options={choices.map((c) => ({
                value: c.value,
                label: c.label,
                disabled: c.disabled
              }))}
            />
            {canvasChoice === 'custom' && (
              <div className="flex items-center gap-2" role="group" aria-label="Custom size">
                {(['width', 'height'] as const).map((side) => (
                  <FieldInput
                    key={side}
                    inputRef={side === 'width' ? customWidth : undefined}
                    type="number"
                    inputMode="numeric"
                    ariaLabel={side === 'width' ? 'Width' : 'Height'}
                    placeholder={side === 'width' ? '1920' : '1080'}
                    value={custom[side]}
                    isDisabled={busy}
                    isInvalid={canvasError !== null}
                    describedBy={canvasError ? `${id}-canvas-error` : undefined}
                    testId={`new-event-${side}`}
                    onChange={(v) => {
                      setCustom((c) => ({ ...c, [side]: v }))
                      setCanvasError(null)
                    }}
                  />
                ))}
                <span className="text-sm text-tertiary">px</span>
              </div>
            )}
            {canvasError ? (
              <p
                id={`${id}-canvas-error`}
                className={errorLine}
                role="alert"
                data-testid="new-event-canvas-error"
              >
                <AlertCircle className="mt-0.5 size-4 flex-none" aria-hidden="true" />
                {canvasError}
              </p>
            ) : (
              <span className={hint}>The size of the picture this event sends to the outputs.</span>
            )}
          </div>
          <div className="flex flex-col gap-2" role="group" aria-labelledby={`${id}-outputs`}>
            <span className={fieldLabel} id={`${id}-outputs`}>
              Outputs
            </span>
            <div className="flex flex-col gap-2">
              {OUTPUTS.map(({ key, label }) => (
                <div className="flex items-center justify-between gap-4" key={key}>
                  <span id={`${id}-out-${key}`} className="text-sm text-secondary">
                    {label}
                  </span>
                  <SwitchControl
                    labelledBy={`${id}-out-${key}`}
                    checked={outputs[key]}
                    disabled={busy}
                    testId={`new-event-out-${key}`}
                    onChange={(on) => setOutputs((o) => ({ ...o, [key]: on }))}
                  />
                </div>
              ))}
            </div>
            <span className={hint}>
              {outputs.hdmi && !hdmiDisplay
                ? 'No second display is connected: HDMI stays off until one is. '
                : ''}
              Switched when this event takes the output. The Output panel can still change them.
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className={fieldLabel}>
              Decks <span className="font-normal text-tertiary">(optional)</span>
            </span>
            <div
              className={
                over
                  ? 'flex flex-col items-center gap-2 rounded-lg bg-brand-primary p-4 text-center ring-2 ring-brand ring-inset'
                  : 'flex flex-col items-center gap-2 rounded-lg bg-secondary_alt p-4 text-center ring-1 ring-secondary ring-inset'
              }
              data-testid="new-event-drop"
            >
              <Upload01 className="size-5 text-fg-quaternary" aria-hidden="true" />
              <p className="m-0 text-sm text-tertiary">
                Drop PPTX, PPT, PDF, image or video files here, or a folder that holds them.
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button
                  size="sm"
                  color="secondary"
                  isDisabled={busy}
                  onPress={() => filePicker.current?.click()}
                >
                  Choose files
                </Button>
                <Button
                  size="sm"
                  color="secondary"
                  isDisabled={busy}
                  onPress={() => folderPicker.current?.click()}
                >
                  Choose folder
                </Button>
              </div>
            </div>
            <input
              ref={filePicker}
              type="file"
              multiple
              accept=".pptx,.ppt,.pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif,.mp4,.m4v,.webm,.mov,.mkv"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              data-testid="new-event-files"
              onChange={onPicked}
            />
            <input
              ref={(el) => {
                folderPicker.current = el
                el?.setAttribute('webkitdirectory', '')
              }}
              type="file"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              data-testid="new-event-folder"
              onChange={onPicked}
            />
            {files.length > 0 && (
              <ul
                className="m-0 flex list-none flex-col gap-1 p-0"
                aria-label="Decks to import"
                data-testid="new-event-list"
              >
                {files.map((f) => (
                  <li
                    key={`${f.name}:${f.size}`}
                    className="flex items-center justify-between gap-2 text-sm text-secondary"
                  >
                    <span className="min-w-0 truncate">{f.name}</span>
                    <Button
                      size="xs"
                      color="tertiary"
                      iconLeading={XClose}
                      aria-label={`Remove ${f.name}`}
                      isDisabled={busy}
                      onPress={() => setFiles((xs) => xs.filter((x) => x !== f))}
                    />
                  </li>
                ))}
              </ul>
            )}
            {skipped > 0 && (
              <p className={hint} role="status" data-testid="new-event-skipped">
                {skipped === 1 ? '1 item was' : `${skipped} items were`} left out: only PPTX, PPT,
                PDF, image (PNG, JPG, WebP, GIF, BMP, AVIF), MP4, M4V, WebM, MOV or MKV files can be
                imported.
              </p>
            )}
          </div>
          <div className="flex justify-end gap-3">
            <Button size="md" color="secondary" onPress={() => close(true)}>
              Cancel
            </Button>
            <Button size="md" color="primary" type="submit" isDisabled={busy}>
              Create event
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
