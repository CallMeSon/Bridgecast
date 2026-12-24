import { useEffect, useRef, useState } from 'react'
import type { ProgramState } from '../../shared/program'
import { slideUrl } from '../../shared/ipc'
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

/** Decodes `urls` in order until the budget is full; null when `live` turns false on the way. */
export async function decodeWithin<T extends Picture>(
  urls: readonly string[],
  picture: (url: string) => T,
  live: () => boolean
): Promise<Map<string, T> | null> {
  const keep = new Map<string, T>()
  let pixels = 0
  for (const url of urls) {
    const img = picture(url)
    // A picture that will not decode is reported by the layer that shows it.
    await img.decode().catch(() => undefined)
    if (!live()) return null
    pixels += img.naturalWidth * img.naturalHeight
    if (pixels > WARM_PIXELS) break
    keep.set(url, img)
  }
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
/** Probe only (B): both outputs report this slide, or three seconds have passed. */
function onOutputs(slide: string): Promise<void> {
  return new Promise((done) => {
    const channel = new BroadcastChannel('bridgecast-on-screen')
    const seen = new Set<string>()
    const end = (): void => {
      clearTimeout(timer)
      channel.close()
      done()
    }
    const timer = setTimeout(end, 3000)
    channel.onmessage = (e: MessageEvent<{ id: string; url: string }>) => {
      if (e.data.url.includes(slide) && seen.add(e.data.id).size === 2) end()
    }
  })
}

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
  const held = useRef(new Map<string, HTMLImageElement>())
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
    const urls = warmList(decks, deckId, index, step).map((s) =>
      posterWithVersion(slideUrl(s.deckId, s.file), versions.current(s.deckId))
    )
    const picture = (url: string): HTMLImageElement => {
      let img = held.current.get(url)
      if (!img) {
        img = new Image()
        img.src = url
        held.current.set(url, img)
      }
      return img
    }
    // Probe only (B): the neighbours wait until both outputs have the taken picture.
    const slide = decks.find((d) => d.id === deckId)?.slides[index]?.file
    const taken =
      import.meta.env.VITE_PROBE?.endsWith('b') && slide
        ? onOutputs(`${deckId}/${slide}`)
        : Promise.resolve()
    void taken
      .then(() => decodeWithin(urls, picture, () => live))
      .then((keep) => {
        if (keep) held.current = keep
      })
    return () => {
      live = false
    }
  }, [decks, deckId, index, version])
}
