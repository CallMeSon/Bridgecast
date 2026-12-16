import { useEffect, useId, useRef, useState } from 'react'
import { AlertCircle } from './icons'
import {
  CANVAS_DISPLAY_TOO_LARGE,
  CANVAS_INVALID,
  CANVAS_NO_HDMI,
  CANVAS_PRESET_NAMES,
  CANVAS_PRESETS,
  canvasLabel,
  displayCanvas,
  type Canvas
} from '../../../shared/canvas'
import type { DisplayInfo } from '../../../shared/displays'
import { canvasChangeConfirm } from '../../../shared/omt'
import { decideCustomCommit, sameCanvas, type CustomCommitTrigger } from '../canvas-picker'
import { showCanvasToast } from '../canvas-toast'
import { errorMessage } from '../model'
import { RadioButtonBase } from './ui-v2/base/radio-buttons/radio-buttons'
import { Button } from './ui-v2/base/buttons/button'
import { InputBase } from './ui-v2/base/input/input'
import { HintText } from './ui-v2/base/input/hint-text'
import { PopStatus } from './ui-v2/patterns/pop-status'

interface PickerProps {
  /** The canvas in force; null = "Use default" (an event without an override). */
  value: Canvas | null
  /** Offer "Use default" (events only; the machine default always has a size). */
  allowDefault: boolean
  /** The HDMI target display, or null when none is connected. */
  hdmiDisplay: DisplayInfo | null
  onChange(c: Canvas | null): void
}

const size = (c: Canvas): string => `${c.width}×${c.height}`

interface Option {
  key: string
  label: string
  /** The size in pixels; it leads the row when there is one, the label sits under it. */
  meta?: string
  /** Why the option cannot be used; shown in the row, which is disabled. */
  unavailable?: string
  canvas: Canvas | null
}

/**
 * Canvas size choice: Use default, the presets and Match HDMI display as
 * pressed-state buttons (each is a Tab stop; Enter or Space chooses, which can
 * ask to confirm a change of what the audience sees), plus a Width and Height
 * pair for a custom size. The chosen button carries a check mark and weight,
 * not colour; when the canvas is none of them, the pair is labelled "current".
 * Custom sizes apply on Enter, on choosing Custom, or when focus leaves the group;
 * the hint asks for what is missing.
 * The "Canvas changed to" toast confirms every saved change (see CanvasSetting).
 */
export function CanvasPicker({
  value,
  allowDefault,
  hdmiDisplay,
  onChange
}: PickerProps): React.JSX.Element {
  const id = useId()
  const match = displayCanvas(hdmiDisplay)

  const options: Option[] = [
    ...(allowDefault ? [{ key: 'default', label: 'Use default', canvas: null }] : []),
    ...CANVAS_PRESETS.map((c) => ({
      key: `p${c.width}x${c.height}`,
      label: CANVAS_PRESET_NAMES[`${c.width}x${c.height}`] ?? 'Preset',
      meta: size(c),
      canvas: c
    })),
    {
      key: 'match',
      label: 'Match HDMI display',
      meta: match ? size(match) : undefined,
      // A connected display can still be over the pixel budget.
      unavailable: match ? undefined : hdmiDisplay ? CANVAS_DISPLAY_TOO_LARGE : CANVAS_NO_HDMI,
      canvas: match
    }
  ]

  // Exactly one thing is current: default, then a preset, then the display's size, else custom.
  const [customPicked, setCustomPicked] = useState(false)
  const current =
    value === null
      ? allowDefault
        ? 'default'
        : null
      : (options.find(
          (o) => o.key !== 'default' && o.key !== 'match' && sameCanvas(o.canvas, value)
        )?.key ?? (match && sameCanvas(match, value) ? 'match' : 'custom'))
  // Picked before its size is typed: nothing is applied yet, but it reads as chosen.
  const checked = customPicked ? 'custom' : current

  const baseW = value ? String(value.width) : ''
  const baseH = value ? String(value.height) : ''
  const [base, setBase] = useState(`${baseW}x${baseH}`)
  const [w, setW] = useState(baseW)
  const [h, setH] = useState(baseH)
  const [invalid, setInvalid] = useState(false)
  const [rounded, setRounded] = useState(false)
  const [focused, setFocused] = useState(false)
  // The custom size last sent: once the value matches it, it is confirmed as applied.
  const [sent, setSent] = useState<Canvas | null>(null)
  // The applied value changed (here or elsewhere): the fields show it, the error goes.
  if (base !== `${baseW}x${baseH}`) {
    setBase(`${baseW}x${baseH}`)
    setW(baseW)
    setH(baseH)
    setInvalid(false)
  }

  const choose = (o: Option): void => {
    setCustomPicked(false)
    setSent(null)
    if (!sameCanvas(o.canvas, value)) onChange(o.canvas)
  }

  const commit = (trigger: CustomCommitTrigger): void => {
    const res = decideCustomCommit({ width: w, height: h, value, inFlight: sent, trigger })
    if (res.kind === 'noop') return
    if (res.kind === 'invalid') {
      setInvalid(true)
      return
    }
    setInvalid(false)
    setW(String(res.canvas.width))
    setH(String(res.canvas.height))
    setRounded(res.kind === 'round-only' ? true : res.rounded)
    setSent(res.canvas)
    if (res.kind === 'apply') onChange(res.canvas)
  }

  const dirty = w !== baseW || h !== baseH
  const applied = !dirty && !!sent && sameCanvas(sent, value)
  const status = invalid
    ? null
    : checked === 'custom' && (!w || !h)
      ? { id: 'canvas-custom-hint', text: 'Fill in both width and height.' }
      : applied
        ? rounded
          ? {
              id: 'canvas-rounded',
              text: `Sizes are rounded down to even numbers: ${size(sent)}.`
            }
          : null
        : checked === 'custom' && (focused || dirty)
          ? { id: 'canvas-changing', text: `Changing canvas to ${w}×${h}…` }
          : null

  const errorId = `${id}-error`
  const statusId = `${id}-status`

  return (
    <div className="canvas-picker" data-testid="canvas-picker">
      <div className="canvas-opts" role="group" aria-label="Canvas size">
        {options.map((o) => (
          <button
            key={o.key}
            type="button"
            className="canvas-opt"
            aria-pressed={o.key === checked}
            disabled={!!o.unavailable}
            data-testid={`canvas-opt-${o.key}`}
            onClick={() => choose(o)}
          >
            <RadioButtonBase
              className="chk mt-0.5"
              isSelected={o.key === checked}
              isDisabled={!!o.unavailable}
            />
            <span className="txt">
              <span className="nm">{o.key.startsWith('p') && o.meta ? o.meta : o.label}</span>
              {o.key.startsWith('p') && <span className="sub">{o.label}</span>}
              {o.key === 'match' && o.meta && !o.unavailable && (
                <span className="sub">{o.meta}</span>
              )}
              {o.unavailable && <span className="sub">{o.unavailable}</span>}
            </span>
          </button>
        ))}
      </div>

      <div
        className="canvas-custom"
        role="group"
        aria-labelledby={`${id}-custom`}
        onBlur={(e) => {
          if (e.currentTarget.contains(e.relatedTarget)) return
          commit('blur')
        }}
      >
        <button
          type="button"
          className="canvas-custom-head"
          id={`${id}-custom`}
          aria-pressed={checked === 'custom'}
          data-testid="canvas-opt-custom"
          onClick={() => {
            setCustomPicked(true)
            commit('choose')
          }}
        >
          <RadioButtonBase className="chk" isSelected={checked === 'custom'} />
          <span className={checked === 'custom' ? 'on' : undefined}>
            Custom size{current === 'custom' ? ' (current)' : ''}
          </span>
        </button>
        <div className="canvas-custom-row">
          {(
            [
              ['Width', w, setW],
              ['Height', h, setH]
            ] as const
          ).map(([label, text, set], i) => (
            <div className="field" key={label}>
              <label htmlFor={`${id}-${i}`}>{label}</label>
              <InputBase
                size="sm"
                id={`${id}-${i}`}
                type="number"
                inputMode="numeric"
                value={text}
                placeholder={i === 0 ? '1920' : '1080'}
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? errorId : status ? statusId : undefined}
                data-testid={`canvas-${label.toLowerCase()}`}
                onFocus={() => {
                  setCustomPicked(true)
                  setFocused(true)
                }}
                onChange={(e) => {
                  set(e.target.value)
                  setSent(null)
                  setInvalid(false)
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return
                  e.preventDefault()
                  commit('enter')
                }}
                // Tabbing from Width to Height stays in the pair; leaving the Custom group commits.
                onBlur={(e) => {
                  if (e.currentTarget.closest('.canvas-custom-row')?.contains(e.relatedTarget))
                    return
                  setFocused(false)
                }}
              />
            </div>
          ))}
          <span className="px" aria-hidden="true">
            px
          </span>
        </div>
      </div>
      {/* Always mounted, so a screen reader hears what appears in it. */}
      <div aria-live="polite" className={status ? undefined : 'sr-only'}>
        {status && (
          <HintText id={statusId} size="sm" data-testid={status.id}>
            {status.text}
          </HintText>
        )}
      </div>
      {invalid && (
        <PopStatus
          tone="error"
          id={errorId}
          role="alert"
          testId="canvas-invalid"
          className="pop-error"
        >
          {CANVAS_INVALID}
        </PopStatus>
      )}
    </div>
  )
}

interface SettingProps extends Omit<PickerProps, 'onChange'> {
  /** The show is visible to the audience: ask before changing (see needsCanvasConfirm). */
  confirm: boolean
  /** Network (OMT or NDI) receivers are connected: the change also resets their picture, so ask even when nothing is on air. */
  networkReceivers?: boolean
  /** The machine canvas that "Use default" applies; shown in the confirm. */
  defaultCanvas?: Canvas | null
  /** Set when another event is on air so Program did not change: names the event saved for. */
  savedForEvent?: string
  /** Saves the canvas; a rejection is shown under the picker. */
  apply(c: Canvas | null): Promise<void>
}

/**
 * A CanvasPicker plus what every canvas change needs: the confirm while the
 * output shows something, and the error from a rejected save. Cancel leaves
 * everything as it was. Shared by the output popover and the event dialog.
 */
export function CanvasSetting({
  confirm: onAir,
  networkReceivers = false,
  defaultCanvas,
  savedForEvent,
  apply,
  ...picker
}: SettingProps): React.JSX.Element {
  const confirm = onAir || networkReceivers
  const [pending, setPending] = useState<{ canvas: Canvas | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Bumped on Cancel so the picker forgets what was typed.
  const [reset, setReset] = useState(0)
  // Counts confirmed changes that finished (saved or failed).
  const [settled, setSettled] = useState(0)
  const box = useRef<HTMLDivElement>(null)

  /** The current choice (or the first control): where focus belongs after the question. */
  const focusPicker = (): void => {
    const root = box.current
    const to =
      root?.querySelector<HTMLElement>('.canvas-opt[aria-pressed="true"]') ??
      root?.querySelector<HTMLElement>('.canvas-custom input') ??
      root?.querySelector<HTMLElement>('.canvas-opt:not(:disabled)')
    to?.focus()
  }

  // Asking: focus the safe answer (Cancel). Not `autoFocus`: React Aria delays it after a
  // virtual click, and an Escape pressed meanwhile would be lost.
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (pending) cancel.current?.focus()
  }, [pending])
  // Cancel or Esc: the picker was rebuilt, focus returns to it.
  useEffect(() => {
    if (reset > 0) focusPicker()
  }, [reset])
  // After Change canvas: the button that had focus is gone. `settled` only
  // moves once the save is over, so by now the picker shows the new canvas
  // (its option is the pressed one, which a screen reader reads); on an error
  // it still shows the old one and the error is announced by its alert.
  useEffect(() => {
    if (settled > 0) focusPicker()
  }, [settled])

  const run = async (c: Canvas | null): Promise<void> => {
    setError(null)
    try {
      await apply(c)
      // The size now in force: Use default is the machine canvas.
      const now = c ?? defaultCanvas
      if (now) showCanvasToast(now, savedForEvent)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  const dismiss = (): void => {
    setPending(null)
    setReset((n) => n + 1)
  }

  return (
    <div className="canvas-setting" ref={box}>
      {/* inert while asking: the question is the only thing to answer. */}
      <div inert={pending !== null}>
        <CanvasPicker
          key={reset}
          {...picker}
          onChange={(c) => {
            if (confirm) setPending({ canvas: c })
            else void run(c)
          }}
        />
      </div>
      {pending && (
        <div
          className="canvas-confirm"
          role="group"
          aria-label="Confirm canvas change"
          data-no-shortcuts
          data-testid="canvas-confirm"
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return
            e.stopPropagation()
            dismiss()
          }}
        >
          <AlertCircle aria-hidden="true" className="ph size-5" />
          <p>
            <strong>{canvasChangeConfirm(onAir, networkReceivers)}</strong>
            <span>
              New canvas:{' '}
              <span className="num">
                {pending.canvas
                  ? size(pending.canvas)
                  : defaultCanvas
                    ? canvasLabel({ ...defaultCanvas, origin: 'default' })
                    : 'default'}
              </span>
            </span>
          </p>
          <span className="actions">
            <Button
              color="primary-destructive"
              size="sm"
              data-testid="canvas-confirm-yes"
              onClick={() => {
                const c = pending.canvas
                setPending(null)
                void run(c).then(() => setSettled((n) => n + 1))
              }}
            >
              Change canvas
            </Button>
            <Button {...({ ref: cancel } as object)} color="secondary" size="sm" onClick={dismiss}>
              Cancel
            </Button>
          </span>
        </div>
      )}
      {error && (
        <PopStatus tone="error" role="alert" testId="canvas-error" className="pop-error">
          {error}
        </PopStatus>
      )}
    </div>
  )
}
