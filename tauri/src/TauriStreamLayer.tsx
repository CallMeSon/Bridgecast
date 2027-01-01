import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { StreamLayerProps } from '../../src/renderer/src/components/StreamLayer'
import { awaitPainted } from '../../src/renderer/src/black-picture'
import { painter, type Paint } from './painter'

/** What WebView2 adds to a page for memory that it shares with the app. */
interface SharedMemoryHost {
  addEventListener(
    type: 'sharedbufferreceived',
    listener: (e: {
      getBuffer(): ArrayBuffer
      additionalData: { stream: string; memory?: number; width: number; height: number }
    }) => void,
    options: { signal: AbortSignal }
  ): void
  addEventListener(
    type: 'message',
    listener: (e: { data: string }) => void,
    options: { signal: AbortSignal }
  ): void
  releaseBuffer(buffer: ArrayBuffer): void
}

/**
 * Tauri 2 / WebView2 replacement for Electron's desktopCapturer StreamLayer, for a web deck's page
 * and a native PowerPoint show alike. The app captures their window into memory that this page
 * reads (`slideshow/frames.rs`): a message names each new picture, the canvas draws it, and the
 * message's number in the answer tells the app that the place is free again. Without a page helper (the
 * in-memory one under test) the page is embedded in an <iframe> instead.
 *
 * As in Electron's StreamLayer, the layer goes on screen with its first picture, and under Freeze
 * and HOLD the canvas keeps its last one. While there is none the poster shows (never black), and
 * the app is asked again until the layer goes away. A slide show that is not painted yet has none.
 *
 * A web page has the Canvas's shape, except between a Canvas change and the page's first picture at
 * the new size: `contain` keeps the last picture whole until then, not stretched.
 */
export function StreamLayer(props: StreamLayerProps): React.JSX.Element {
  const { source, id, poster, paused, label } = props
  const canvas = useRef<HTMLCanvasElement>(null)
  /** The page's own address, when there is no helper to capture. */
  const [page, setPage] = useState<string | null>(null)
  /** The canvas (or the frame) has a picture to show. */
  const [live, setLive] = useState(false)
  const latest = useRef(props)
  latest.current = props

  const isReady = useRef(false)
  const ready = useCallback((): void => {
    if (isReady.current) return
    isReady.current = true
    latest.current.onReady()
  }, [])
  const arrived = useRef(false)
  const onPicture = useCallback((): void => {
    arrived.current = true
    // A layer that starts on HOLD or Freeze (as after a crash) has no held picture: the first one
    // may be a loading page or an earlier slide, so the poster stays.
    if (!latest.current.paused) setLive(true)
    ready()
    latest.current.onFrame?.()
    latest.current.onFailed?.(false)
  }, [ready])

  // A stream that gives nothing does not hold back the take for ever: its poster goes on air.
  useEffect(() => {
    const late = setTimeout(ready, 3000)
    return () => clearTimeout(late)
  }, [ready])

  /** Asks for the newest picture, which comes at once, also of a still page. */
  const open = useRef(() => {})
  useEffect(() => {
    const el = canvas.current!
    const host = (window as unknown as { chrome: { webview: SharedMemoryHost } }).chrome.webview
    const stream = crypto.randomUUID()
    const over = new AbortController()
    const { signal } = over
    let retry: ReturnType<typeof setTimeout>
    let paint: Paint | null = null
    let answer: Int32Array<ArrayBuffer> | null = null
    let pictures: { id: number; memory: ArrayBuffer; width: number; height: number } | null = null
    const painted = awaitPainted(
      id,
      () => latest.current.poster,
      () => !signal.aborted && onPicture()
    )
    /** A message that came before the memory it is about. */
    let early: string | null = null

    const close = (): void => void invoke('stream_close', { stream })
    open.current = () => {
      clearTimeout(retry)
      invoke<string | null>('stream_open', { source, deckId: id, stream }).then(
        (url) => (signal.aborted ? close() : setPage(url)),
        () => {
          if (signal.aborted) return
          retry = setTimeout(open.current, 3000)
          setLive(false)
          latest.current.onFailed?.(true)
          ready()
        }
      )
    }
    host.addEventListener(
      'sharedbufferreceived',
      (e) => {
        const { stream: to, memory: id, width, height } = e.additionalData
        if (to !== stream) return
        const memory = e.getBuffer()
        if (id === undefined) answer = new Int32Array(memory)
        else {
          if (pictures) host.releaseBuffer(pictures.memory)
          pictures = { id, memory, width, height }
        }
        if (early) show(early)
      },
      { signal }
    )
    const show = (message: string): void => {
      const [to, id, place, number] = message.split(' ')
      if (to !== stream) return
      // Its window can no longer be captured. Freeze keeps the picture and asks afterwards.
      if (!id) {
        early = null
        if (!latest.current.paused) open.current()
        return
      }
      early = message
      if (!answer || pictures?.id !== Number(id)) return
      early = null
      const { memory, width, height } = pictures
      const size = width * height * 4
      const bgra = new Uint8Array(memory, Number(place) * size, size)
      const held = latest.current.paused
      if (held) onPicture()
      else if ((paint ??= painter(el))(bgra, width, height)) {
        if (source !== 'desktop' || painted(el)) onPicture()
      }
      answer[0] = Number(number)
    }
    host.addEventListener('message', (e) => show(e.data), { signal })
    // A reset graphics driver takes the picture away; the browser says when it can draw again.
    el.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault()
        setLive(false)
      },
      { signal }
    )
    el.addEventListener(
      'webglcontextrestored',
      () => {
        paint = null
        open.current()
      },
      { signal }
    )
    open.current()
    return () => {
      over.abort()
      clearTimeout(retry)
      close()
      for (const memory of [pictures?.memory, answer?.buffer]) {
        if (memory) host.releaseBuffer(memory)
      }
      // A page may hold only about 16 contexts.
      if (paint) el.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }, [source, id, ready, onPicture])

  // The canvas draws nothing from here on, so main can proceed with Reload / Back / Forward /
  // Navigate. After the pause it has to get what it missed.
  const wasPaused = useRef(false)
  useLayoutEffect(() => {
    if (paused) latest.current.onPaused?.()
    else if (wasPaused.current) {
      if (page && arrived.current) setLive(true)
      open.current()
    }
    wasPaused.current = paused
  }, [paused, page])

  const hidden = live ? undefined : 'hidden'
  return (
    <div
      className="stream-layer"
      data-source={source}
      data-paused={String(paused)}
      data-poster={live ? undefined : 'true'}
      {...(label ? { role: 'img', 'aria-label': label } : {})}
    >
      {!live && <img src={poster} alt="" draggable={false} />}
      {page && (
        <iframe
          src={page}
          title={label ?? 'Web deck'}
          onLoad={onPicture}
          style={{
            visibility: hidden,
            position: 'absolute',
            inset: 0,
            border: 'none',
            width: '100%',
            height: '100%',
            pointerEvents: 'none'
          }}
        />
      )}
      <canvas
        ref={canvas}
        style={{
          visibility: page ? 'hidden' : hidden,
          ...(source === 'tab' ? { objectFit: 'contain' } : {})
        }}
      />
    </div>
  )
}
