import nodeNet from 'node:net'
import {
  DEFAULT_DECK_AUDIO,
  pptSessionSound,
  type AudioRouteMode,
  type PptSessionSound
} from '../../shared/audio-levels'
import { kvOnAir, type ProgramState } from '../../shared/program'
import type { AudioSettings } from '../../shared/settings'
import { DEFAULT_DEVICE_SOUND } from './powerpoint-engine'

/** Frames in one block sent to the output windows: 10 ms at 48 kHz (same as the OMT tap). */
export const PCM_FRAMES = 480
const BYTES_PER_FRAME = 8 // 2 channels x float32

/** A planar block: `samples` left values, then `samples` right values. */
interface PcmBlock {
  data: Float32Array
  samples: number
}

/**
 * Turns the bridge's raw PCM (interleaved float32 little-endian, 48 kHz, stereo, no
 * header) into planar 10 ms blocks. Chunks can split a sample anywhere.
 */
export class PcmBlocker {
  private buf = new Uint8Array(PCM_FRAMES * BYTES_PER_FRAME)
  private filled = 0

  push(chunk: Uint8Array): PcmBlock[] {
    const out: PcmBlock[] = []
    let at = 0
    while (at < chunk.length) {
      const n = Math.min(chunk.length - at, this.buf.length - this.filled)
      this.buf.set(chunk.subarray(at, at + n), this.filled)
      this.filled += n
      at += n
      if (this.filled === this.buf.length) {
        out.push(this.toBlock())
        this.filled = 0
      }
    }
    return out
  }

  /** Forget a half block (a new connection starts on a frame boundary). */
  reset(): void {
    this.filled = 0
  }

  private toBlock(): PcmBlock {
    const view = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength)
    const data = new Float32Array(PCM_FRAMES * 2)
    for (let i = 0; i < PCM_FRAMES; i++) {
      data[i] = view.getFloat32(i * BYTES_PER_FRAME, true)
      data[PCM_FRAMES + i] = view.getFloat32(i * BYTES_PER_FRAME + 4, true)
    }
    return { data, samples: PCM_FRAMES }
  }
}

/** The part of a socket the pipe reader uses. */
export interface PipeSocket {
  on(ev: 'data', cb: (chunk: Uint8Array) => void): this
  on(ev: 'error', cb: (err: Error) => void): this
  on(ev: 'close', cb: () => void): this
  destroy(): void
}

/** Windows only: connects to `\\.\pipe\pptshare-audio-<pid>` (a Node socket on a named pipe). */
const connectNamedPipe = (path: string): PipeSocket =>
  nodeNet.connect(path) as unknown as PipeSocket

interface PcmPipeOptions {
  connect: (path: string) => PipeSocket
  onBlock: (b: PcmBlock) => void
  /** Wait before connecting again after the pipe fails or closes. */
  retryMs?: number
}

/**
 * Reads the bridge's audio pipe and calls `onBlock` for every 10 ms. The bridge serves
 * one reader and serves again after a disconnect, so a closed or missing pipe is
 * retried until `open(null)`.
 */
export class PcmPipe {
  private path: string | null = null
  private sock: PipeSocket | null = null
  private gen = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly blocker = new PcmBlocker()

  constructor(private readonly opts: PcmPipeOptions) {}

  /** Reads `path` (null = stop). The same path keeps the connection. */
  open(path: string | null): void {
    if (path === this.path) return
    this.teardown()
    this.path = path
    if (path) this.connect()
  }

  private teardown(): void {
    this.gen++
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    try {
      this.sock?.destroy()
    } catch {
      // Already closed.
    }
    this.sock = null
    this.blocker.reset()
  }

  private connect(): void {
    const path = this.path
    if (!path) return
    const gen = ++this.gen
    this.blocker.reset()
    let sock: PipeSocket
    try {
      sock = this.opts.connect(path)
    } catch (e) {
      console.warn('[slideshow] audio pipe:', e instanceof Error ? e.message : e)
      this.retry()
      return
    }
    this.sock = sock
    sock.on('data', (chunk) => {
      if (gen !== this.gen) return
      for (const b of this.blocker.push(chunk)) this.opts.onBlock(b)
    })
    // Connection errors (no server yet, pipe closed) are not fatal; one retry per failure.
    const lost = (): void => {
      if (gen !== this.gen) return
      this.gen++
      try {
        sock.destroy()
      } catch {
        // Already closed.
      }
      this.sock = null
      this.retry()
    }
    sock.on('error', lost)
    sock.on('close', lost)
  }

  private retry(): void {
    if (this.timer || !this.path) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.connect()
    }, this.opts.retryMs ?? 500)
    this.timer.unref?.()
  }
}

/** The part of a MessagePort the fan-out uses (Electron's MessagePortMain). */
export interface PortLike {
  postMessage(m: PcmBlock): void
  close(): void
}

/**
 * The ports of the output windows (HDMI, OMT), one per window. Blocks are posted to all of
 * them while PowerPoint's sound is wanted (a native slide is on air) and dropped otherwise.
 */
export class PcmFanout {
  private ports = new Map<number, PortLike>()
  private wanted = false

  get size(): number {
    return this.ports.size
  }

  /** A new port for a window replaces and closes its old one. */
  add(windowId: number, port: PortLike): void {
    const old = this.ports.get(windowId)
    if (old && old !== port) this.close(old)
    this.ports.set(windowId, port)
  }

  remove(windowId: number): void {
    const p = this.ports.get(windowId)
    this.ports.delete(windowId)
    if (p) this.close(p)
  }

  setWanted(w: boolean): void {
    this.wanted = w
  }

  post(b: PcmBlock): void {
    if (!this.wanted) return
    for (const [id, port] of [...this.ports]) {
      try {
        // Copied, not transferred (the same block goes to every window).
        port.postMessage({ data: b.data, samples: b.samples })
      } catch {
        this.remove(id)
      }
    }
  }

  private close(p: PortLike): void {
    try {
      p.close()
    } catch {
      // Already closed.
    }
  }
}

/** A native deck's slide is the shown slide (it may be hidden by Black or KV). */
export function nativeLive(s: ProgramState): boolean {
  return s.shown?.playback === 'native'
}

/**
 * PowerPoint's sound is wanted in the outputs while a native deck's slide is on air:
 * not while Black or the KV covers it (same predicate as the picture: `black || kvOnAir`),
 * as with the other decks. Freeze does not silence it (frozen picture, sound continues).
 */
export function soundWanted(s: ProgramState): boolean {
  return nativeLive(s) && !(s.black || kvOnAir(s))
}

/**
 * A web deck's page sound is wanted in the outputs while its page is on air (from the
 * web-bridge helper's own pipe), and not while Black or a KV with an image covers it.
 */
export function webSoundWanted(s: ProgramState): boolean {
  return !!s.shown?.web && !(s.black || kvOnAir(s))
}

/**
 * PowerPoint's own audio session for the program: the live native deck's level times the
 * master (at most 1), muted when either is muted or Black/KV covers the slide. Null when no
 * native slide is shown: the session goes back to what it was before Bridgecast changed it.
 */
export function sessionSound(s: ProgramState, audio: AudioSettings): PptSessionSound | null {
  if (!nativeLive(s)) return null
  return pptSessionSound(s.shown?.audio ?? DEFAULT_DECK_AUDIO, audio, !soundWanted(s))
}

/**
 * The web page on air as it must sound on this PC. A WebView2 page plays by itself, as
 * PowerPoint does, so it follows the same level and Mute; volume 0 mutes it.
 */
export function webPageSound(s: ProgramState, audio: AudioSettings): PptSessionSound {
  const covered = !webSoundWanted(s)
  const sound = pptSessionSound(s.shown?.audio ?? DEFAULT_DECK_AUDIO, audio, covered)
  return { volume: sound.volume, muted: sound.muted || sound.volume === 0 }
}

/** What the engine reports about PowerPoint's sound route (see PowerPointEngine.onAudio). */
interface EngineAudio {
  /** `monitor`: LibreOffice plays into a private sink the output window captures (no pipe here). */
  mode: AudioRouteMode
  pipe: string | null
  note: string | null
}

interface SlideSoundOptions {
  /** Pipe connection; a Node named-pipe socket on Windows. */
  connect?: (path: string) => PipeSocket
  /** Sets PowerPoint's session level and mute, or puts them back (null; the engine's `setSound`). */
  setSound: (sound: PptSessionSound | null) => Promise<void>
  /** The operator copy for a sound the app cannot route changed (null = none). */
  onNote: (note: string | null) => void
  /** The sound route changed (called only on a change). */
  onRoute: (mode: AudioRouteMode) => void
}

/**
 * PowerPoint's sound for the outputs. With the loopback pipe, the pipe feeds the output
 * windows. In every mode the level and mute go to PowerPoint's audio session, which the
 * capture follows, so the output windows add no gain of their own. Without the pipe
 * (fallback, or a PowerPoint that was already open: device) the default-device copy shows.
 */
export class SlideSound {
  readonly fanout = new PcmFanout()
  private readonly pipe: PcmPipe
  private route: EngineAudio = { mode: 'none', pipe: null, note: null }
  private lastSound: string | null = null
  private note: string | null = null
  private last: { state: ProgramState; audio: AudioSettings } | null = null
  /** The helper's pipe for the web deck on air (web-bridge only), null otherwise. */
  private webPipePath: string | null = null

  constructor(private readonly opts: SlideSoundOptions) {
    this.pipe = new PcmPipe({
      connect: opts.connect ?? connectNamedPipe,
      onBlock: (b) => this.fanout.post(b)
    })
  }

  /** The engine's sound route changed (a session opened, the helper stopped, a foreign PowerPoint). */
  engineAudio(a: EngineAudio): void {
    const changed = a.mode !== this.route.mode
    this.route = a
    if (changed) this.opts.onRoute(a.mode)
    this.lastSound = null
    this.applyRoute()
    if (this.last) this.program(this.last.state, this.last.audio)
    else this.setNote(null)
  }

  /**
   * The pipe of the web deck that just went on air (null when none is). One reader at a
   * time: a native slide and a web page can never be on air together, so switching decks
   * closes the old connection and opens the new one.
   */
  setWebPipe(path: string | null): void {
    if (path === this.webPipePath) return
    this.webPipePath = path
    this.applyRoute()
  }

  /** The program state or the sound settings changed. */
  program(state: ProgramState, audio: AudioSettings): void {
    this.last = { state, audio }
    this.applyRoute()
    const live = nativeLive(state)
    const degraded =
      this.route.mode === 'fallback' ||
      this.route.mode === 'device' ||
      this.route.note !== null ||
      (this.route.mode === 'pipe' && !this.route.pipe)
    this.setNote(live && degraded ? (this.route.note ?? DEFAULT_DEVICE_SOUND) : null)
    const want = sessionSound(state, audio)
    const key = want ? `${want.volume}:${want.muted}` : 'restore'
    if (key === this.lastSound) return
    this.lastSound = key
    this.opts.setSound(want).catch((e: unknown) => {
      console.warn(
        '[slideshow] PowerPoint level could not be set:',
        e instanceof Error ? e.message : e
      )
    })
  }

  /**
   * Reads the pipe of the deck on air: PowerPoint's (native slide) or the web-bridge
   * helper's (web page). Both pipes stay connected while their deck kind is on air;
   * Black and the KV only stop the forwarding, so the reading resumes without a reconnect.
   */
  private applyRoute(): void {
    const last = this.last
    const nativePath = this.route.mode === 'pipe' ? this.route.pipe : null
    const webOnAir = !!last?.state.shown?.web
    this.pipe.open(webOnAir ? this.webPipePath : nativePath)
    const nativeWant = !!last && soundWanted(last.state) && this.route.mode === 'pipe'
    const webWant = !!last && webSoundWanted(last.state) && this.webPipePath !== null
    this.fanout.setWanted(nativeWant || webWant)
  }

  dispose(): void {
    this.pipe.open(null)
  }

  private setNote(n: string | null): void {
    if (n === this.note) return
    this.note = n
    this.opts.onNote(n)
  }
}
