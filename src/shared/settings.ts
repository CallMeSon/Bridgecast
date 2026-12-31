import { sanitizeVolume } from './audio-levels'
import { sanitizeClickerKeys, sanitizeGlobalClicker, type ClickerKeyId } from './clicker'
import { DEFAULT_CANVAS, sanitizeCanvas, type Canvas } from './canvas'
import { sanitizeUpdates, type UpdateSettings } from './update'
import {
  sanitizeNdi,
  sanitizeOmt,
  type AudioRoute,
  type NdiSettings,
  type OmtSettings
} from './omt'

/**
 * Program fullscreen on a second display (HDMI, Windows "Extend"). `displayId`
 * is Electron's `Display.id` of the chosen screen; null = not chosen yet.
 */
export interface HdmiSettings {
  enabled: boolean
  displayId: number | null
}

/**
 * Sound of the HDMI output window (video slides and every other output sound).
 * `deviceId` is a `MediaDeviceInfo.deviceId` of an audio output; null = the
 * Windows default. `masterVolume` (0–100) applies to every output sound, on top
 * of each deck's own volume. `route` picks where the sound goes (this PC, OMT, both).
 */
export interface AudioSettings {
  deviceId: string | null
  /** Device the operator's Monitor plays on; null = same as `deviceId`. */
  monitorDeviceId: string | null
  muted: boolean
  masterVolume: number
  route: AudioRoute
  /** Operator Monitor: the operator window also plays the Program sound while an output does. */
  monitor: boolean
}

/**
 * Linux only: what happens to a PowerPoint file (.pptx/.ppt) when it is imported. `odp` converts
 * it to a LibreOffice presentation (.odp) that becomes the deck's working copy; `original` keeps
 * the PowerPoint file as imported. The imported file itself is always stored unchanged.
 */
export type PptImportFormat = 'odp' | 'original'

export const DEFAULT_PPT_IMPORT_FORMAT: PptImportFormat = 'odp'

export function sanitizePptImportFormat(raw: unknown): PptImportFormat {
  return raw === 'original' || raw === 'odp' ? raw : DEFAULT_PPT_IMPORT_FORMAT
}

/** Which program plays PowerPoint files (Tauri only). Read once at start: a change applies after a restart. */
export type PptPlayer = 'powerpoint' | 'bridgecast'

export function sanitizePptPlayer(raw: unknown): PptPlayer {
  return raw === 'bridgecast' ? 'bridgecast' : 'powerpoint'
}

/**
 * NDI and OMT send only the slide's own rectangle (no black bars of a Fit deck). On by default;
 * off sends the whole Canvas, for receivers that cannot handle a size change.
 */
export const DEFAULT_SEND_CONTENT_ONLY = true

export function sanitizeSendContentOnly(raw: unknown): boolean {
  return typeof raw === 'boolean' ? raw : DEFAULT_SEND_CONTENT_ONLY
}

/**
 * Linux: host web decks in the PC's own Chrome instead of the built-in browser (so Google
 * sign-in works). Off by default; read once at start, so a change applies after a restart.
 */
export const DEFAULT_WEB_CHROME = false

export function sanitizeWebChrome(raw: unknown): boolean {
  return typeof raw === 'boolean' ? raw : DEFAULT_WEB_CHROME
}

/** A named WebView2 browser profile for web decks (Rust app on Windows). */
export interface WebAccount {
  id: string
  name: string
}

export const DEFAULT_WEB_ACCOUNT_ID = 'default'
export const DEFAULT_WEB_ACCOUNT_NAME = 'Main account'
export const MAX_WEB_ACCOUNTS = 10
export const WEB_ACCOUNT_NAME_MAX = 40

const PROFILE_ID_RE = /^[a-zA-Z0-9-]{1,64}$/
const CONTROL_OR_FORMAT_RE =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/

export function isValidWebProfileId(id: unknown): id is string {
  return typeof id === 'string' && PROFILE_ID_RE.test(id)
}

/** Validates an account name; returns the user-facing error message or null when valid. */
export function validateWebAccountName(
  raw: string,
  existing: readonly WebAccount[],
  ignoreId?: string
): string | null {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return 'Enter a name.'
  if (CONTROL_OR_FORMAT_RE.test(trimmed)) {
    return 'Account name contains unsupported characters. Retype the name.'
  }
  if ([...trimmed].length > WEB_ACCOUNT_NAME_MAX) {
    return `Use ${WEB_ACCOUNT_NAME_MAX} characters or fewer.`
  }
  const lower = trimmed.toLowerCase()
  if (existing.some((a) => a.id !== ignoreId && a.name.toLowerCase() === lower)) {
    return 'An account with this name already exists.'
  }
  return null
}

function cleanWebAccountName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed.length === 0 || CONTROL_OR_FORMAT_RE.test(trimmed)) return null
  if ([...trimmed].length > WEB_ACCOUNT_NAME_MAX) return null
  return trimmed
}

export function defaultWebAccounts(): WebAccount[] {
  return [{ id: DEFAULT_WEB_ACCOUNT_ID, name: DEFAULT_WEB_ACCOUNT_NAME }]
}

/**
 * Sanitizes saved website accounts: "default" always exists, ids match Profiles.Folder,
 * names are 1–40 chars and case-insensitively unique, at most 10 accounts total.
 */
export function sanitizeWebAccounts(raw: unknown): WebAccount[] {
  if (!Array.isArray(raw)) return defaultWebAccounts()
  let defaultName = DEFAULT_WEB_ACCOUNT_NAME
  let hasDefault = false
  for (const item of raw) {
    if (isObject(item) && item.id === DEFAULT_WEB_ACCOUNT_ID) {
      const clean = cleanWebAccountName(item.name)
      if (clean) defaultName = clean
      hasDefault = true
      break
    }
  }
  const out: WebAccount[] = []
  const seenIds = new Set<string>()
  const seenNames = new Set<string>()
  if (!hasDefault) {
    out.push({ id: DEFAULT_WEB_ACCOUNT_ID, name: defaultName })
    seenIds.add(DEFAULT_WEB_ACCOUNT_ID)
    seenNames.add(defaultName.toLowerCase())
  }
  for (const item of raw) {
    if (out.length >= MAX_WEB_ACCOUNTS) break
    if (!isObject(item) || !isValidWebProfileId(item.id)) continue
    if (seenIds.has(item.id)) continue
    const isDef = item.id === DEFAULT_WEB_ACCOUNT_ID
    // Reserve the last slot for "default" if it has not appeared yet.
    if (!isDef && !seenIds.has(DEFAULT_WEB_ACCOUNT_ID) && out.length >= MAX_WEB_ACCOUNTS - 1) {
      continue
    }
    const name = isDef ? defaultName : cleanWebAccountName(item.name)
    if (!name) continue
    const lower = name.toLowerCase()
    if (!isDef && seenNames.has(lower)) continue
    if (isDef && seenNames.has(lower)) {
      // "default" always exists even if an earlier entry took its name.
      continue
    }
    seenIds.add(item.id)
    seenNames.add(lower)
    out.push({ id: item.id, name })
  }
  if (!seenIds.has(DEFAULT_WEB_ACCOUNT_ID)) {
    const fallback = seenNames.has(DEFAULT_WEB_ACCOUNT_NAME.toLowerCase())
      ? DEFAULT_WEB_ACCOUNT_ID
      : DEFAULT_WEB_ACCOUNT_NAME
    out.unshift({ id: DEFAULT_WEB_ACCOUNT_ID, name: fallback })
    if (out.length > MAX_WEB_ACCOUNTS) out.pop()
  }
  return out
}

export function sanitizeWebAccount(raw: unknown, accounts: readonly WebAccount[]): string {
  return typeof raw === 'string' && accounts.some((a) => a.id === raw)
    ? raw
    : DEFAULT_WEB_ACCOUNT_ID
}

/** The console header buttons the operator may hide. */
export const HEADER_BUTTONS = ['clicker', 'hdmi', 'omt', 'ndi', 'sound', 'canvas'] as const
export type HeaderButtonId = (typeof HEADER_BUTTONS)[number]

export function sanitizeHeaderHidden(raw: unknown): HeaderButtonId[] {
  return Array.isArray(raw) ? HEADER_BUTTONS.filter((id) => raw.includes(id)) : []
}

export interface Settings {
  /** Console header buttons not shown; empty = all shown. */
  headerHidden: HeaderButtonId[]
  hdmi: HdmiSettings
  /** Next/Prev may leave the live deck (see ProgramState.autoAdvance). Default off. */
  autoAdvance: boolean
  audio: AudioSettings
  /** Machine default output size; an event may override it (see resolveCanvas). */
  canvas: Canvas
  /** OMT network output. */
  omt: OmtSettings
  /** NDI network output. */
  ndi: NdiSettings
  /** OMT and NDI send only the slide without Fit bars (see DEFAULT_SEND_CONTENT_ONLY). */
  sendContentOnly: boolean
  /** Linux: convert imported PowerPoint files to .odp (default) or keep them as imported. */
  pptImportFormat: PptImportFormat
  pptPlayer: PptPlayer
  /** Linux: web decks run in the PC's Chrome (see DEFAULT_WEB_CHROME). */
  webChrome: boolean
  /** Named website accounts for web decks (Rust app on Windows). */
  webAccounts: WebAccount[]
  /** Account id currently in use for newly added web pages. */
  webAccount: string
  /** The clicker keys step the Program while Bridgecast is in the background. */
  globalClicker: boolean
  /** Which keys are taken then. */
  clickerKeys: ClickerKeyId[]
  updates: UpdateSettings
}

export const DEFAULT_HDMI: Readonly<HdmiSettings> = Object.freeze({
  enabled: false,
  displayId: null
})

export const DEFAULT_AUDIO: Readonly<AudioSettings> = Object.freeze({
  deviceId: null,
  monitorDeviceId: null,
  muted: false,
  masterVolume: 100,
  route: 'local',
  monitor: false
})

const AUDIO_ROUTES: readonly AudioRoute[] = ['local', 'omt', 'both']

/** Longest device id kept (real ids are about 64 characters). */
const MAX_DEVICE_ID = 512

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Any parsed JSON → valid HdmiSettings (a non-integer displayId becomes null). */
export function sanitizeHdmi(raw: unknown): HdmiSettings {
  const h = isObject(raw) ? raw : {}
  return {
    enabled: typeof h.enabled === 'boolean' ? h.enabled : DEFAULT_HDMI.enabled,
    displayId: Number.isSafeInteger(h.displayId) ? (h.displayId as number) : null
  }
}

const sanitizeDeviceId = (v: unknown): string | null =>
  typeof v === 'string' && v.length > 0 && v.length <= MAX_DEVICE_ID ? v : null

/** Any parsed JSON → valid AudioSettings (an empty or over-long device id becomes null, masterVolume is 0–100, an unknown route is 'local'). */
export function sanitizeAudio(raw: unknown): AudioSettings {
  const a = isObject(raw) ? raw : {}
  return {
    deviceId: sanitizeDeviceId(a.deviceId),
    monitorDeviceId: sanitizeDeviceId(a.monitorDeviceId),
    muted: typeof a.muted === 'boolean' ? a.muted : DEFAULT_AUDIO.muted,
    masterVolume: sanitizeVolume(a.masterVolume, DEFAULT_AUDIO.masterVolume),
    route: AUDIO_ROUTES.includes(a.route as AudioRoute)
      ? (a.route as AudioRoute)
      : DEFAULT_AUDIO.route,
    monitor: typeof a.monitor === 'boolean' ? a.monitor : DEFAULT_AUDIO.monitor
  }
}

/**
 * Saved audio plus a partial patch: only known keys present in `patch` are
 * taken, each through `sanitizeAudio`; an invalid value keeps the saved one.
 */
export function mergeAudio(saved: AudioSettings, patch: unknown): AudioSettings {
  if (!isObject(patch)) return saved
  const clean = sanitizeAudio(patch)
  const out: AudioSettings = { ...saved }
  for (const key of ['deviceId', 'monitorDeviceId'] as const) {
    if (key in patch && (patch[key] === '' || patch[key] === null || clean[key] !== null)) {
      out[key] = clean[key]
    }
  }
  if (typeof patch.muted === 'boolean') out.muted = clean.muted
  if (Number.isFinite(patch.masterVolume)) out.masterVolume = clean.masterVolume
  if (AUDIO_ROUTES.includes(patch.route as AudioRoute)) out.route = clean.route
  if (typeof patch.monitor === 'boolean') out.monitor = clean.monitor
  return out
}

/**
 * Any parsed JSON → valid Settings; each invalid field falls back to its
 * default. Unknown keys are dropped.
 */
export function sanitizeSettings(raw: unknown): Settings {
  const r = isObject(raw) ? raw : {}
  const webAccounts = sanitizeWebAccounts(r.webAccounts)
  return {
    headerHidden: sanitizeHeaderHidden(r.headerHidden),
    hdmi: sanitizeHdmi(r.hdmi),
    autoAdvance: typeof r.autoAdvance === 'boolean' ? r.autoAdvance : false,
    audio: sanitizeAudio(r.audio),
    canvas: sanitizeCanvas(r.canvas) ?? { ...DEFAULT_CANVAS },
    omt: sanitizeOmt(r.omt),
    ndi: sanitizeNdi(r.ndi),
    sendContentOnly: sanitizeSendContentOnly(r.sendContentOnly),
    pptImportFormat: sanitizePptImportFormat(r.pptImportFormat),
    pptPlayer: sanitizePptPlayer(r.pptPlayer),
    webChrome: sanitizeWebChrome(r.webChrome),
    webAccounts,
    webAccount: sanitizeWebAccount(r.webAccount, webAccounts),
    globalClicker: sanitizeGlobalClicker(r.globalClicker),
    clickerKeys: sanitizeClickerKeys(r.clickerKeys),
    updates: sanitizeUpdates(r.updates)
  }
}
