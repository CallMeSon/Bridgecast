// Runs in the AudioWorklet thread (loaded by output-audio.ts). Wraps the pure limiter in
// shared/limiter.ts: stereo in, stereo out, 5 ms later. Every 1920 frames (40 ms at 48 kHz)
// it posts { prePeak, minGain }: the largest pre-limiter peak and the lowest gain since the last post.

import { Limiter } from '../../shared/limiter'

export {}

declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void
declare const sampleRate: number

const REPORT_FRAMES = 1920

class LimiterProcessor extends AudioWorkletProcessor {
  private readonly limiter = new Limiter(sampleRate, 2)
  private silence = new Float32Array(128)
  private frames = 0
  private prePeak = 0
  private minGain = 1

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]
    if (!out || out.length < 2) return true
    const frames = out[0].length
    const inp = inputs[0] ?? []
    // A disconnected input has no channels, a mono one has one. Silence still goes through the
    // limiter so its delay line drains instead of replaying stale sound later.
    if (this.silence.length < frames) this.silence = new Float32Array(frames)
    const zero = this.silence.subarray(0, frames)
    const l = inp[0] ?? zero
    const stereo = [l, inp[1] ?? l]
    const r = this.limiter.process(stereo, [out[0], out[1]], frames)
    if (r.prePeak > this.prePeak) this.prePeak = r.prePeak
    if (r.minGain < this.minGain) this.minGain = r.minGain
    this.frames += frames
    if (this.frames >= REPORT_FRAMES) {
      this.port.postMessage({ prePeak: this.prePeak, minGain: this.minGain })
      this.frames = 0
      this.prePeak = 0
      this.minGain = 1
    }
    return true
  }
}

registerProcessor('limiter', LimiterProcessor)
