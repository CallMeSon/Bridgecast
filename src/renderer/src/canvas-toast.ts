import { useSyncExternalStore } from 'react'
import type { Canvas } from '../../shared/canvas'

/** The sentence of the toast after a canvas change: the size now in force. */
export const canvasChangedText = (c: Canvas): string => `Canvas changed to ${c.width}×${c.height}`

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
export function showCanvasToast(c: Canvas): void {
  current = { id: ++seq, text: canvasChangedText(c) }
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
