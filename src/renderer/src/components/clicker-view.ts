import { clickerNote, type ClickerStatus } from '../../../shared/clicker'

export type ChipState = 'off' | 'free' | 'ready' | 'taken'

const TURN_OFF = 'Clicker keys work in other apps. Click to turn off.'

/** The header chip: whether other apps get the clicker keys right now, and what a click does. */
export function chipView(s: ClickerStatus): { state: ChipState; label: string; title: string } {
  if (!s.enabled)
    return {
      state: 'off',
      label: 'Clicker off',
      title: 'Clicker works only while Bridgecast is focused. Click to turn on.'
    }
  if (!s.onAir)
    return {
      state: 'free',
      label: 'Keys free',
      title: 'Nothing is on air, so clicker keys go to other apps. Click to turn the clicker off.'
    }
  if (s.active) return { state: 'taken', label: 'Keys taken', title: TURN_OFF }
  return { state: 'ready', label: 'Clicker', title: TURN_OFF }
}

/** The lines under the key toggles in Settings. */
export function keyNotes(s: ClickerStatus): string[] {
  if (!s.enabled) return []
  const notes: (string | null)[] = [
    s.keys.includes('b') || s.keys.includes('period')
      ? 'B and . cannot be typed in other apps while Bridgecast is in the background.'
      : null,
    s.keys.length === 0 ? 'No keys are selected, so nothing is taken.' : null,
    s.mode === 'exclusive' ? 'An app running as administrator still gets these keys.' : null,
    s.problem,
    clickerNote(s)
  ]
  return notes.filter((n): n is string => !!n)
}
