import type { Canvas } from '../../shared/canvas'
import type { CropRect } from '../../shared/crop'
import type { UnderOutput } from './placement'

/** Where the slideshow is: slide index, animation step inside it, and the slide's click count. */
export interface EnginePosition {
  deckId: string
  index: number
  step: number
  clicks: number
}

/** Where a Next or Prev left the show; null from an engine that only reports it afterwards. */
export type Reached = Pick<EnginePosition, 'index' | 'step'> | null

export interface EngineError {
  deckId?: string
  message: string
}

/** One open slideshow of one deck, in its own window. */
export interface EngineSession {
  deckId: string
  windowId: string
  /** Windows: mirror HWND for cursor-free capture; null = mirror failed (never fall back to windowId); undefined = no separate mirror. */
  captureId?: string | null
  /** macOS: the slide inside the captured window (the capture includes the title bar); absent = whole window. */
  crop?: CropRect
  next(): Promise<Reached>
  prev(): Promise<Reached>
  goto(index: number): Promise<void>
  close(): Promise<void>
}

export interface SlideShowEngine {
  open(deckId: string, file: string, canvas: Canvas): Promise<EngineSession>
  on(ev: 'position', cb: (p: EnginePosition) => void): void
  on(ev: 'error', cb: (e: EngineError) => void): void
  on(ev: 'exited', cb: () => void): void
  on(ev: 'mirrorFailed', cb: (deckId: string) => void): void
  /** Liveness check for the manager's heartbeat; never replies when the engine hangs. */
  ping(): Promise<void>
  /** Windows: where show windows sit (physical px), and the one directly under the output window. */
  setPlacement?(x: number, y: number, live: UnderOutput | null): Promise<void>
  /** Windows: where the parked DWM mirror window sits (physical px). */
  setMirrorAt?(x: number, y: number): Promise<void>
  /** Opens the deck's working copy in a normal (editing) window of the presentation program. */
  edit(file: string): Promise<void>
  /** Close everything and stop the engine process; a later `open` starts it again. */
  shutdown(): Promise<void>
}
