// The output windows tell the console which picture they have up (same origin, so a
// BroadcastChannel reaches them), so its label never names a slide before the audience has it.
import { useCallback, useEffect, useRef, useState } from 'react'

const CHANNEL = 'bridgecast-on-screen'
const BEAT_MS = 1000
/** An output silent this long is gone (closed, crashed) and no longer holds the label back. */
const GONE_MS = 2500

export interface OutputSeen {
  url: string
  at: number
}

/**
 * `<deck>/<file>`. Each window counts file versions on its own, and in the Tauri app one window can
 * read a slide from the decks folder while another reads it over `slide://`.
 */
const bare = (url: string): string => url.split('?')[0].split('/').slice(-2).join('/')

/** True while a live output still has another picture up than one of `wanted`. */
export function outputsBehind(
  outputs: ReadonlyMap<string, OutputSeen>,
  wanted: readonly string[],
  now: number
): boolean {
  if (wanted.length === 0) return false
  const want = wanted.map(bare)
  return [...outputs.values()].some((o) => now - o.at < GONE_MS && !want.includes(bare(o.url)))
}

/** Output windows: call with each picture that goes on screen. */
export function useReportOnScreen(): (url: string) => void {
  const [id] = useState(() => crypto.randomUUID())
  const channel = useRef<BroadcastChannel | null>(null)
  const last = useRef<string | null>(null)
  const send = useCallback(() => {
    if (last.current !== null) channel.current?.postMessage({ id, url: last.current })
  }, [id])
  useEffect(() => {
    const c = new BroadcastChannel(CHANNEL)
    channel.current = c
    const beat = setInterval(send, BEAT_MS)
    return () => {
      clearInterval(beat)
      c.close()
      channel.current = null
    }
  }, [send])
  return useCallback(
    (url: string) => {
      last.current = url
      send()
    },
    [send]
  )
}

/** Console: whether an output has not caught up with `wanted` yet. */
export function useOutputsBehind(wanted: readonly string[]): boolean {
  const [seen, setSeen] = useState<{ outputs: ReadonlyMap<string, OutputSeen>; now: number }>({
    outputs: new Map(),
    now: 0
  })
  useEffect(() => {
    const c = new BroadcastChannel(CHANNEL)
    c.onmessage = (e: MessageEvent<{ id: string; url: string }>) => {
      const now = Date.now()
      setSeen((s) => ({
        outputs: new Map(s.outputs).set(e.data.id, { url: e.data.url, at: now }),
        now
      }))
    }
    // Ages out an output that stopped reporting.
    const tick = setInterval(() => setSeen((s) => ({ ...s, now: Date.now() })), BEAT_MS)
    return () => {
      clearInterval(tick)
      c.close()
    }
  }, [])
  return outputsBehind(seen.outputs, wanted, seen.now)
}
