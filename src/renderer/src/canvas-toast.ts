import { useSyncExternalStore } from 'react'
import type { Canvas } from '../../shared/canvas'
import type { ProgramState } from '../../shared/program'

/**
 * Whether Program and the outputs currently use `eventId`'s canvas: always when
 * nothing is on air (STANDBY, or Black over nothing), and otherwise only when
 * `eventId` is the event on air. Matches `AppState.resolveAir`.
 */
export function eventOwnsCanvas(
  s: Pick<ProgramState, 'shown' | 'kv' | 'black' | 'kvUrl' | 'airEvent'>,
  eventId: string
): boolean {
  const onAir = Boolean(s.shown) || (s.kv && !s.black && s.kvUrl !== null)
  return !onAir || s.airEvent === eventId
}

/**
 * The sentence of the toast after a canvas change: the size now in force on Program,
 * or the event it was saved for when another event is on air.
 */
export function canvasChangedText(c: Canvas, savedForEvent?: string): string {
  return savedForEvent
    ? `Canvas for ${savedForEvent} set to ${c.width}×${c.height}`
    : `Canvas changed to ${c.width}×${c.height}`
}

/** The toast on screen; a new `id` shows it again even with the same text. */
export interface CanvasToast {
  id: number
  text: string
}

let current: CanvasToast | null = null
let seq = 0
const listeners = new Set<() => void>()

const emit = (): void => listeners.forEach((l) => l())

/** Says that the canvas changed. Held outside React: the picker may close before the toast ends. */
export function showCanvasToast(c: Canvas, savedForEvent?: string): void {
  current = { id: ++seq, text: canvasChangedText(c, savedForEvent) }
  emit()
}

export function hideCanvasToast(): void {
  if (!current) return
  current = null
  emit()
}

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const canvasToast = (): CanvasToast | null => current

export const useCanvasToast = (): CanvasToast | null => useSyncExternalStore(subscribe, canvasToast)
