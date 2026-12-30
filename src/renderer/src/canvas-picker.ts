import { canvasTooLarge, sanitizeCanvas, type Canvas } from '../../shared/canvas'

export const sameCanvas = (a: Canvas | null, b: Canvas | null): boolean =>
  a === b || (!!a && !!b && a.width === b.width && a.height === b.height)

export type CustomProposal =
  /** A field is missing. */
  | { kind: 'empty' }
  /** `now`: typing more digits cannot fix it, so say so at once. */
  | { kind: 'invalid'; now: boolean }
  /** `same`: nothing to change. `change`: ask the operator, never apply on its own. */
  | { kind: 'same' | 'change'; canvas: Canvas; rounded: boolean }

/** What the Custom Width and Height fields propose against the canvas in force. */
export function customProposal(
  width: string,
  height: string,
  value: Canvas | null
): CustomProposal {
  const w = Number(width)
  const h = Number(height)
  const tooBig = canvasTooLarge(w, h)
  if (!width || !height) return tooBig ? { kind: 'invalid', now: true } : { kind: 'empty' }
  const canvas = sanitizeCanvas({ width: w, height: h })
  if (!canvas) return { kind: 'invalid', now: tooBig }
  return {
    kind: sameCanvas(canvas, value) ? 'same' : 'change',
    canvas,
    rounded: canvas.width !== w || canvas.height !== h
  }
}
