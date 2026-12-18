import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Zoom } from '../../../shared/zoom'
import type { OutputMedia } from '../model'
import type { OutputAudio } from '../output-audio'
import { layerFor, type LayerSpec } from './layers'
import type { StreamSourceKind } from '../stream'
import { StreamLayer } from './StreamLayer'
import { PdfLayer } from './PdfLayer'
import { decodeLayerImage } from './pdf-page'
import { syncMedia, type MediaSyncState } from '../media-sync'

/** Crossfade length for a 'fade' transition (spec: 250 ms); the CSS animations match. */
export const FADE_MS = 250

interface Layer {
  key: number
  /** null = black (no image). */
  spec: LayerSpec | null
  fade: boolean
  /** Its first frame is ready (image decoded, video loaded), so it can go on screen without a black frame. */
  ready: boolean
  /** A video that failed to load or play: the layer shows its poster instead. */
  failed?: boolean
}

/** What a layer actually puts on screen (a failed video shows its poster image). */
export type ShownMedia = { kind: 'image' | 'video'; url: string } | null

/** How this window captures stream layers (web deck pages) and what it reports. */
export interface StreamOptions {
  canvas: { width: number; height: number }
  fps: number
  /** Bumped per captured id to capture again with a new source id. */
  generation?: (id: string) => number
  /** Each callback also gets what the layer captures: a web page (`tab`) or a slide show (`desktop`). */
  onFrame?: (id: string, source: StreamSourceKind) => void
  onEnded?: (id: string, source: StreamSourceKind) => void
  onFailed?: (id: string, failed: boolean) => void
  /** The layer paused its stream (HOLD, Freeze). */
  onPaused?: (id: string, source: StreamSourceKind) => void
  /** Accessible name of a stream layer (the operator monitor). */
  label?: string
}

interface Props {
  /** What to show; null = black. */
  media: OutputMedia | null
  fade: boolean
  /** Video sound; the Program monitor is always muted. */
  muted: boolean
  /** Audio output device for video (`setSinkId`); '' or missing = the default device. */
  sinkId?: string | null
  /**
   * The output's gain stage. When given, each video's sound goes through it (it
   * also owns the device, so `sinkId` is ignored); without it the video plays as is.
   */
  audio?: OutputAudio
  /** Class of each layer element (absolutely stacked by the caller's CSS). */
  layerClass: string
  /** Extra attributes for a layer's <img> (e.g. elementtiming). */
  imgAttrs?: (key: number, src: string) => Record<string, string>
  /** A layer is now on screen (cut) or fading in; a video once its first frame is presented. */
  onShown?: (key: number, media: ShownMedia) => void
  /** The newest layer covers everything: its transition is finished (null = black). */
  onSettled?: (spec: LayerSpec | null) => void
  /**
   * Capture settings for stream media. The stream's sound goes through `audio`
   * when given (output windows); without it the capture is video only.
   */
  stream?: StreamOptions
  /** Active zoom on this surface (used by vector PDF layers to sharpen the visible region). */
  zoom?: Zoom
  /** Called when a slide fails to load (kept old picture) or clears (null) on the next reveal. */
  onLoadError?: (message: string | null) => void
  /** Shown underneath until the first layer is ready (operator monitor standby card; never on outputs). */
  fallback?: ReactNode
}

const shownOf = (l: Layer): ShownMedia =>
  !l.spec
    ? null
    : l.spec.kind === 'stream'
      ? { kind: 'video', url: l.spec.poster ?? l.spec.url }
      : l.spec.kind === 'video' && !l.failed
        ? { kind: 'video', url: l.spec.url }
        : { kind: 'image', url: l.spec.poster ?? l.spec.url }

const DEFAULT_CANVAS = { width: 1920, height: 1080 }
const streamCb =
  (
    cb: ((id: string, source: StreamSourceKind) => void) | undefined,
    id: string,
    source: StreamSourceKind
  ) =>
  (): void =>
    cb?.(id, source)

/**
 * Longest a video layer may stay pending (neither `loadeddata` nor `error`)
 * before it gives up and shows its poster, so a stuck load never keeps the
 * previous slide, or the HDMI window's first show, waiting forever.
 */
export const PENDING_VIDEO_MS = 3000

/** Longest wait for a revealed video's first frame on screen before the layers under it go. */
const FIRST_FRAME_MS = 500

/**
 * Resolves once `v` has a frame on screen (requestVideoFrameCallback), or after
 * FIRST_FRAME_MS. `loadeddata` alone is not enough: the compositor can still
 * be a frame behind, and that frame would be the empty (black) layer.
 */
function framePresented(v: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, FIRST_FRAME_MS)
    v.requestVideoFrameCallback?.(() => {
      clearTimeout(t)
      resolve()
    })
  })
}

/**
 * Routes `v` to audio output `sinkId` ('' = default). A failure (device gone,
 * not allowed) is logged and the video keeps playing on the default device.
 */
function applySink(v: HTMLVideoElement, sinkId: string): void {
  const el = v as HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }
  el.setSinkId?.(sinkId).catch((e: unknown) =>
    console.warn(`[video] audio device could not be used, playing on the default device:`, e)
  )
}

/** Stops a video element and releases its media (it is about to be removed). */
function stop(v: HTMLVideoElement): void {
  v.onloadeddata = null
  v.onerror = null
  v.pause()
  v.removeAttribute('src')
  v.load()
}

/** Takes a layer's video out of the sound path (`audio` keeps it for reuse). */
function release(v: HTMLVideoElement, audio: OutputAudio | undefined): void {
  audio?.detach(v)
  stop(v)
}

/**
 * Stacked slide layers for Program. A new slide is added on top but stays
 * invisible (`data-state="pending"`) until its own first frame is ready (an
 * <img> decoded, a <video> at `loadeddata`); only then is it cut in or faded in
 * over the previous slide, which is removed afterwards. So Next never shows a
 * black frame between two slides, neither with Cut nor with Fade. The first
 * layer is always a cut.
 *
 * A video starts playing when it is revealed and holds its last frame at the
 * end. Each take plays once per window: coming back to a take already played
 * (after Black or KV) shows its poster, the last frame (see `layerFor`). A
 * newer slide supersedes any layer still pending: that layer is stopped and
 * removed at once, so it never shows or sounds.
 *
 * `fit` is a property of a layer, not part of its identity: when only the fit
 * of the media on top changes, the layer's `data-fit` is updated in place.
 */
export function SlideLayers({
  media,
  fade,
  muted,
  sinkId,
  audio,
  layerClass,
  imgAttrs,
  onShown,
  onSettled,
  stream,
  zoom,
  onLoadError,
  fallback = null
}: Props): React.JSX.Element {
  const [layers, setLayers] = useState<Layer[]>([])
  // Mirror of `layers` so reveal/drop can compute the next list synchronously.
  const current = useRef<Layer[]>([])
  const videos = useRef(new Map<number, HTMLVideoElement>())
  const audioRef = useRef(audio)
  useEffect(() => {
    audioRef.current = audio
  })
  /** Pending-timeout of each video layer that is not yet revealed. */
  const pendingTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  const clearPending = useCallback((key: number) => {
    const t = pendingTimers.current.get(key)
    if (t !== undefined) clearTimeout(t)
    pendingTimers.current.delete(key)
  }, [])
  const commit = useCallback(
    (next: Layer[]) => {
      // Videos of removed layers are stopped first (never heard or seen again).
      const keep = new Set(next.map((l) => l.key))
      for (const [key, v] of videos.current) {
        if (!keep.has(key)) {
          release(v, audioRef.current)
          videos.current.delete(key)
        }
      }
      for (const key of decoding.current) if (!keep.has(key)) decoding.current.delete(key)
      for (const [key, cancel] of decodeCancels.current) {
        if (!keep.has(key)) {
          cancel()
          decodeCancels.current.delete(key)
        }
      }
      for (const key of syncStates.current.keys()) {
        if (!keep.has(key)) syncStates.current.delete(key)
      }
      for (const key of [...pendingTimers.current.keys()]) if (!keep.has(key)) clearPending(key)
      current.current = next
      setLayers(next)
    },
    [clearPending]
  )
  const seq = useRef(0)
  /** Id of the newest layer (undefined before the first one; null = black). */
  const topId = useRef<string | null | undefined>(undefined)
  /** Takes this window has put on screen as video. */
  const played = useRef(new Set<number>())
  const decoding = useRef(new Set<number>())
  const decodeCancels = useRef(new Map<number, () => void>())
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  const shown = useRef(onShown)
  const settled = useRef(onSettled)
  const loadError = useRef(onLoadError)
  useEffect(() => {
    shown.current = onShown
    settled.current = onSettled
    loadError.current = onLoadError
  })

  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    const pending = timers.current
    const vids = videos.current
    const loading = pendingTimers.current
    const cancels = decodeCancels.current
    return () => {
      alive.current = false
      pending.forEach(clearTimeout)
      loading.forEach(clearTimeout)
      loading.clear()
      cancels.forEach((cancel) => cancel())
      cancels.clear()
      vids.forEach((v) => release(v, audioRef.current))
      vids.clear()
    }
  }, [])

  /**
   * Drops a pending layer whose image or PDF fallback could not be loaded so the last good
   * picture stays on screen, and reports the failure to the operator. When no earlier layer
   * is ready yet, still signals `onShown(key, null)` so an output window reports ready
   * instead of staying hidden over the desktop.
   */
  const failLoad = useCallback(
    (key: number, why: unknown) => {
      if (!alive.current) return
      const ls = current.current
      const l = ls.find((x) => x.key === key)
      if (!l || l.ready) return
      console.warn(
        `[slide] ${l.spec?.url ?? ''} could not be loaded, keeping previous picture:`,
        why
      )
      const hasReady = ls.some((x) => x.key !== key && x.ready)
      const keptPicture = ls.some((x) => x.key !== key && x.ready && x.spec !== null)
      commit(ls.filter((x) => x.key !== key))
      if (!hasReady) shown.current?.(key, null)
      loadError.current?.(
        keptPicture
          ? 'This slide could not be shown. Keeping the previous picture. Choose another slide or re-import the deck.'
          : 'This slide could not be shown. Choose another slide or re-import the deck.'
      )
    },
    [commit]
  )

  /** Marks a video layer as failed: it shows (and is revealed with) its poster. */
  const fail = useCallback(
    (key: number, why: unknown) => {
      const ls = current.current
      const l = ls.find((x) => x.key === key)
      if (!l || l.failed) return
      console.error(`[video] ${l.spec?.url} failed, showing its poster:`, why)
      clearPending(key)
      // A load that is still going on is dropped with it.
      const v = videos.current.get(key)
      if (v) release(v, audioRef.current)
      v?.remove() // its layer stays and shows the poster instead
      videos.current.delete(key)
      commit(ls.map((x) => (x.key === key ? { ...x, failed: true } : x)))
    },
    [commit, clearPending]
  )

  /** What each video layer last applied of its media clock. */
  const syncStates = useRef(new Map<number, MediaSyncState>())
  const syncState = useCallback((key: number): MediaSyncState => {
    let st = syncStates.current.get(key)
    if (!st) syncStates.current.set(key, (st = { seek: null }))
    return st
  }, [])

  const reveal = useCallback(
    (key: number) => {
      const ls = current.current
      const i = ls.findIndex((l) => l.key === key)
      if (i < 0 || ls[i].ready) return
      clearPending(key)
      // Keep only the newest visible layer underneath (the one to fade from);
      // older or superseded pending layers below are dropped.
      const below = ls.slice(0, i).filter((l) => l.ready)
      const prev = below[below.length - 1]
      const layer = { ...ls[i], ready: true }
      commit([...(prev ? [{ ...prev, fade: false }] : []), layer, ...ls.slice(i + 1)])
      loadError.current?.(null)
      const v = videos.current.get(key)
      let covers = Promise.resolve()
      if (layer.spec?.kind === 'video' && !layer.failed && v) {
        played.current.add(layer.spec.take ?? -1)
        const clock = layer.spec.clock
        // A media deck's video plays on the shared clock; any other video just plays.
        const started = clock ? syncMedia(v, clock, syncState(key)) : v.play()
        started?.catch((e: unknown) => fail(key, e))
        // A video layer is see-through (CSS) until its first frame is on screen,
        // so the slide underneath stays visible until then, never a black frame.
        covers = framePresented(v)
      }
      // Drop what is underneath once the new layer fully covers it.
      void covers.then(() => {
        if (!alive.current) return
        // On screen now (a video with its first frame), e.g. for `outputReady`.
        shown.current?.(layer.key, shownOf(layer))
        const t = setTimeout(
          () => {
            timers.current.delete(t)
            commit(current.current.filter((l) => l.key >= key))
            if (current.current.at(-1)?.key === key) settled.current?.(layer.spec)
          },
          layer.fade ? FADE_MS + 50 : 50
        )
        timers.current.add(t)
      })
    },
    [commit, fail, clearPending, syncState]
  )

  // A stable key for `media` (callers build a new object on every render).
  const mediaKey = media ? JSON.stringify(media) : null
  useEffect(() => {
    const m = mediaKey ? (JSON.parse(mediaKey) as OutputMedia) : null
    const spec = layerFor(m, played.current, topId.current ?? null)
    const id = spec?.id ?? null
    if (id === topId.current) {
      // Same media, another fit (the deck's Fit changed while it is live): update
      // that layer in place. No new layer, no fade, and a <video> stays the same
      // element, so it keeps playing.
      const ls = current.current
      const i = ls.map((l) => l.spec?.id ?? null).lastIndexOf(id)
      const at = i >= 0 ? ls[i].spec : null
      // A stream's poster (new snapshot) and pause (Freeze, HOLD) also change in place.
      if (
        spec &&
        at &&
        (at.fit !== spec.fit ||
          at.poster !== spec.poster ||
          at.paused !== spec.paused ||
          JSON.stringify(at.clock) !== JSON.stringify(spec.clock))
      ) {
        const next = {
          ...at,
          fit: spec.fit,
          poster: spec.poster,
          paused: spec.paused,
          clock: spec.clock
        }
        commit(ls.map((l, j) => (j === i ? { ...l, spec: next } : l)))
        // The operator's play, pause, seek or loop reaches the playing video in place.
        const v = videos.current.get(ls[i].key)
        if (spec.clock && v && ls[i].ready && !ls[i].failed) {
          syncMedia(v, spec.clock, syncState(ls[i].key))?.catch((e: unknown) => fail(ls[i].key, e))
        }
      }
      return
    }
    const first = topId.current === undefined
    topId.current = id
    const key = ++seq.current
    // Pending layers are superseded by this one: they are stopped and removed now.
    commit([
      ...current.current.filter((l) => l.ready),
      { key, spec, fade: fade && !first, ready: false }
    ])
    // Black needs no decoding.
    if (spec === null) reveal(key)
  }, [mediaKey, fade, reveal, commit, fail, syncState])

  /** Decodes the layer's own <img>; a failed image keeps the last good picture instead of black. */
  const decode = (key: number) => (img: HTMLImageElement | null) => {
    if (!img || decoding.current.has(key)) return
    decoding.current.add(key)
    const cancel = decodeLayerImage(
      img,
      () => {
        decodeCancels.current.delete(key)
        reveal(key)
      },
      (e) => {
        decodeCancels.current.delete(key)
        failLoad(key, e)
      }
    )
    decodeCancels.current.set(key, cancel)
  }

  // The sink each video element was last routed to (a new element is on the default).
  const sinks = useRef(new WeakMap<HTMLVideoElement, string>())
  const sink = sinkId ?? ''
  const route = useCallback((v: HTMLVideoElement, id: string) => {
    if (audioRef.current) return // the gain stage owns the device
    if ((sinks.current.get(v) ?? '') === id) return
    sinks.current.set(v, id)
    applySink(v, id)
  }, [])
  // A device change reaches the videos already playing, too.
  useEffect(() => {
    videos.current.forEach((v) => route(v, sink))
  }, [sink, route])

  /** Starts the pending timeout of a video layer that is not revealed yet (once). */
  const armPending = (key: number): void => {
    const l = current.current.find((x) => x.key === key)
    if (!l || l.ready || l.failed || pendingTimers.current.has(key)) return
    pendingTimers.current.set(
      key,
      setTimeout(() => {
        pendingTimers.current.delete(key)
        fail(key, `no first frame within ${PENDING_VIDEO_MS} ms`)
      }, PENDING_VIDEO_MS)
    )
  }

  /**
   * Puts a video into its layer. The element is not rendered by React: with `audio` it must be
   * reused from take to take (see OutputAudio). Runs on every render.
   */
  const videoRef = (key: number, url: string) => (layer: HTMLDivElement | null) => {
    if (!layer) return
    let v = videos.current.get(key)
    if (!v) {
      v = audio?.reuse() ?? document.createElement('video') // main-window-only: a detached video element is adopted by whichever document it is appended to
      // A reused element still carries the last clip's settings.
      v.loop = false
      v.volume = 1
      v.playbackRate = 1
      // Sound through Web Audio is silent for a cross-origin video without CORS.
      v.crossOrigin = audio ? 'anonymous' : null
      v.playsInline = true
      v.preload = 'auto'
      v.muted = muted
      v.onloadeddata = () => reveal(key)
      v.onerror = (): void => {
        const err = v?.error
        fail(key, err?.message || `media error ${err?.code ?? '?'}`)
      }
      v.src = url
      videos.current.set(key, v)
      layer.appendChild(v)
    }
    v.muted = muted
    audio?.attach(v)
    route(v, sink)
    armPending(key)
  }

  const hasReady = layers.some((l) => l.ready)

  return (
    <>
      {!hasReady && fallback}
      {layers.map((l) => (
        <div
          key={l.key}
          className={layerClass}
          data-state={!l.ready ? 'pending' : l.fade ? 'fade' : 'shown'}
          data-kind={
            l.spec?.kind === 'stream'
              ? 'stream'
              : l.spec?.kind === 'video' && !l.failed
                ? 'video'
                : undefined
          }
          data-fit={l.spec?.fit}
          ref={l.spec?.kind === 'video' && !l.failed ? videoRef(l.key, l.spec.url) : undefined}
        >
          {l.spec?.kind === 'stream' && l.spec.source && l.spec.deckId ? (
            <StreamLayer
              source={l.spec.source}
              id={l.spec.deckId}
              poster={l.spec.poster ?? l.spec.url}
              paused={!!l.spec.paused}
              canvas={stream?.canvas ?? DEFAULT_CANVAS}
              fps={stream?.fps ?? 30}
              audio={audio}
              muted={muted}
              generation={stream?.generation?.(l.spec.deckId) ?? 0}
              onReady={() => reveal(l.key)}
              onFrame={streamCb(stream?.onFrame, l.spec.deckId, l.spec.source)}
              onEnded={streamCb(stream?.onEnded, l.spec.deckId, l.spec.source)}
              onFailed={(f) => stream?.onFailed?.(l.spec?.deckId ?? '', f)}
              onPaused={streamCb(stream?.onPaused, l.spec.deckId, l.spec.source)}
              label={stream?.label}
            />
          ) : l.spec?.kind === 'pdf' ? (
            <PdfLayer
              url={l.spec.url}
              page={l.spec.page ?? 1}
              poster={l.spec.poster ?? l.spec.url}
              fit={l.spec.fit}
              zoom={zoom}
              onReady={() => reveal(l.key)}
              onError={(e) => failLoad(l.key, e)}
            />
          ) : (
            l.spec &&
            (l.spec.kind !== 'video' || l.failed) && (
              <img
                src={l.spec.poster ?? l.spec.url}
                alt=""
                draggable={false}
                ref={decode(l.key)}
                {...imgAttrs?.(l.key, l.spec.poster ?? l.spec.url)}
              />
            )
          )}
        </div>
      ))}
    </>
  )
}
