import { useCallback, useId, useRef, useState } from 'react'
import { displayCanvas, type Canvas } from '../../../shared/canvas'
import { pickDisplay } from '../../../shared/displays'
import type { EventOutputs, NewEventOptions } from '../../../shared/event-outputs'
import { errorMessage, hasFiles } from '../model'
import {
  addDeckFiles,
  canvasChoices,
  canvasOfChoice,
  checkEventName,
  deckFileFacts,
  deckFileKind,
  EVENT_NAME_MAX,
  NEW_EVENT_CANVAS_CHOICE
} from '../new-event'
import type { OutputSettingsState } from './useOutputSettings'
import { AlertCircle, HelpCircle, Upload01, XClose } from './icons'
import { Tip } from './ui/tooltip'
import { ButtonWithTooltip } from './ui-v2/button-with-tooltip'
import { DeckThumbnail } from './ui-v2/bridgecast/deck-thumbnail'
import { cx } from './ui-v2/cx'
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
  const pickers = (verb: 'Choose' | 'Add'): React.JSX.Element => (
    <>
      <Button
        size="sm"
        color="secondary"
        isDisabled={busy}
        onPress={() => filePicker.current?.click()}
      >
        {verb} files
      </Button>
      <Button
        size="sm"
        color="secondary"
        isDisabled={busy}
        onPress={() => folderPicker.current?.click()}
      >
        {verb} folder
      </Button>
    </>
  )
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
  const chosen = canvasOfChoice(canvasChoice, custom, display)
  const preview = chosen.ok ? (chosen.canvas ?? output.canvas) : null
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
        size="lg"
        className="max-w-200"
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
          className="@container flex min-h-0 flex-1 flex-col"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className="flex flex-col gap-4 px-6 pt-6">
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
          </div>
          {/* Only this part scrolls: Cancel and Create event stay in view. */}
          <div className="grid min-h-0 flex-1 gap-6 overflow-y-auto p-6 @event:grid-cols-5">
            <div
              className="flex min-w-0 flex-col gap-1.5 @event:col-span-3"
              role="group"
              aria-labelledby={`${id}-decks`}
            >
              <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
                <span className={fieldLabel} id={`${id}-decks`}>
                  Decks <span className="font-normal text-tertiary">(optional)</span>
                </span>
                {files.length > 0 && <div className="flex gap-2">{pickers('Add')}</div>}
              </div>
              {/* The box takes the column's height; a long list scrolls inside it. */}
              <div
                className={cx(
                  'relative h-56 rounded-lg ring-1 ring-inset @event:h-auto @event:min-h-56 @event:flex-1',
                  over ? 'bg-brand-primary ring-2 ring-brand' : 'ring-secondary',
                  !over && files.length === 0 && 'bg-secondary_alt'
                )}
                data-testid="new-event-drop"
              >
                {files.length === 0 ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 overflow-y-auto p-4 text-center">
                    <Upload01 className="size-5 text-fg-quaternary" aria-hidden="true" />
                    <p className="m-0 text-sm text-tertiary">
                      Drop PPTX, PPT, PDF, image or video files here, or a folder that holds them.
                    </p>
                    <div className="flex flex-wrap justify-center gap-2">{pickers('Choose')}</div>
                  </div>
                ) : (
                  <ul
                    className="absolute inset-0 m-0 flex list-none flex-col gap-1 overflow-y-auto p-2"
                    aria-label="Decks to import"
                    data-testid="new-event-list"
                  >
                    {files.map((f) => (
                      <DeckFileRow
                        key={`${f.name}:${f.size}`}
                        file={f}
                        disabled={busy}
                        onRemove={() => setFiles((xs) => xs.filter((x) => x !== f))}
                      />
                    ))}
                  </ul>
                )}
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
              {skipped > 0 && (
                <p className={hint} role="status" data-testid="new-event-skipped">
                  {skipped === 1 ? '1 item was' : `${skipped} items were`} left out: only PPTX, PPT,
                  PDF, image (PNG, JPG, WebP, GIF, BMP, AVIF), MP4, M4V, WebM, MOV or MKV files can
                  be imported.
                </p>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-6 @event:col-span-2">
              <div className="flex flex-col gap-1.5">
                <label
                  id={`${id}-canvas-label`}
                  className={cx(fieldLabel, 'flex min-h-9 items-center')}
                >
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
                {canvasError && (
                  <p
                    id={`${id}-canvas-error`}
                    className={errorLine}
                    role="alert"
                    data-testid="new-event-canvas-error"
                  >
                    <AlertCircle className="mt-0.5 size-4 flex-none" aria-hidden="true" />
                    {canvasError}
                  </p>
                )}
                {preview && <CanvasFrame canvas={preview} />}
              </div>
              <div className="flex flex-col gap-1.5" role="group" aria-labelledby={`${id}-outputs`}>
                <div className="flex items-center gap-1">
                  <span className={fieldLabel} id={`${id}-outputs`}>
                    Outputs
                  </span>
                  <ButtonWithTooltip
                    size="xs"
                    color="tertiary"
                    iconLeading={HelpCircle}
                    aria-label={OUTPUTS_HELP}
                    tooltip={OUTPUTS_HELP}
                  />
                </div>
                <div className="divide-y divide-secondary rounded-lg ring-1 ring-secondary ring-inset">
                  {OUTPUTS.map(({ key, label }) => (
                    <div className="flex items-center justify-between gap-4 px-3 py-3" key={key}>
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
                {outputs.hdmi && !hdmiDisplay && (
                  <p className={hint}>
                    No second display is connected: HDMI stays off until one is.
                  </p>
                )}
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-3 border-t border-secondary px-6 py-4">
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

const OUTPUTS_HELP =
  'Switched when this event takes the output. The Output panel can still change them.'

/** One file to import: its picture (an image) or type icon, name, type and size. */
function DeckFileRow({
  file,
  disabled,
  onRemove
}: {
  file: File
  disabled: boolean
  onRemove(): void
}): React.JSX.Element {
  const kind = deckFileKind(file.name)
  // The picture's address lives as long as the row.
  const picture = useCallback(
    (el: HTMLImageElement | null) => {
      if (!el) return
      const url = URL.createObjectURL(file)
      el.src = url
      return () => URL.revokeObjectURL(url)
    },
    [file]
  )
  return (
    <li className="flex items-center gap-3 rounded-md p-1">
      {kind === 'image' ? (
        <span className="h-9 w-16 flex-none overflow-hidden rounded-sm bg-tertiary ring-1 ring-secondary_alt ring-inset">
          <img ref={picture} alt="" className="size-full object-cover" />
        </span>
      ) : (
        <DeckThumbnail kind={kind} className="h-9 w-16" />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <Tip content={file.name}>
          <span className="truncate text-sm text-secondary" data-testid="new-event-file-name">
            {file.name}
          </span>
        </Tip>
        <span className="text-xs text-tertiary">{deckFileFacts(file)}</span>
      </span>
      <Button
        size="xs"
        color="tertiary"
        iconLeading={XClose}
        aria-label={`Remove ${file.name}`}
        isDisabled={disabled}
        onPress={onRemove}
      />
    </li>
  )
}

/** The chosen Canvas as a small frame of its own ratio, at most 72 px high. */
function CanvasFrame({ canvas }: { canvas: Canvas }): React.JSX.Element {
  const ratio = canvas.width / canvas.height
  return (
    <div
      className="flex items-center justify-center self-start rounded-sm text-center text-xs text-tertiary tabular-nums ring-1 ring-primary ring-inset"
      style={{ aspectRatio: ratio, width: `min(100%, ${4.5 * ratio}rem)` }}
      data-testid="new-event-canvas-frame"
    >
      <span>
        {canvas.width}×<wbr />
        {canvas.height}
      </span>
    </div>
  )
}
