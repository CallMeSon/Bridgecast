import { describe, expect, it, vi } from 'vitest'
import { FrameClock, type Frame } from './frame-clock'

const frame = (n: number): Frame => ({ width: 1, height: 1, data: new ArrayBuffer(n) })

/** Virtual time. `step`: timers only fire on multiples of it (Windows: 15.625 ms). */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- test rig: the inferred type is the point
function fakeTime(step = 0, lateEvery = 0) {
  let now = 0
  let n = 0
  let pending: { at: number; fn: () => void } | null = null
  const timers = {
    now: () => now,
    setTimeout: vi.fn((fn: () => void, ms: number) => {
      n++
      const at = now + Math.max(1, ms)
      const extra = step && lateEvery && n % lateEvery === 0 ? step : 0
      pending = { at: (step ? Math.ceil(at / step) * step : at) + extra, fn }
      return 1 as unknown as ReturnType<typeof setTimeout>
    }),
    clearTimeout: vi.fn(() => {
      pending = null
    })
  }
  /** Fires the next timer; false when there is none due by `until`. */
  const fire = (until = Infinity): boolean => {
    if (!pending || pending.at > until) return false
    const { at, fn } = pending
    pending = null
    now = Math.max(now, at)
    fn()
    return true
  }
  return {
    timers,
    fire,
    now: () => now,
    /** The process was busy: time passes and the due timer fires only afterwards. */
    stall: (ms: number) => void (now += ms),
    run: (ms: number) => {
      const end = now + ms
      while (fire(end));
      now = end
    }
  }
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- test rig: the inferred type is the point
function setup(fps = 30, step = 0, lateEvery = 0) {
  const time = fakeTime(step, lateEvery)
  const sent: Frame[] = []
  const at: number[] = []
  const clock = new FrameClock(
    fps,
    (f) => {
      sent.push(f)
      at.push(time.now())
    },
    time.timers
  )
  return { clock, sent, at, time, timers: time.timers, tick: () => void time.fire() }
}

describe('FrameClock', () => {
  it.each([25, 29.97, 30, 50, 60])('averages %s fps on 15.625 ms timer steps', (fps) => {
    const { clock, sent, time } = setup(fps, 15.625)
    clock.start()
    clock.push(frame(1))
    time.run(10_000)
    expect(Math.abs(sent.length / 10 - fps)).toBeLessThan(fps / 100)
  })

  it('averages 30 fps with occasional late ticks on 15.625 ms steps', () => {
    const { clock, sent, time } = setup(30, 15.625, 5)
    clock.start()
    clock.push(frame(1))
    time.run(10_000)
    expect(Math.abs(sent.length / 10 - 30)).toBeLessThan(0.3)
  })

  it('does not burst after a 500 ms stall', () => {
    const { clock, at, time } = setup(30)
    clock.start()
    clock.push(frame(1))
    time.run(1000)
    time.stall(500)
    const from = at.length
    time.run(200)
    const gaps = at.slice(from + 1).map((t, i) => t - at[from + i])
    expect(gaps.length).toBeGreaterThan(3)
    for (const gap of gaps) expect(gap).toBeCloseTo(1000 / 30, 5)
  })

  it('two pushes before a tick send one frame and count one drop', () => {
    const { clock, sent, tick } = setup()
    clock.start()
    const a = frame(1)
    const b = frame(2)
    clock.push(a)
    clock.push(b)
    tick()
    expect(sent).toEqual([b])
    expect(clock.stats()).toEqual({ sent: 1, dropped: 1 })
  })

  it('a static slide: the last frame is repeated on every tick', () => {
    const { clock, sent, tick } = setup()
    clock.start()
    const a = frame(1)
    clock.push(a)
    for (let i = 0; i < 5; i++) tick()
    expect(sent).toHaveLength(5)
    expect(sent.every((f) => f === a)).toBe(true)
    expect(clock.stats()).toEqual({ sent: 5, dropped: 0 })
  })

  it('sends nothing before the first frame', () => {
    const { clock, sent, tick } = setup()
    clock.start()
    tick()
    expect(sent).toEqual([])
  })

  it('stop() stops sending and clears the timer', () => {
    const { clock, sent, timers, tick } = setup()
    clock.start()
    clock.push(frame(1))
    tick()
    clock.stop()
    tick()
    expect(sent).toHaveLength(1)
    expect(timers.clearTimeout).toHaveBeenCalledTimes(1)
  })

  it('start() twice does not create two timers', () => {
    const { clock, timers } = setup()
    clock.start()
    clock.start()
    expect(timers.setTimeout).toHaveBeenCalledTimes(1)
  })
})
