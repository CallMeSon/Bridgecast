import { useEffect, useRef, useState } from 'react'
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
 */
export function StreamLayer(props: StreamLayerProps): React.JSX.Element {
  const { source, id, poster, paused, label, onReady, onFrame, onFailed } = props
  const [url, setUrl] = useState<string | null>(null)
  const [mode, setMode] = useState<'frames' | 'page'>('page')
  const [again, setAgain] = useState(0)
  const [failed, setFailed] = useState(false)
  const readyRef = useRef(false)
  const latest = useRef(props)
  latest.current = props

  useEffect(() => {
    readyRef.current = false
    setFailed(false)
    let cancelled = false
    let retry: ReturnType<typeof setTimeout> | null = null
    if (source === 'tab') {
      void invoke<{ kind: 'frames' | 'page'; url: string }>('web_stream', { deckId: id })
        .then((r) => {
          if (cancelled) return
          setMode(r.kind)
          setUrl(r.kind === 'frames' && again > 0 ? `${r.url}?n=${again}` : r.url)
        })
        .catch(() => {
          if (!cancelled) {
            // No frame of the page yet (still opening): the poster stays, and we ask again.
            retry = setTimeout(() => setAgain((n) => n + 1), 3000)
            setFailed(true)
            latest.current.onFailed?.(true)
            if (!readyRef.current) {
              readyRef.current = true
              latest.current.onReady()
            }
          }
        })
    } else {
      void invoke<string>('slideshow_stream_url', { deckId: id })
        .then((u) => {
          if (!cancelled) setUrl(u)
        })
        .catch(() => {
          if (!cancelled) {
            setFailed(true)
            latest.current.onFailed?.(true)
            if (!readyRef.current) {
              readyRef.current = true
              latest.current.onReady()
            }
          }
        })
    }
    return () => {
      cancelled = true
      if (retry) clearTimeout(retry)
    }
  }, [source, id, again])

  // A page that became ready again (Reload, a restarted helper) has a new window: ask again.
  useEffect(() => {
    if (source !== 'tab') return
    let off: (() => void) | null = null
    let alive = true
    void listen<{ deckId: string; status: string }>('web:status', (e) => {
      if (e.payload.deckId === id && e.payload.status === 'ready') setAgain((n) => n + 1)
    }).then((fn) => {
      if (alive) off = fn
      else fn()
    })
    return () => {
      alive = false
      off?.()
    }
  }, [source, id])

  // Acknowledge HOLD once paused so main can proceed with Reload / Back / Forward / Navigate.
  useEffect(() => {
    if (paused) latest.current.onPaused?.()
  }, [paused])

  const markReady = (): void => {
    if (!readyRef.current) {
      readyRef.current = true
      onReady()
    }
    onFrame?.()
    onFailed?.(false)
  }

  return (
    <div
      className="stream-layer"
      data-source={source}
      data-paused={String(paused)}
      data-poster={failed || !url ? 'true' : undefined}
      {...(label ? { role: 'img', 'aria-label': label } : {})}
      style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}
    >
      {!failed && url && source === 'tab' && mode === 'page' && (
        <iframe
          src={url}
          title={label ?? 'Web deck'}
          onLoad={markReady}
          style={{
            border: 'none',
            width: '100%',
            height: '100%',
            display: 'block',
            pointerEvents: 'none'
          }}
        />
      )}
      {!failed && url && (source === 'desktop' || (source === 'tab' && mode === 'frames')) && (
        <img
          src={url}
          alt=""
          draggable={false}
          onLoad={markReady}
          onError={() => {
            setFailed(true)
            onFailed?.(true)
            if (!readyRef.current) {
              readyRef.current = true
              onReady()
            }
          }}
          style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
        />
      )}
      {(failed || !url) && (
        <img
          src={poster}
          alt=""
          draggable={false}
          onLoad={() => {
            if (!readyRef.current) {
              readyRef.current = true
              onReady()
            }
          }}
          style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
        />
      )}
    </div>
  )
}
