import { useEffect, useRef, useState } from 'react'
import type { ProgramState } from '../../shared/program'
import { QUICK_SLIDES, slideUrl, thumbUrl } from '../../shared/ipc'
import type { DeckMeta } from '../../shared/types'
import { posterWithVersion } from './stream'

/**
 * Decoded pictures one window holds ahead: 32 Mpx is about 128 MB, so console, HDMI and network
 * output together stay under 400 MB. 15 slides of 1920x1080, or 3 of 3840x2160.
 */
const WARM_PIXELS = 32_000_000

interface Picture {
  naturalWidth: number
  naturalHeight: number
  decode(): Promise<void>
}

/** The pictures this window holds, by URL. */
let held = new Map<string, HTMLImageElement>()
const decoded = new WeakSet<Picture>()

/** Decoding a held picture again takes 0 to 4 ms; longer than this, and the browser dropped it. */
const KEPT_MS = 20
let kept = true
/** Whether the browser keeps decoded pictures: WebView2 sometimes does not, for a whole run. */
export const picturesKept = (): boolean => kept

/**
 * `decoding` for the <img> of a layer: `sync` when the window holds the picture decoded, so the layer
 * goes up at once (`decodeLayerImage`). Should the browser have dropped the pixels since, `sync` keeps
 * the old slide on screen until they are back, never an empty layer.
 */
export function layerDecoding(url: string): 'sync' | undefined {
  const img = QUICK_SLIDES && kept ? held.get(url) : undefined
  return img && decoded.has(img) ? 'sync' : undefined
}

/**
 * Slides before and after the one on air whose small version a window keeps loaded, beside those of
 * `warmList`.
 */
const SMALL_AROUND = 12

/** Small versions this window has loaded, by the URL of the full picture. */
let small = new Map<string, HTMLImageElement>()

/** The small version to show until `url` has decoded; none when that is not needed or not loaded. */
export function smallPicture(url: string): string | undefined {
  const img = small.get(url)
  return img?.complete && img.naturalWidth && !layerDecoding(url) ? img.src : undefined
}

/** Two slide changes closer than this are quick clicking. */
const QUICK_MS = 300
/** Quick clicking is over after this long without a change: well over the gap between two clicks. */
const QUICK_REST_MS = 250
let changedAt = -Infinity
let restAt = 0

/** How long full pictures still wait for the quick clicking to stop. */
export const quickWait = (): number => Math.max(0, restAt - performance.now())

/** Notes a slide change; the full pictures of a slide passed by quickly are never read. */
export function slideChanged(now = performance.now()): void {
  restAt = QUICK_SLIDES && now - changedAt < QUICK_MS ? now + QUICK_REST_MS : 0
  changedAt = now
}

/** Decodes `urls` in order until the budget is full; null when `live` turns false on the way. */
export async function decodeWithin<T extends Picture>(
  urls: readonly string[],
  picture: (url: string) => T,
  live: () => boolean
): Promise<Map<string, T> | null> {
  const keep = new Map<string, T>()
  let pixels = 0
  let again = Infinity
  for (const url of urls) {
    const img = picture(url)
    const from = decoded.has(img) ? performance.now() : null
    // A picture that will not decode is reported by the layer that shows it.
    await img.decode().then(
      () => decoded.add(img),
      () => undefined
    )
    if (!live()) return null
    // The quickest counts: one alone may have waited for another picture.
    if (from !== null) again = Math.min(again, performance.now() - from)
    pixels += img.naturalWidth * img.naturalHeight
    if (pixels > WARM_PIXELS) break
    keep.set(url, img)
  }
  if (again < Infinity) kept = again < KEPT_MS
  return keep
}

/**
 * The slide PNGs to decode ahead, most urgent first: the current one, three in the direction of
 * travel, one behind, and the first slide of the next and the previous deck.
 */
export function warmList(
  decks: readonly DeckMeta[],
  deckId: string,
  index: number,
  step: 1 | -1
): { deckId: string; file: string }[] {
  const at = decks.findIndex((d) => d.id === deckId)
  if (at < 0) return []
  const out: { deckId: string; file: string }[] = []
  const add = (deck: DeckMeta | undefined, i: number): void => {
    const slide = deck?.slides[i]
    if (deck && slide) out.push({ deckId: deck.id, file: slide.file })
  }
  for (const d of [0, step, 2 * step, 3 * step, -step]) add(decks[at], index + d)
  add(decks[at + 1], 0)
  add(decks[at - 1], 0)
  return out
}

/**
 * Keeps the neighbours of the slide on air decoded in this window, so a take finds its picture
 * ready. The URLs match `outputSource`'s, so the layer's <img> reuses the loaded image.
 */
export function useWarmSlides(
  state: ProgramState | null,
  versionOf: (deckId: string) => number
): void {
  const eventId = state?.airEvent ?? null
  const deckId = state?.shown?.deckId ?? state?.deckId ?? null
  const index = state?.shown?.index ?? state?.index ?? 0
  const version = deckId ? versionOf(deckId) : 0

  const [decks, setDecks] = useState<readonly DeckMeta[]>([])
  useEffect(() => {
    if (!eventId) return
    let fresh = true
    window.api.listDecks(eventId).then(
      (d) => fresh && setDecks(d),
      (e) => console.warn('[warm] decks could not be listed:', e)
    )
    return () => {
      fresh = false
    }
  }, [eventId, deckId, version])

  const last = useRef<{ deckId: string | null; index: number; step: 1 | -1 }>({
    deckId,
    index,
    step: 1
  })
  const versions = useRef(versionOf)
  useEffect(() => {
    versions.current = versionOf
  })
  useEffect(() => {
    if (!deckId) return
    const l = last.current
    const step = l.deckId === deckId && index !== l.index ? (index > l.index ? 1 : -1) : l.step
    last.current = { deckId, index, step }
    let live = true
    if (index !== l.index || deckId !== l.deckId) slideChanged()
    const urlOf = (id: string, url: string): string => posterWithVersion(url, versions.current(id))
    const ahead = warmList(decks, deckId, index, step)
    const urls = ahead.map((s) => urlOf(s.deckId, slideUrl(s.deckId, s.file)))
    if (QUICK_SLIDES) {
      const slides = decks.find((d) => d.id === deckId)?.slides ?? []
      const near = slides
        .slice(Math.max(0, index - SMALL_AROUND), index + SMALL_AROUND + 1)
        .map(({ file }) => ({ deckId, file }))
      small = new Map(
        [...ahead, ...near].map((s) => {
          const url = urlOf(s.deckId, slideUrl(s.deckId, s.file))
          const img = small.get(url) ?? new Image()
          if (!img.src) img.src = urlOf(s.deckId, thumbUrl(s.deckId, s.file))
          return [url, img]
        })
      )
    }
    const picture = (url: string): HTMLImageElement => {
      let img = held.get(url)
      if (!img) {
        img = new Image()
        img.src = url
        held.set(url, img)
      }
      return img
    }
    const round = (): void =>
      void decodeWithin(urls, picture, () => live).then((keep) => {
        if (keep) held = keep
      })
    const wait = quickWait()
    const later = wait ? setTimeout(round, wait) : undefined
    if (!wait) round()
    return () => {
      live = false
      clearTimeout(later)
    }
  }, [decks, deckId, index, version])
  useEffect(
    () => () => {
      held.clear()
      small.clear()
    },
    []
  )
}
