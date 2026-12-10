import { kvOnAir, type ProgramState } from '../../shared/program'

/** The output display in physical screen pixels. */
export interface StageDisplay {
  x: number
  y: number
  width: number
  height: number
}

/** What a bridge puts directly under the output window: a show window and the output window's handle. */
export interface UnderOutput {
  windowId: string
  under: string
}

/** The native deck whose slide show the output's picture comes from (frozen or zoomed included), or null. */
export function nativeSource(s: ProgramState): string | null {
  if (s.black || kvOnAir(s) || s.shown?.playback !== 'native') return null
  return s.shown.deckId
}

/**
 * The deck whose PowerPoint window may be ABOVE the output window, or null. Only while Program really shows that
 * native deck live (not Black, KV, Freeze or Zoom, which only Bridgecast can draw), its engine is up, the output
 * display has exactly the Canvas pixels (else the Canvas is letterboxed by the output window), the show window
 * has that size too (else only Bridgecast draws the deck's fit), and the output window already shows that deck's
 * stream with its transition finished.
 */
export function raisedDeck(
  s: ProgramState,
  v: {
    display: { width: number; height: number } | null
    ready: (deckId: string) => boolean
    settled: string | null
    showSize: (deckId: string) => { width: number; height: number } | null
  }
): string | null {
  const id = nativeSource(s)
  if (!id || s.frozen || s.zoom.scale !== 1) return null
  if (v.display?.width !== s.canvas.width || v.display.height !== s.canvas.height) return null
  const show = v.showSize(id)
  if (show?.width !== s.canvas.width || show.height !== s.canvas.height) return null
  return v.settled === id && v.ready(id) ? id : null
}

/** Covers the zoom-out animation (150 ms) and the picture starting to move again after Freeze. */
export const RAISE_DELAY_MS = 300

/**
 * Windows: keeps the live native show on the output display, directly under the output window, and swaps the two
 * when `raisedDeck` allows it. Only Bridgecast's own window is moved in the Z order for the swap, so putting the
 * output back on top is immediate and works while PowerPoint hangs.
 */
export class ShowStage {
  private display: StageDisplay | null = null
  private settled: string | null = null
  private source: string | null = null
  /** The show window that is above the output window. */
  private up: string | null = null
  /** The bridge last confirmed (or is doing) this placement. */
  private placed = ''
  private ready = false
  private seq = 0
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private d: {
      state: () => ProgramState
      manager: {
        ready(deckId: string): boolean
        windowId(deckId: string): string | null
        showSize(deckId: string): { width: number; height: number } | null
        /** False when the shows could not be placed. */
        setPlacement(x: number, y: number, live: UnderOutput | null): Promise<boolean>
      }
      output: {
        /** Handle of the output window, null without one. */
        handle(): string | null
        toTop(): void
        /** Puts the output window directly below that window; false when it cannot. */
        below(windowId: string): boolean
      }
    }
  ) {}

  /** The output came up on (or moved to) a display, or is about to leave it (null): shows go down, then follow. */
  setDisplay(display: StageDisplay | null): Promise<void> {
    this.lower()
    this.display = display
    this.placed = ''
    return this.place()
  }

  /** The output window shows this deck's stream, transition finished; null = it was created again. */
  setSettled(deckId: string | null): void {
    this.settled = deckId
    this.update()
  }

  /** Call on every Program state and engine status change. */
  update(): void {
    const s = this.d.state()
    const source = nativeSource(s)
    // The output window builds a new layer for a new source: it has to report that one again.
    if (source !== this.source) {
      this.source = source
      this.settled = null
    }
    const want = this.wanted()
    if (this.up && this.up !== want) this.lower()
    void this.place()
    if (!want || !this.ready) this.cancel()
    else if (this.up !== want && !this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null
        const now = this.wanted()
        // Refused when the show is no longer topmost: the capture stays the picture until the next change.
        if (now && this.ready && this.d.output.below(now)) this.up = now
      }, RAISE_DELAY_MS)
    }
  }

  /** The show window that may be on top now. */
  private wanted(): string | null {
    const deck = raisedDeck(this.d.state(), {
      display: this.display,
      ready: (id) => this.d.manager.ready(id),
      settled: this.settled,
      showSize: (id) => this.d.manager.showSize(id)
    })
    return deck ? this.d.manager.windowId(deck) : null
  }

  private cancel(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private lower(): void {
    this.cancel()
    if (!this.up) return
    this.up = null
    this.d.output.toTop()
    this.placed = '' // directly under the output again, above whatever is between them now (a taskbar)
  }

  /** Puts the live show directly under the output window and every other show at the bottom. */
  private async place(): Promise<void> {
    const s = this.d.state()
    const windowId =
      this.display && s.shown?.playback === 'native' && this.d.manager.ready(s.shown.deckId)
        ? this.d.manager.windowId(s.shown.deckId)
        : null
    const under = this.d.output.handle()
    const live = windowId && under ? { windowId, under } : null
    const { x, y } = this.display ?? { x: 0, y: 0 }
    const key = JSON.stringify([x, y, live])
    if (key === this.placed) return
    this.placed = key
    this.ready = false
    if (live) this.d.output.toTop() // above a taskbar that came up, so the show lands above it too
    const seq = ++this.seq
    const ok = await this.d.manager.setPlacement(x, y, live)
    if (seq !== this.seq) return
    if (!ok) {
      this.placed = '' // tried again on the next change
      return
    }
    this.ready = live !== null
    if (this.ready) this.update()
  }
}
