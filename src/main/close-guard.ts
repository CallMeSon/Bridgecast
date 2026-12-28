/** How long the console page has to say the question is on screen before the next close goes through. */
export const ANSWER_MS = 2000

/**
 * What to do with a close of the console window: `close` it, `ask` (keep it and put the question
 * up), `wait` (keep it, the page was just asked) or `force` it (the page never answered).
 */
export type CloseStep = 'close' | 'ask' | 'wait' | 'force'

export interface CloseGuard {
  next(onAir: boolean): CloseStep
  /** The question is on screen: the page works, so the next close asks again. */
  shown(): void
  confirm(): void
}

/** Closing the console window on air asks first (`close_guard.rs` in the Rust app). */
export function createCloseGuard(now: () => number = () => performance.now()): CloseGuard {
  // When the page was last asked and has not answered yet.
  let askedAt: number | null = null
  let confirmed = false
  return {
    next(onAir: boolean): CloseStep {
      if (confirmed || !onAir) {
        askedAt = null
        return 'close'
      }
      if (askedAt === null) {
        askedAt = now()
        return 'ask'
      }
      return now() - askedAt < ANSWER_MS ? 'wait' : 'force'
    },
    shown(): void {
      askedAt = null
    },
    confirm(): void {
      confirmed = true
    }
  }
}
