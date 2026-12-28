import {
  CANVAS_INVALID,
  CANVAS_PRESET_NAMES,
  CANVAS_PRESETS,
  sanitizeCanvas,
  type Canvas
} from '../../shared/canvas'
import { VIDEO_EXTENSIONS_RE } from '../../shared/video-file'
import { IMAGE_EXTENSIONS_RE } from '../../shared/image-file'

/** Longest event name the New event dialog accepts (same cap the tab bar field had). */
export const EVENT_NAME_MAX = 60

export type EventNameCheck = { ok: true; name: string } | { ok: false; error: string }

/** Trims and checks a typed event name. Characters are counted as the person sees them. */
export function checkEventName(raw: string, existing: readonly string[] = []): EventNameCheck {
  const name = raw.trim()
  if (!name) return { ok: false, error: 'Type a name for the event.' }
  if ([...name].length > EVENT_NAME_MAX) {
    return { ok: false, error: `Use ${EVENT_NAME_MAX} characters or fewer.` }
  }
  const lower = name.toLocaleLowerCase()
  if (existing.some((e) => e.trim().toLocaleLowerCase() === lower)) {
    return { ok: false, error: 'An event with this name already exists. Pick another name.' }
  }
  return { ok: true, name }
}

/** What the New event dialog needs to know about a picked file. */
export interface DeckFileLike {
  name: string
  size: number
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * Adds picked or dropped files to the dialog's list: only PPTX, PPT, PDF, image and video files are
 * kept, a file already listed (same name and size) is not added twice, and the list stays in natural
 * name order ("2 Opening" before "10 Closing"). `skipped` counts the files that cannot be imported.
 */
export function addDeckFiles<T extends DeckFileLike>(
  current: readonly T[],
  added: readonly T[]
): { files: T[]; skipped: number } {
  const files = [...current]
  let skipped = 0
  for (const f of added) {
    if (
      !/\.(pptx?|pdf)$/i.test(f.name) &&
      !VIDEO_EXTENSIONS_RE.test(f.name) &&
      !IMAGE_EXTENSIONS_RE.test(f.name)
    ) {
      skipped++
      continue
    }
    if (files.some((x) => x.name === f.name && x.size === f.size)) continue
    files.push(f)
  }
  files.sort((a, b) => byName.compare(a.name, b.name))
  return { files, skipped }
}

/** The row icon of a listed file (`DeckThumbnail`); an image shows its own picture. */
export function deckFileKind(name: string): 'image' | 'video' | 'pdf' | 'ppt' {
  if (IMAGE_EXTENSIONS_RE.test(name)) return 'image'
  if (VIDEO_EXTENSIONS_RE.test(name)) return 'video'
  return /\.pdf$/i.test(name) ? 'pdf' : 'ppt'
}

/** A listed file's type and size, for example "PPTX · 2.4 MB". */
export function deckFileFacts({ name, size: bytes }: DeckFileLike): string {
  const type = name.slice(name.lastIndexOf('.') + 1).toUpperCase()
  const units = ['B', 'KB', 'MB', 'GB']
  const at = bytes < 1 ? 0 : Math.min(units.length - 1, Math.floor(Math.log2(bytes) / 10))
  const n = bytes / 1024 ** at
  return `${type} · ${n.toFixed(at > 1 ? 1 : 0)} ${units[at]}`
}

const size = (c: Canvas): string => `${c.width}×${c.height}`

/** One entry of the New event dialog's Canvas list. */
export interface CanvasChoice {
  /** `default`, `match`, `custom`, or a preset as `WIDTHxHEIGHT`. */
  value: string
  label: string
  disabled?: boolean
}

/**
 * The Canvas list of the New event dialog: the machine default first (the event then follows
 * it), the presets, the HDMI display's own size and Custom. `display` is the HDMI target's
 * canvas, or null when no display is connected (or it is too large).
 */
export function canvasChoices(machine: Canvas | null, display: Canvas | null): CanvasChoice[] {
  return [
    { value: 'default', label: machine ? `Default (${size(machine)})` : 'Default' },
    ...CANVAS_PRESETS.map((c) => ({
      value: `${c.width}x${c.height}`,
      label: `${CANVAS_PRESET_NAMES[`${c.width}x${c.height}`] ?? 'Preset'} (${size(c)})`
    })),
    display
      ? { value: 'match', label: `Match HDMI display (${size(display)})` }
      : { value: 'match', label: 'Match HDMI display (not connected)', disabled: true },
    { value: 'custom', label: 'Custom size' }
  ]
}

/** What the New event dialog's Canvas list starts on: Full HD, whatever the machine default is. */
export const NEW_EVENT_CANVAS_CHOICE = '1920x1080'

export type CanvasChoiceResult = { ok: true; canvas: Canvas | null } | { ok: false; error: string }

/**
 * The canvas a choice stands for; null = follow the machine default. A custom size is rounded
 * down to even sides and checked like every other canvas.
 */
export function canvasOfChoice(
  choice: string,
  custom: { width: string; height: string },
  display: Canvas | null
): CanvasChoiceResult {
  if (choice === 'default') return { ok: true, canvas: null }
  const raw =
    choice === 'match'
      ? display
      : choice === 'custom'
        ? { width: Number(custom.width), height: Number(custom.height) }
        : (CANVAS_PRESETS.find((c) => `${c.width}x${c.height}` === choice) ?? null)
  const canvas = sanitizeCanvas(raw)
  return canvas ? { ok: true, canvas } : { ok: false, error: CANVAS_INVALID }
}
