import { sanitizeCanvas, type Canvas } from '../../shared/canvas'

export const sameCanvas = (a: Canvas | null, b: Canvas | null): boolean =>
  a === b || (!!a && !!b && a.width === b.width && a.height === b.height)

export type CustomCommitTrigger = 'enter' | 'choose' | 'blur'

export type CustomCommitResult =
  | { kind: 'noop' }
  | { kind: 'invalid' }
  | { kind: 'round-only'; canvas: Canvas }
  | { kind: 'apply'; canvas: Canvas; rounded: boolean }

/**
 * Decides what committing the Custom Width/Height fields should do.
 * Missing width or height is a no-op so the missing-field hint stays. Explicit
 * `enter` and `choose` always retry a valid size that has not reached `value`
 * (for example after a failed save); `blur` skips re-sending the size already
 * sent in `inFlight`.
 */
export function decideCustomCommit(input: {
  width: string
  height: string
  value: Canvas | null
  inFlight: Canvas | null
  trigger: CustomCommitTrigger
}): CustomCommitResult {
  const { width, height, value, inFlight, trigger } = input
  if (!width || !height) return { kind: 'noop' }
  const rawW = Number(width)
  const rawH = Number(height)
  const canvas = sanitizeCanvas({ width: rawW, height: rawH })
  if (!canvas) return { kind: 'invalid' }
  const rounded = canvas.width !== rawW || canvas.height !== rawH
  if (sameCanvas(canvas, value)) {
    return rounded ? { kind: 'round-only', canvas } : { kind: 'noop' }
  }
  if (trigger === 'blur' && sameCanvas(canvas, inFlight)) return { kind: 'noop' }
  return { kind: 'apply', canvas, rounded }
}
