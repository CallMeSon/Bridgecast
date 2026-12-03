// Decides whether a layout change after a window resize is only the resize. No DOM.
export interface ResizeFacts {
  /** There is a baseline at all (null baseline = modified until applied). */
  hasBaseline: boolean
  /** The screen was unmodified before the resize began. */
  cleanBefore: boolean
  /** The dock host has another size than when the baseline was taken. */
  hostChanged: boolean
  /** The user dragged a sash or added, removed or moved a panel since the resize began. */
  touchedInWindow: boolean
  /** Same panels in the same places: only sizes differ. */
  sameShape: boolean
}

export function rebaselineAfterResize(f: ResizeFacts): boolean {
  return f.hasBaseline && f.cleanBefore && f.hostChanged && !f.touchedInWindow && f.sameShape
}
