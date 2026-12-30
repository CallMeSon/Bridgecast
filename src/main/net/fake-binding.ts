import type { NetId, SenderBinding } from './sender-binding'

// A soak sends tens of thousands of frames, and the debug poll copies what is kept here to main.
export const KEPT_FRAMES = 100

/** Recording SenderBinding for tests; touches no native library. */
export class FakeSenderBinding implements SenderBinding {
  /** The last KEPT_FRAMES frames; `count` and `formats` cover every frame. */
  frames: { width: number; height: number; fps: number }[] = []
  count = 0
  /** Distinct "WxH@fps" of all frames. */
  formats = new Set<string>()
  /** Pixels [r,g,b] of the first and the last frame at the points of `samplePx` (e2e checks). */
  firstPx: number[][] | null = null
  lastPx: number[][] | null = null
  /** Black frames that came after a non-black one (a crashed renderer must not cause any). */
  blackAfterContent = 0
  private seenContent = false
  audio = 0
  /** Peak of each of the last KEPT_FRAMES audio blocks, about 1 s (e2e: the level sent). */
  peaks: number[] = []
  /** Length of the last audio block's data array (2 * samples). */
  lastAudioLen = 0
  destroyed = false
  names: string[] = []
  private next = 1
  /** Connected receivers, as `connections()` reports them. */
  receivers: number

  constructor(
    private readonly kind: NetId,
    private readonly o: { failCreate?: boolean; receivers?: number } = {}
  ) {
    this.receivers = o.receivers ?? 1
  }

  create(name: string): number {
    if (this.o.failCreate) throw new Error('create failed')
    this.names.push(name)
    return this.next++
  }
  sendVideo(h: number, f: { width: number; height: number; fps: number; data: ArrayBuffer }): void {
    void h
    this.frames.push({ width: f.width, height: f.height, fps: f.fps })
    if (this.frames.length > KEPT_FRAMES) this.frames.shift()
    this.count++
    this.formats.add(`${f.width}x${f.height}@${f.fps}`)
    const px = samplePx(f)
    if (px) {
      this.firstPx ??= px
      this.lastPx = px
      const black = px.every((p) => Math.max(...p) <= 8)
      if (black && this.seenContent) this.blackAfterContent++
      if (!black) this.seenContent = true
    }
  }
  sendAudio(
    h: number,
    a: { sampleRate: number; channels: number; samples: number; data: Float32Array }
  ): void {
    void h
    this.audio++
    let peak = 0
    for (const v of a.data) peak = Math.max(peak, Math.abs(v))
    this.peaks.push(peak)
    if (this.peaks.length > KEPT_FRAMES) this.peaks.shift()
    this.lastAudioLen = a.data.length
  }
  connections(h: number): number {
    void h
    return this.receivers
  }
  address(h: number): string {
    void h
    return this.kind === 'omt' ? 'omt://fake' : ''
  }
  destroy(h: number): void {
    void h
    this.destroyed = true
  }
}

/**
 * BGRA frame → [r,g,b] at (10,10), at the top centre (x = w/2, y = 300/1080 of h) and ten pixels
 * from the right edge at that height; null if too short.
 */
function samplePx(f: { width: number; height: number; data: ArrayBuffer }): number[][] | null {
  if (f.data.byteLength < f.width * f.height * 4) return null
  const b = new Uint8Array(f.data)
  const at = (x: number, y: number): number[] => {
    const i = (y * f.width + x) * 4
    return [b[i + 2], b[i + 1], b[i]]
  }
  const y2 = Math.floor((f.height * 300) / 1080)
  return [at(10, 10), at(Math.floor(f.width / 2), y2), at(Math.max(0, f.width - 10), y2)]
}
