import { describe, expect, it } from 'vitest'
import { LIMITER_CEILING_DB, Limiter } from './limiter'

const SR = 48000
const CEIL = 10 ** (LIMITER_CEILING_DB / 20)

const sine = (amp: number, seconds: number, hz = 1000): Float32Array =>
  Float32Array.from(
    { length: Math.round(SR * seconds) },
    (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / SR)
  )

/** Runs a mono-or-stereo signal through the limiter in blocks, flushing `latency` zero frames. */
function run(
  lim: Limiter,
  signal: Float32Array,
  block = 128,
  channels = 2
): { out: Float32Array; lastMinGain: number } {
  const total = signal.length + lim.latency
  const inp = new Float32Array(total)
  inp.set(signal)
  const out = new Float32Array(total)
  let lastMinGain = 1
  for (let at = 0; at < total; at += block) {
    const n = Math.min(block, total - at)
    const i = Array.from({ length: channels }, () => inp.slice(at, at + n))
    const o = Array.from({ length: channels }, () => new Float32Array(n))
    lastMinGain = lim.process(i, o, n).minGain
    out.set(o[0], at)
  }
  return { out, lastMinGain }
}

const maxAbs = (a: Float32Array): number => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0)

describe('Limiter', () => {
  it('latency is 240 at 48000', () => {
    expect(new Limiter(SR).latency).toBe(240)
  })

  it('silence: all-zero in -> all-zero out, no NaN, minGain 1', () => {
    const lim = new Limiter(SR)
    const { out, lastMinGain } = run(lim, new Float32Array(4800))
    expect(out.every((v) => v === 0)).toBe(true)
    expect(lastMinGain).toBe(1)
  })

  it('below the ceiling passes bit-identical', () => {
    const lim = new Limiter(SR)
    const x = sine(0.5, 1)
    const { out } = run(lim, x)
    for (let i = 0; i < x.length; i++) expect(out[i + lim.latency]).toBe(x[i])
  })

  it('sine at +12 dB never exceeds the ceiling', () => {
    const lim = new Limiter(SR)
    const { out } = run(lim, sine(4, 1))
    expect(maxAbs(out)).toBeLessThanOrEqual(CEIL + 1e-6)
    const rms = Math.sqrt(out.reduce((s, v) => s + v * v, 0) / out.length)
    expect(rms).toBeGreaterThan(0.3)
  })

  it('impulse never exceeds the ceiling', () => {
    const x = new Float32Array(4800)
    x[1000] = 8
    const { out } = run(new Limiter(SR), x)
    expect(maxAbs(out)).toBeLessThanOrEqual(CEIL + 1e-6)
  })

  it('release returns to transparent', () => {
    const lim = new Limiter(SR)
    const burst = sine(4, 0.1)
    const tail = sine(0.1, 3)
    const x = new Float32Array(burst.length + tail.length)
    x.set(burst)
    x.set(tail, burst.length)
    const { out } = run(lim, x)
    const n = Math.round(SR * 0.1)
    for (let i = x.length - n; i < x.length; i++) expect(out[i + lim.latency]).toBe(x[i])

    // a call ~1 s after the burst already sits above 0.99
    const lim2 = new Limiter(SR)
    const upTo = burst.length + Math.round(SR * 1) - 128
    const part = x.slice(0, upTo + 128)
    expect(run(lim2, part).lastMinGain).toBeGreaterThan(0.99)
  })

  it('ratio respected: amplitude 1.0 is reduced by about 0.89 at its peaks', () => {
    const lim = new Limiter(SR)
    const { out } = run(lim, sine(1, 1))
    expect(maxAbs(out.slice(SR / 2))).toBeCloseTo(CEIL, 2)
  })

  it('mono works and NaN/Infinity input does not poison the gain', () => {
    const lim = new Limiter(SR, 1)
    const x = sine(0.5, 0.5)
    x[100] = NaN
    x[101] = Infinity
    const { out } = run(lim, x, 128, 1)
    expect(out.every(Number.isFinite)).toBe(true)
    for (let i = 1000; i < x.length; i++) expect(out[i + lim.latency]).toBe(x[i])
  })

  it('block size independence', () => {
    const x = sine(4, 0.5)
    const a = run(new Limiter(SR), x, 128).out
    const b = run(new Limiter(SR), x, 37).out
    expect(Array.from(b)).toEqual(Array.from(a))
  })
})
