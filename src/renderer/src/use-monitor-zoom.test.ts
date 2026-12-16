import { describe, expect, it } from 'vitest'
import type { Action } from '../../shared/program'
import { ZOOM_OFF, type Zoom } from '../../shared/zoom'
import { attachMonitorZoom, wheelZoomFactor, type MonitorZoomTarget } from './use-monitor-zoom'

interface FakeTarget extends MonitorZoomTarget {
  box: { left: number; top: number; width: number; height: number }
  fire(type: string, event: Record<string, unknown>): void
}

function makeTarget(box = { left: 0, top: 0, width: 400, height: 225 }): FakeTarget {
  const listeners = new Map<string, Set<EventListener>>()
  const target: FakeTarget = {
    box: { ...box },
    dataset: {},
    getBoundingClientRect: () => target.box,
    setPointerCapture: () => undefined,
    addEventListener(type, fn) {
      let set = listeners.get(type)
      if (!set) listeners.set(type, (set = new Set()))
      set.add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
    fire(type, event) {
      for (const fn of listeners.get(type) ?? []) {
        fn({ preventDefault: () => undefined, ...event } as unknown as Event)
      }
    }
  }
  return target
}

describe('wheelZoomFactor', () => {
  it('one 100-unit notch is x1.1 in, 1/1.1 out', () => {
    expect(wheelZoomFactor(-100, 0, 500)).toBeCloseTo(1.1, 6)
    expect(wheelZoomFactor(100, 0, 500)).toBeCloseTo(1 / 1.1, 6)
  })
  it('clamps a huge delta to one notch', () => {
    expect(wheelZoomFactor(-1200, 0, 500)).toBeCloseTo(1.1, 6)
  })
  it('lines count 16 px each, pages the box height', () => {
    expect(wheelZoomFactor(-3, 1, 500)).toBeCloseTo(Math.exp((48 * Math.log(1.1)) / 100), 6)
    expect(wheelZoomFactor(-1, 2, 50)).toBeCloseTo(Math.exp((50 * Math.log(1.1)) / 100), 6)
  })
  it('a trackpad pinch stays proportional', () => {
    expect(wheelZoomFactor(-2, 0, 500)).toBeCloseTo(Math.exp((2 * Math.log(1.1)) / 100), 6)
  })
})

describe('attachMonitorZoom (issue #97)', () => {
  it('double click on the monitor never resets zoom', () => {
    const el = makeTarget()
    const actions: Action[] = []
    const z2: Zoom = { scale: 2, cx: 0.5, cy: 0.5 }
    const b = attachMonitorZoom(el, z2, (a) => actions.push(a), { schedule: (r) => r() })
    el.fire('dblclick', {})
    expect(actions).toEqual([])
    b.dispose()
  })

  it('dragging after zooming out to 1x via wheel and then zooming in via + keeps the zoomed scale', () => {
    const el = makeTarget()
    const actions: Action[] = []
    let t = 1000
    const b = attachMonitorZoom(el, ZOOM_OFF, (a) => actions.push(a), {
      schedule: (r) => r(),
      now: () => t
    })
    // Wheel/pinch out while already at 1x (sets gesture timestamp at t=1000).
    el.fire('wheel', { ctrlKey: true, deltaY: 100, deltaMode: 0, clientX: 200, clientY: 112 })
    actions.length = 0
    // Operator clicks Zoom in (+) within 250ms -> state updates to 1.25x.
    t += 80
    b.sync({ scale: 1.25, cx: 0.5, cy: 0.5 })
    // Later, operator drags on the monitor to pan.
    t += 500
    el.fire('pointerdown', { button: 0, pointerId: 1, clientX: 200, clientY: 112 })
    el.fire('pointermove', { button: 0, pointerId: 1, clientX: 160, clientY: 112 })
    el.fire('pointerup', { button: 0, pointerId: 1 })
    const sets = actions.filter((a) => a.type === 'zoomSet')
    expect(sets.length).toBeGreaterThan(0)
    for (const a of sets) expect(a.scale).toBe(1.25)
    b.dispose()
  })

  it('dragging after a Ctrl+wheel and pan arrow keeps the panned position instead of snapping back', () => {
    const el = makeTarget()
    const actions: Action[] = []
    let t = 1000
    const b = attachMonitorZoom(el, { scale: 2, cx: 0.5, cy: 0.5 }, (a) => actions.push(a), {
      schedule: (r) => r(),
      now: () => t
    })
    el.fire('wheel', { ctrlKey: true, deltaY: -100, deltaMode: 0, clientX: 200, clientY: 112 })
    const zoomed = actions.at(-1)
    expect(zoomed?.type).toBe('zoomSet')
    const scale = zoomed?.type === 'zoomSet' ? zoomed.scale : 0
    // Main echoes our zoomSet, then a pan arrow moves cx to 0.7 within 250ms.
    t += 20
    b.sync({ scale, cx: 0.5, cy: 0.5 })
    t += 50
    b.sync({ scale, cx: 0.7, cy: 0.5 })
    actions.length = 0
    // Next drag (even within 250ms) starts from cx=0.7, not 0.5.
    t += 50
    el.fire('pointerdown', { button: 0, pointerId: 1, clientX: 200, clientY: 112 })
    el.fire('pointermove', { button: 0, pointerId: 1, clientX: 200, clientY: 112 })
    el.fire('pointerup', { button: 0, pointerId: 1 })
    const moved = actions.find((a) => a.type === 'zoomSet')
    expect(moved?.type === 'zoomSet' && moved.cx).toBeCloseTo(0.7, 5)
    b.dispose()
  })

  it('ignores wheel and drag when the monitor box has zero size instead of resetting to 1x', () => {
    const el = makeTarget({ left: 0, top: 0, width: 0, height: 0 })
    const actions: Action[] = []
    const b = attachMonitorZoom(el, { scale: 2, cx: 0.5, cy: 0.5 }, (a) => actions.push(a), {
      schedule: (r) => r()
    })
    el.fire('wheel', { ctrlKey: true, deltaY: -100, deltaMode: 0, clientX: 0, clientY: 0 })
    el.fire('pointerdown', { button: 0, pointerId: 1, clientX: 0, clientY: 0 })
    el.fire('pointermove', { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
    el.fire('pointerup', { button: 0, pointerId: 1 })
    expect(actions).toEqual([])
    b.dispose()
  })

  it('trackpad pinch compounds smoothly across frames while IPC echoes lag behind', () => {
    const el = makeTarget()
    const actions: Action[] = []
    let queued: (() => void)[] = []
    let t = 1000
    const b = attachMonitorZoom(el, ZOOM_OFF, (a) => actions.push(a), {
      schedule: (r) => queued.push(r),
      now: () => t
    })
    const flush = (): void => {
      const fns = queued
      queued = []
      for (const fn of fns) fn()
    }
    // Frame 1: two small pinch events compound before rAF flushes.
    el.fire('wheel', { ctrlKey: true, deltaY: -20, deltaMode: 0, clientX: 200, clientY: 112 })
    el.fire('wheel', { ctrlKey: true, deltaY: -20, deltaMode: 0, clientX: 200, clientY: 112 })
    flush()
    expect(actions).toHaveLength(1)
    const z1 = actions[0]
    expect(z1.type).toBe('zoomSet')
    // Frame 2: another pinch event before z1 echoes back, then z1 echoes back.
    t += 16
    el.fire('wheel', { ctrlKey: true, deltaY: -20, deltaMode: 0, clientX: 200, clientY: 112 })
    if (z1.type === 'zoomSet') b.sync({ scale: z1.scale, cx: z1.cx, cy: z1.cy })
    flush()
    expect(actions).toHaveLength(2)
    const z2 = actions[1]
    expect(z2.type === 'zoomSet' && z1.type === 'zoomSet' && z2.scale > z1.scale).toBe(true)
    b.dispose()
  })

  it('dispose cancels queued animation frames so stale zoomSet cannot fire later', () => {
    const el = makeTarget()
    const actions: Action[] = []
    const queued: (() => void)[] = []
    const b = attachMonitorZoom(el, { scale: 2, cx: 0.5, cy: 0.5 }, (a) => actions.push(a), {
      schedule: (r) => queued.push(r)
    })
    el.fire('wheel', { ctrlKey: true, deltaY: -100, deltaMode: 0, clientX: 200, clientY: 112 })
    b.dispose()
    for (const fn of queued) fn()
    expect(actions).toEqual([])
  })

  it('ends an active drag when zoom is reset from outside (e.g. new slide taken mid-drag)', () => {
    const el = makeTarget()
    const actions: Action[] = []
    const z2: Zoom = { scale: 2, cx: 0.5, cy: 0.5 }
    const b = attachMonitorZoom(el, z2, (a) => actions.push(a), { schedule: (r) => r() })
    // Operator begins dragging on the zoomed slide.
    el.fire('pointerdown', { button: 0, pointerId: 1, clientX: 200, clientY: 112 })
    el.fire('pointermove', { button: 0, pointerId: 1, clientX: 180, clientY: 112 })
    expect(el.dataset.panning).toBe('true')
    actions.length = 0
    // New slide is taken while pointer is still down: zoom resets to 1x from outside.
    b.sync(ZOOM_OFF)
    expect(el.dataset.panning).toBeUndefined()
    // Further pointer movement and release must not put the old zoom back on the new slide.
    el.fire('pointermove', { button: 0, pointerId: 1, clientX: 150, clientY: 112 })
    el.fire('pointerup', { button: 0, pointerId: 1 })
    expect(actions).toEqual([])
    b.dispose()
  })

  it('drops a queued drag frame when zoom is reset from outside before the frame runs', () => {
    const el = makeTarget()
    const actions: Action[] = []
    const queued: (() => void)[] = []
    const z2: Zoom = { scale: 2, cx: 0.5, cy: 0.5 }
    const b = attachMonitorZoom(el, z2, (a) => actions.push(a), {
      schedule: (r) => queued.push(r)
    })
    el.fire('pointerdown', { button: 0, pointerId: 1, clientX: 200, clientY: 112 })
    el.fire('pointermove', { button: 0, pointerId: 1, clientX: 160, clientY: 112 })
    // Reset arrives before the animation frame flushes.
    b.sync(ZOOM_OFF)
    for (const fn of queued) fn()
    el.fire('pointerup', { button: 0, pointerId: 1 })
    expect(actions).toEqual([])
    b.dispose()
  })
})
