/** Longer than a slide show window needs to be painted for the first time. */
export const BLACK_WAIT_MS = 500
/** The brightest colour (0 to 255) that still counts as black. */
const DARK = 16
const [WIDTH, HEIGHT] = [96, 54]

/** The slide's still and the live picture are compared in the same small size. */
function isBlack(picture: CanvasImageSource): boolean {
  const c = new OffscreenCanvas(WIDTH, HEIGHT).getContext('2d', { willReadFrequently: true })
  if (!c) return false
  c.imageSmoothingQuality = 'medium'
  c.drawImage(picture, 0, 0, WIDTH, HEIGHT)
  return c.getImageData(0, 0, WIDTH, HEIGHT).data.every((v, i) => i % 4 === 3 || v <= DARK)
}

/** A black show is right while clicks still have to bring the slide's content, or on a black slide. */
async function mayBeBlack(deckId: string, still: string): Promise<boolean> {
  const { airEvent, shown } = (await window.api.getSession()).state
  const decks = airEvent ? await window.api.listDecks(airEvent) : []
  const slide = decks.find((d) => d.id === deckId)?.slides[shown?.index ?? 0]
  if ((slide?.clicks ?? 0) > (shown?.step ?? 0)) return true
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.src = still
  await img.decode()
  return isBlack(img)
}

/**
 * Looks at each picture of a slide show until one may go on air. A window that Windows has not
 * painted yet is captured black: the slide's still stays on air instead. `late` is called when a
 * picture that looked black turns out to be right.
 */
export function awaitPainted(
  deckId: string,
  still: () => string,
  late: () => void
): (picture: CanvasImageSource) => boolean {
  let good = false
  let timer: ReturnType<typeof setTimeout> | undefined
  return (picture) => {
    good ||= !isBlack(picture)
    if (good) clearTimeout(timer)
    else {
      timer ??= setTimeout(() => {
        mayBeBlack(deckId, still()).then(
          (right) => {
            if (!right || good) return
            good = true
            late()
          },
          (e: unknown) => console.warn('[stream] a black picture could not be checked:', e)
        )
      }, BLACK_WAIT_MS)
    }
    return good
  }
}

/** Resolves once the slide show playing in `v` has a picture that may go on air. */
export function showPainted(
  v: HTMLVideoElement,
  deckId: string,
  still: () => string
): Promise<void> {
  return new Promise((resolve) => {
    const painted = awaitPainted(deckId, still, resolve)
    const look = (): void => {
      if (painted(v)) resolve()
      else v.requestVideoFrameCallback?.(look)
    }
    look()
  })
}
