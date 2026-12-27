import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Zoom } from '../../../shared/zoom'
import type { OutputMedia } from '../model'
import type { OutputAudio } from '../output-audio'
import { layerFor, stillOf, type LayerSpec } from './layers'
import {
  FADE_MS,
  hasReadyLayer,
  initialLayerReveal,
  nextSettleAt,
  stepLayerReveal,
  type Layer,
  type LayerRevealEvent,
  type LayerRevealState,
  type ShownMedia
} from './layer-reveal'
import type { StreamSourceKind } from '../stream'
import { StreamLayer } from './StreamLayer'
import { PdfLayer } from './PdfLayer'
import { decodeLayerImage } from './pdf-page'
import { layerDecoding } from '../warm'
import { syncMedia, type MediaSyncState } from '../media-sync'

export { FADE_MS, type ShownMedia }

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

/** A video with no frame after this long shows its still until it has one. */
const STANDIN_VIDEO_MS = 150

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
  v.style.position = ''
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
  const revealState = useRef<LayerRevealState>(initialLayerReveal())
  const [layers, setLayers] = useState<readonly Layer[]>([])
  const videos = useRef(new Map<number, HTMLVideoElement>())
  const audioRef = useRef(audio)
  useEffect(() => {
    audioRef.current = audio
  })
  /** Pending-timeout of each video layer that is not yet revealed. */
  const pendingTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  const standinTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  /** Stills under videos that have not presented a frame yet. */
  const stills = useRef(new Map<number, HTMLImageElement>())
  const clearPending = useCallback((key: number) => {
    for (const timers of [pendingTimers.current, standinTimers.current]) {
      clearTimeout(timers.get(key))
      timers.delete(key)
    }
  }, [])
  /** Takes this window has put on screen as video. */
  const played = useRef(new Set<number>())
  const decoding = useRef(new Set<number>())
  const decodeCancels = useRef(new Map<number, () => void>())
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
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
    const vids = videos.current
    const loading = pendingTimers.current
    const standins = standinTimers.current
    const cancels = decodeCancels.current
    return () => {
      alive.current = false
      if (settleTimer.current !== null) {
        clearTimeout(settleTimer.current)
        settleTimer.current = null
      }
      loading.forEach(clearTimeout)
      loading.clear()
      standins.forEach(clearTimeout)
      standins.clear()
      cancels.forEach((cancel) => cancel())
      cancels.clear()
      vids.forEach((v) => release(v, audioRef.current))
      vids.clear()
    }
  }, [])

  /** What each video layer last applied of its media clock. */
  const syncStates = useRef(new Map<number, MediaSyncState>())
  const syncState = useCallback((key: number): MediaSyncState => {
    let st = syncStates.current.get(key)
    if (!st) syncStates.current.set(key, (st = { seek: null }))
    return st
  }, [])

  const cleanupKeys = useCallback(
    (keys: readonly number[]) => {
      // Videos of removed layers are stopped first (never heard or seen again).
      for (const key of keys) {
        const v = videos.current.get(key)
        if (v) {
          release(v, audioRef.current)
          videos.current.delete(key)
        }
        decoding.current.delete(key)
        const cancel = decodeCancels.current.get(key)
        if (cancel) {
          cancel()
          decodeCancels.current.delete(key)
        }
        syncStates.current.delete(key)
        stills.current.delete(key)
        clearPending(key)
      }
    },
    [clearPending]
  )

  const applyRef = useRef<(event: LayerRevealEvent) => void>(() => undefined)
  const failVideo = useCallback((key: number, why: unknown) => {
    const l = revealState.current.layers.find((x) => x.key === key)
    if (!l || l.failed) return
    console.error(`[video] ${l.spec?.url} failed, showing its poster:`, why)
    applyRef.current({ type: 'videoFailed', key })
  }, [])

  const failLoad = useCallback((key: number, why: unknown) => {
    if (!alive.current) return
    const l = revealState.current.layers.find((x) => x.key === key)
    if (!l || l.ready) return
    console.warn(`[slide] ${l.spec?.url ?? ''} could not be loaded, keeping previous picture:`, why)
    applyRef.current({ type: 'failed', key })
  }, [])

  const scheduleSettle = useCallback(() => {
    if (settleTimer.current !== null) {
      clearTimeout(settleTimer.current)
      settleTimer.current = null
    }
    const at = nextSettleAt(revealState.current)
    if (at === null || !alive.current) return
    settleTimer.current = setTimeout(
      () => {
        settleTimer.current = null
        if (alive.current) applyRef.current({ type: 'fadeDone', now: Date.now() })
      },
      Math.max(0, at - Date.now())
    )
  }, [])

  const apply = useCallback(
    (event: LayerRevealEvent) => {
      const step = stepLayerReveal(revealState.current, event)
      revealState.current = step.state
      if (event.type === 'ready' && step.changed) clearPending(event.key)
      if (step.releaseVideo !== undefined) {
        clearPending(step.releaseVideo)
        const v = videos.current.get(step.releaseVideo)
        if (v) release(v, audioRef.current)
        v?.remove()
        videos.current.delete(step.releaseVideo)
      }
      if (step.dropped.length) cleanupKeys(step.dropped)
      if (step.changed) setLayers(step.state.layers)
      if (step.warning !== undefined) loadError.current?.(step.warning)

      if (step.syncVideo?.spec?.clock) {
        const key = step.syncVideo.key
        const v = videos.current.get(key)
        if (v) {
          syncMedia(v, step.syncVideo.spec.clock, syncState(key))?.catch((e: unknown) =>
            failVideo(key, e)
          )
        }
      }

      if (step.startVideo) {
        const layer = step.startVideo
        const v = videos.current.get(layer.key)
        if (v) {
          played.current.add(layer.spec?.take ?? -1)
          const clock = layer.spec?.clock
          // A media deck's video plays on the shared clock; any other video just plays.
          const started = clock ? syncMedia(v, clock, syncState(layer.key)) : v.play()
          started?.catch((e: unknown) => failVideo(layer.key, e))
          // A video layer is see-through (CSS) until its first frame is on screen,
          // so the slide underneath stays visible until then, never a black frame.
          void framePresented(v).then(() => {
            // The video covers it now; a letterbox must not show the still around it.
            stills.current.get(layer.key)?.remove()
            stills.current.delete(layer.key)
            if (alive.current)
              applyRef.current({ type: 'presented', key: layer.key, now: Date.now() })
          })
        } else {
          applyRef.current({ type: 'presented', key: layer.key, now: Date.now() })
        }
      }

      for (const s of step.shown) shown.current?.(s.key, s.media)
      for (const spec of step.settled) settled.current?.(spec)
      scheduleSettle()
    },
    [clearPending, cleanupKeys, failVideo, scheduleSettle, syncState]
  )
  useEffect(() => {
    applyRef.current = apply
  })

  // A stable key for `media` (callers build a new object on every render).
  const mediaKey = media ? JSON.stringify(media) : null
  useEffect(() => {
    const m = mediaKey ? (JSON.parse(mediaKey) as OutputMedia) : null
    const spec = layerFor(m, played.current, revealState.current.topId ?? null)
    apply({ type: 'add', spec, fade, now: Date.now() })
  }, [mediaKey, fade, apply])

  /** Decodes the layer's own <img>; a failed image keeps the last good picture instead of black. */
  const decode = (key: number) => (img: HTMLImageElement | null) => {
    if (!img || decoding.current.has(key)) return
    decoding.current.add(key)
    const cancel = decodeLayerImage(
      img,
      () => {
        decodeCancels.current.delete(key)
        apply({ type: 'ready', key, now: Date.now() })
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

  /**
   * Puts the video's still under it and reveals the layer: an <img> already decoded, so it paints
   * with the reveal (the element's own `poster` may come later than the old slide goes).
   */
  const standIn = (key: number, spec: LayerSpec, now: number): void => {
    const src = stillOf(spec, now)
    if (!src) return
    const img = document.createElement('img') // main-window-only: adopted by the layer's document
    img.src = src
    img.style.position = 'absolute'
    img.style.inset = '0'
    void img.decode().then(
      () => {
        const v = videos.current.get(key)
        const l = revealState.current.layers.find((x) => x.key === key)
        if (!alive.current || !v?.parentElement || !l || l.ready || l.failed) return
        // Positioned after the still, so the video paints over it.
        v.style.position = 'relative'
        v.parentElement.insertBefore(img, v)
        stills.current.set(key, img)
        applyRef.current({ type: 'standin', key, now: Date.now() })
      },
      () => undefined
    )
  }

  /** Starts the pending timeouts of a video layer that is not revealed yet (once). */
  const armPending = (key: number): void => {
    const l = revealState.current.layers.find((x) => x.key === key)
    if (!l || l.ready || l.failed || pendingTimers.current.has(key)) return
    pendingTimers.current.set(
      key,
      setTimeout(() => {
        pendingTimers.current.delete(key)
        failVideo(key, `no first frame within ${PENDING_VIDEO_MS} ms`)
      }, PENDING_VIDEO_MS)
    )
    const spec = l.spec
    if (spec)
      standinTimers.current.set(
        key,
        setTimeout(() => standIn(key, spec, Date.now()), STANDIN_VIDEO_MS)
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
      v.onloadeddata = () => apply({ type: 'ready', key, now: Date.now() })
      v.onerror = (): void => {
        const err = v?.error
        failVideo(key, err?.message || `media error ${err?.code ?? '?'}`)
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

  const hasReady = hasReadyLayer(layers)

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
              onReady={() => apply({ type: 'ready', key: l.key, now: Date.now() })}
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
              imgAttrs={imgAttrs?.(l.key, l.spec.poster ?? l.spec.url)}
              onReady={() => apply({ type: 'ready', key: l.key, now: Date.now() })}
              onError={(e) => failLoad(l.key, e)}
            />
          ) : (
            l.spec &&
            (l.spec.kind !== 'video' || l.failed) && (
              <img
                src={l.spec.poster ?? l.spec.url}
                alt=""
                draggable={false}
                decoding={layerDecoding(l.spec.poster ?? l.spec.url)}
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
