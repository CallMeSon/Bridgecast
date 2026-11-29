import type { Action } from './program'

export type ClickerKeyId =
  'pagedown' | 'right' | 'down' | 'pageup' | 'left' | 'up' | 'b' | 'period' | 'f5' | 'escape'

export interface ClickerKey {
  id: ClickerKeyId
  /** Windows virtual-key code (what key-bridge speaks). */
  vk: number
  /** Electron accelerator (the globalShortcut path). */
  accelerator: string
  label: string
  action: Action
}

const key = (
  id: ClickerKeyId,
  vk: number,
  accelerator: string,
  type: 'next' | 'prev' | 'toggleBlack',
  label = accelerator
): ClickerKey => ({ id, vk, accelerator, label, action: { type } })

/**
 * The keys a presentation clicker can drive while Bridgecast is in the background. The operator
 * picks which ones are taken; what each does is fixed.
 */
export const CLICKER_KEYS: readonly ClickerKey[] = [
  key('pagedown', 0x22, 'PageDown', 'next'),
  key('right', 0x27, 'Right', 'next'),
  key('down', 0x28, 'Down', 'next'),
  key('pageup', 0x21, 'PageUp', 'prev'),
  key('left', 0x25, 'Left', 'prev'),
  key('up', 0x26, 'Up', 'prev'),
  key('b', 0x42, 'B', 'toggleBlack'),
  key('period', 0xbe, '.', 'toggleBlack'),
  key('f5', 0x74, 'F5', 'toggleBlack'),
  key('escape', 0x1b, 'Escape', 'toggleBlack', 'Esc')
]

export const DEFAULT_CLICKER_KEYS: readonly ClickerKeyId[] = [
  'pagedown',
  'right',
  'down',
  'pageup',
  'left',
  'up'
]

/** Known ids once each, in table order. An empty list is a valid choice (nothing is taken). */
export function sanitizeClickerKeys(raw: unknown): ClickerKeyId[] {
  if (!Array.isArray(raw)) return [...DEFAULT_CLICKER_KEYS]
  return CLICKER_KEYS.filter((k) => raw.includes(k.id)).map((k) => k.id)
}

/** Settings > Clicker works when Bridgecast is in the background. On by default. */
export const DEFAULT_GLOBAL_CLICKER = true

export function sanitizeGlobalClicker(raw: unknown): boolean {
  return typeof raw === 'boolean' ? raw : DEFAULT_GLOBAL_CLICKER
}

/**
 * The keys are claimed only while the setting is on, the operator window exists, something is on
 * air and no Bridgecast window has focus (a focused window handles the keys itself, so a step never
 * happens twice).
 */
export function shouldRegisterClicker(i: {
  enabled: boolean
  operatorOpen: boolean
  bridgecastFocused: boolean
  onAir: boolean
}): boolean {
  return i.enabled && i.operatorOpen && i.onAir && !i.bridgecastFocused
}

export interface ClickerStatus {
  enabled: boolean
  /** The keys are claimed right now (Bridgecast is in the background). */
  active: boolean
  /** Labels of the keys another app (or the system) kept; empty when all were claimed. */
  failed: string[]
  /** Linux Wayland: the system may refuse global keys. */
  wayland: boolean
  /** A deck is shown on Program; off air the keys stay with other apps. */
  onAir: boolean
  /** The keys the operator picked. */
  keys: ClickerKeyId[]
  /** `exclusive`: the Windows keyboard hook; `shortcut`: Electron globalShortcut. */
  mode: 'exclusive' | 'shortcut'
  /** Why exclusive keys are not available although they should be, or null. */
  problem: string | null
}

/** The note under the switch: which keys another app kept, or why global keys may not work. */
export function clickerNote(s: ClickerStatus): string | null {
  if (!s.enabled) return null
  if (s.failed.length > 0) {
    const keys = s.failed.join(', ')
    return s.wayland
      ? `${keys} could not be claimed. This Linux session (Wayland) may not allow keys outside Bridgecast. The clicker still works while Bridgecast is focused.`
      : `${keys} could not be claimed: another app is using ${s.failed.length === 1 ? 'it' : 'them'}. The clicker still works while Bridgecast is focused.`
  }
  return null
}
