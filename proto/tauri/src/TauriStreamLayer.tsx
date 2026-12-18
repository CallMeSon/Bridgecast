import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { StreamLayerProps } from '../../../src/renderer/src/components/StreamLayer'

/**
 * Tauri 2 / WebView2 replacement for Electron's desktopCapturer StreamLayer.
 *
 * - For web decks (`source === 'tab'`): embeds the live web page directly in an
 *   <iframe> inside the WebView2 output window (no capture-and-reencode loop).
 * - For native PowerPoint (`source === 'desktop'`): shows the live MJPEG frame
 *   stream produced by the Rust WGC capture of `ppt-bridge.exe`'s DWM mirror
 *   window, falling back to `poster` if capture is unavailable (never black).
 */
export function StreamLayer(props: StreamLayerProps): React.JSX.Element {
  const { source, id, poster, paused, label, onReady, onFrame, onFailed } = props
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const readyRef = useRef(false)
  const latest = useRef(props)
  latest.current = props

  useEffect(() => {
    readyRef.current = false
    setFailed(false)
    let cancelled = false
    if (source === 'tab') {
      void invoke<string>('web_deck_url', { deckId: id })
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
    }
  }, [source, id])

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
      {!failed && url && source === 'tab' && (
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
      {!failed && url && source === 'desktop' && (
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
