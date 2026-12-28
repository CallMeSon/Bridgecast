import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { StreamLayerProps } from '../../src/renderer/src/components/StreamLayer'

/**
 * Tauri 2 / WebView2 replacement for Electron's desktopCapturer StreamLayer.
 *
 * - For web decks (`source === 'tab'`): the page lives in the web helper's window and its
 *   captured frames (MJPEG) fill an <img>, like PowerPoint's. Without a helper (the in-memory
 *   one under test) the page is embedded in an <iframe> instead. A new `ready` of the page
 *   (reload, helper restart) asks for the stream again.
 * - For native PowerPoint (`source === 'desktop'`): shows the live MJPEG frame
 *   stream produced by the Rust WGC capture of `ppt-bridge.exe`'s DWM mirror
 *   window, falling back to `poster` if capture is unavailable (never black).
 * A stream that cannot be loaded is asked for again until the layer goes away.
 *
 * As in Electron's StreamLayer, the layer goes on screen with its first frame, and Freeze and
 * HOLD cover the stream with a still of the last one.
 *
 * A web page has the Canvas's shape, except between a Canvas change and the page's first picture at
 * the new size: `contain` keeps the last picture whole until then, not stretched.
 */
export function StreamLayer(props: StreamLayerProps): React.JSX.Element {
  const { source, id, poster, paused, label, onReady, onFrame, onFailed } = props
  const shape: React.CSSProperties = source === 'tab' ? { objectFit: 'contain' } : {}
  const [url, setUrl] = useState<string | null>(null)
  const [mode, setMode] = useState<'frames' | 'page'>('page')
  const [again, setAgain] = useState(0)
  const [failed, setFailed] = useState(false)
  /** The stream element has a picture; until then the poster is underneath. */
  const [live, setLive] = useState(false)
  const [still, setStill] = useState(false)
  const stream = useRef<HTMLImageElement | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  /** The page asked for a new stream during a pause: it is asked for afterwards. */
  const stale = useRef(false)
  const readyRef = useRef(false)
  const latest = useRef(props)
  latest.current = props

  const ready = useCallback((): void => {
    if (!readyRef.current) {
      readyRef.current = true
      latest.current.onReady()
    }
  }, [])

  const askAgain = useCallback((): void => {
    if (latest.current.paused) stale.current = true
    else setAgain((n) => n + 1)
  }, [])

  const retry = useRef<ReturnType<typeof setTimeout>>(undefined)

  /** No picture (still opening, or the stream broke): the poster stays, and we ask again. */
  const fail = useCallback((): void => {
    clearTimeout(retry.current)
    retry.current = setTimeout(askAgain, 3000)
    setUrl(null)
    setFailed(true)
    latest.current.onFailed?.(true)
    ready()
  }, [askAgain, ready])

  // A stream has given a picture, which may still be held back (see `onPicture`).
  const arrived = useRef(false)

  const hold = (): void => {
    const from = stream.current
    const to = canvas.current
    if (!from?.naturalWidth || !to) return
    to.width = from.naturalWidth
    to.height = from.naturalHeight
    to.getContext('2d')?.drawImage(from, 0, 0)
    setStill(true)
  }

  const bindStream = useCallback((el: HTMLImageElement | null): void => {
    // Without `src` the request ends; a left one holds one of WebView2's six per host.
    if (!el) {
      stream.current?.removeAttribute('src')
      arrived.current = false
      setLive(false)
    }
    stream.current = el
  }, [])

  // A stream that gives nothing does not hold back the take for ever: its poster goes on air.
  useEffect(() => {
    const late = setTimeout(ready, 3000)
    return () => clearTimeout(late)
  }, [ready])

  useEffect(() => {
    readyRef.current = false
    setFailed(false)
    let cancelled = false
    const noStream = (): void => {
      if (!cancelled) fail()
    }
    // Only a new address makes the browser load the stream again.
    const fresh = (u: string): string => (again > 0 ? `${u}?n=${again}` : u)
    if (source === 'tab') {
      void invoke<{ kind: 'frames' | 'page'; url: string }>('web_stream', { deckId: id })
        .then((r) => {
          if (cancelled) return
          setMode(r.kind)
          setUrl(r.kind === 'frames' ? fresh(r.url) : r.url)
        })
        .catch(noStream)
    } else {
      void invoke<string>('slideshow_stream_url', { deckId: id })
        .then((u) => {
          if (!cancelled) setUrl(fresh(u))
        })
        .catch(noStream)
    }
    return () => {
      cancelled = true
      clearTimeout(retry.current)
    }
  }, [source, id, again, fail])

  // A page that became ready again (Reload, a restarted helper) has a new window: ask again.
  useEffect(() => {
    if (source !== 'tab') return
    let off: (() => void) | null = null
    let alive = true
    void listen<{ deckId: string; status: string }>('web:status', (e) => {
      if (e.payload.deckId === id && e.payload.status === 'ready') askAgain()
    }).then((fn) => {
      if (alive) off = fn
      else fn()
    })
    return () => {
      alive = false
      off?.()
    }
  }, [source, id, askAgain])

  // Acknowledge HOLD once the still covers the stream, so main can proceed with Reload / Back /
  // Forward / Navigate. After the pause a still stays until a new stream has its picture.
  useLayoutEffect(() => {
    if (paused) {
      hold()
      latest.current.onPaused?.()
    } else {
      if (arrived.current) setLive(true)
      if (stale.current) {
        stale.current = false
        setAgain((n) => n + 1)
      } else setStill(false)
    }
  }, [paused])

  const onPicture = (): void => {
    arrived.current = true
    // A layer that starts on HOLD or Freeze (as after a crash) has no held frame: the first one
    // of a new stream is a loading page or an earlier slide, so the poster stays.
    if (!paused) setStill(false)
    if (!paused || still) setLive(true)
    ready()
    onFrame?.()
    onFailed?.(false)
  }

  return (
    <div
      className="stream-layer"
      data-source={source}
      data-paused={String(paused)}
      data-poster={failed || !live ? 'true' : undefined}
      data-still={still ? 'true' : undefined}
      {...(label ? { role: 'img', 'aria-label': label } : {})}
    >
      {(failed || !live) && <img src={poster} alt="" draggable={false} />}
      {!failed && url && source === 'tab' && mode === 'page' && (
        <iframe
          src={url}
          title={label ?? 'Web deck'}
          onLoad={onPicture}
          style={{
            visibility: paused && !live ? 'hidden' : undefined,
            position: 'absolute',
            inset: 0,
            border: 'none',
            width: '100%',
            height: '100%',
            pointerEvents: 'none'
          }}
        />
      )}
      {!failed && url && (source === 'desktop' || (source === 'tab' && mode === 'frames')) && (
        <img
          ref={bindStream}
          src={url}
          alt=""
          draggable={false}
          style={paused && !live ? { ...shape, visibility: 'hidden' } : shape}
          onLoad={onPicture}
          onError={fail}
        />
      )}
      <canvas
        ref={canvas}
        className="stream-still"
        style={shape}
        data-shown={still ? '' : undefined}
      />
    </div>
  )
}
