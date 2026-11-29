export type Frame = { width: number; height: number; data: ArrayBuffer }

export type ClockTimers = {
  now: () => number
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeout: (id: ReturnType<typeof setTimeout>) => void
}

const realTimers: ClockTimers = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id)
}

/** Further behind than this many frames, the clock starts over instead of catching up. */
const MAX_LATE_FRAMES = 2

/**
 * Sends one frame per tick at a fixed rate. The newest pushed frame wins; with
 * no new frame the last one is sent again (a static slide must keep streaming
 * or receivers time out).
 *
 * Ticks follow absolute due times, not an interval: Windows timers step in 15.6 ms, so
 * setInterval(1000 / 30) fires only 21 times a second there. A late tick is made up by the
 * next one coming sooner; after a long stall nothing is made up (no burst of duplicates).
 */
export class FrameClock {
  private slot: Frame | null = null
  private last: Frame | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  /** When the pending tick is due. */
  private due = 0
  private sent = 0
  private dropped = 0

  constructor(
    private readonly fps: number,
    private readonly send: (f: Frame) => void,
    private readonly timers: ClockTimers = realTimers
  ) {}

  /** Latest-wins: replacing a frame that was never sent counts one drop. */
  push(f: Frame): void {
    if (this.slot) this.dropped++
    this.slot = f
  }

  start(): void {
    if (this.timer !== null) return
    this.due = this.timers.now() + 1000 / this.fps
    this.schedule()
  }

  stop(): void {
    if (this.timer === null) return
    this.timers.clearTimeout(this.timer)
    this.timer = null
  }

  stats(): { sent: number; dropped: number } {
    return { sent: this.sent, dropped: this.dropped }
  }

  private schedule(): void {
    const wait = Math.max(0, this.due - this.timers.now())
    this.timer = this.timers.setTimeout(() => {
      this.tick()
      if (this.timer === null) return // stopped while sending
      const period = 1000 / this.fps
      const now = this.timers.now()
      this.due += period
      if (now - this.due > MAX_LATE_FRAMES * period) this.due = now + period
      this.schedule()
    }, wait)
  }

  private tick(): void {
    const f = this.slot ?? this.last
    this.slot = null
    if (!f) return
    this.last = f
    this.sent++
    this.send(f)
  }
}
