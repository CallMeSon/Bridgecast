// Always-on lookahead sample-peak limiter, pure DSP (no DOM / Web Audio types) so it is unit
// tested in node and wrapped by an AudioWorklet. Constants: ceiling -1 dBFS, lookahead 5 ms,
// release 150 ms (one-pole time constant), stereo-linked gain.
//
// Per frame: req = ceiling/peak when the peak is over the ceiling, else 1. m is the minimum of req
// over the last N+1 frames (current + the N delayed ones). env drops to m at once and creeps back
// to 1 over the release, never above m. g is the mean of env over the last N frames: it ramps down
// linearly across the lookahead and is <= req of the sample leaving the delay line. When every env
// in that ring is 1, g is exactly 1, so the output is bit-identical to the delayed input.

export const LIMITER_CEILING_DB = -1
export const LIMITER_LOOKAHEAD_MS = 5
export const LIMITER_RELEASE_MS = 150

const CEILING = 10 ** (LIMITER_CEILING_DB / 20)

export class Limiter {
  readonly latency: number
  private readonly n: number
  private readonly delay: Float32Array[]
  private pos = 0
  private readonly relK: number
  // sliding-window minimum (monotonic deque) over the last n + 1 requests
  private readonly dqVal: Float64Array
  private readonly dqIdx: Float64Array
  private head = 0
  private len = 0
  private frame = 0
  private env = 1
  private readonly envRing: Float64Array
  private envSum: number
  private notOne = 0

  constructor(sampleRate: number, channels = 2) {
    this.n = this.latency = Math.max(1, Math.round((sampleRate * LIMITER_LOOKAHEAD_MS) / 1000))
    this.delay = Array.from({ length: channels }, () => new Float32Array(this.n))
    this.relK = 1 - Math.exp(-1 / ((LIMITER_RELEASE_MS / 1000) * sampleRate))
    this.dqVal = new Float64Array(this.n + 2)
    this.dqIdx = new Float64Array(this.n + 2)
    this.envRing = new Float64Array(this.n).fill(1)
    this.envSum = this.n
  }

  process(
    input: Float32Array[],
    output: Float32Array[],
    frames: number
  ): { prePeak: number; minGain: number } {
    const { n, delay } = this
    const cap = n + 2
    let prePeak = 0
    let minGain = 1
    for (let i = 0; i < frames; i++) {
      let peak = 0
      for (let c = 0; c < delay.length; c++) {
        const v = input[c][i]
        const a = Number.isFinite(v) ? Math.abs(v) : 0
        if (a > peak) peak = a
      }
      if (peak > prePeak) prePeak = peak
      const req = peak > CEILING ? CEILING / peak : 1

      // push req, drop dominated entries from the back and the expired one from the front
      while (this.len > 0 && this.dqVal[(this.head + this.len - 1) % cap] >= req) this.len--
      const t = (this.head + this.len) % cap
      this.dqVal[t] = req
      this.dqIdx[t] = this.frame
      this.len++
      if (this.dqIdx[this.head] <= this.frame - n - 1) {
        this.head = (this.head + 1) % cap
        this.len--
      }
      const m = this.dqVal[this.head]
      this.frame++

      this.env = m < this.env ? m : Math.min(m, this.env + (1 - this.env) * this.relK)
      if (m === 1 && this.env > 1 - 1e-6) this.env = 1

      const old = this.envRing[this.pos]
      this.envSum += this.env - old
      if (old !== 1) this.notOne--
      if (this.env !== 1) this.notOne++
      this.envRing[this.pos] = this.env
      let g = 1
      if (this.notOne === 0)
        this.envSum = n // drop accumulated float drift
      else g = this.envSum / n
      if (g < minGain) minGain = g

      for (let c = 0; c < delay.length; c++) {
        const v = input[c][i]
        const d = delay[c][this.pos]
        delay[c][this.pos] = Number.isFinite(v) ? v : 0
        output[c][i] = d * g
      }
      this.pos = (this.pos + 1) % n
    }
    return { prePeak, minGain }
  }
}
