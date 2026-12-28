import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeWebEngine } from './fake-web-engine'
import { WEB_ENGINE_FALLBACK, WebEngineSupervisor } from './web-engine-supervisor'

const canvas = { width: 1920, height: 1080 }
const open = { url: 'https://canva.com/x', canvas, zoom: 1, profile: 'default' }

let engines: FakeWebEngine[]
let holds: string[]
let fallbacks: string[]
let reopened: Map<string, { windowId: string; audioPipe: string | null }>[]
let sup: WebEngineSupervisor

beforeEach(() => {
  vi.useFakeTimers()
  engines = []
  holds = []
  fallbacks = []
  reopened = []
  sup = new WebEngineSupervisor({
    create: () => {
      const e = new FakeWebEngine()
      const n = engines.length + 1
      e.open = async (deckId, o) => {
        e.opened.set(deckId, o)
        e.sizes.set(deckId, o.canvas)
        return { windowId: `w${n}-${deckId}`, audioPipe: null }
      }
      engines.push(e)
      return e
    },
    onHold: (deckId) => holds.push(deckId),
    onFallback: (m) => fallbacks.push(m)
  })
  sup.onPagesReopened = (pages) => reopened.push(pages)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('WebEngineSupervisor', () => {
  it('starts the helper on the first open, then pings it', async () => {
    await sup.open('d1', open)
    expect(engines).toHaveLength(1)
    expect(engines[0].opened.get('d1')?.url).toBe(open.url)
    expect(sup.ready()).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(engines[0].alive).toBe(true)
  })

  it('a hung helper: HOLD the pages, restart, and reopen them at their last URL', async () => {
    await sup.open('d1', open)
    await sup.navigate('d1', 'https://canva.com/next')
    engines[0].pingFails = true
    await vi.advanceTimersByTimeAsync(1000)
    expect(holds).toEqual(['d1'])
    expect(engines).toHaveLength(2)
    expect(engines[1].opened.get('d1')?.url).toBe('https://canva.com/next')
    expect(reopened.at(-1)?.get('d1')?.windowId).toBe('w2-d1')
    expect(sup.ready()).toBe(true)
  })

  it('a restarted helper opens a page at the last level it was told', async () => {
    await sup.open('d1', { ...open, level: 1 })
    await sup.setLevel('d1', 0.25)
    engines[0].emitExit()
    await vi.advanceTimersByTimeAsync(0)
    expect(engines[1].opened.get('d1')?.level).toBe(0.25)
  })

  it('a helper that exits on its own is restarted the same way', async () => {
    await sup.open('d1', open)
    engines[0].emitExit()
    await vi.advanceTimersByTimeAsync(0)
    expect(engines).toHaveLength(2)
    expect(engines[1].opened.get('d1')?.url).toBe(open.url)
    expect(holds).toEqual([]) // exited, not hung: the exited event makes main hold
  })

  it('three restarts, then it gives up and tells main to fall back (once)', async () => {
    await sup.open('d1', open)
    for (let i = 0; i < 4; i++) {
      engines.at(-1)!.pingFails = true
      await vi.advanceTimersByTimeAsync(1000)
    }
    expect(engines.length).toBeLessThanOrEqual(4)
    expect(fallbacks).toEqual([WEB_ENGINE_FALLBACK])
    expect(sup.ready()).toBe(false)
    // No further restarts after giving up.
    await vi.advanceTimersByTimeAsync(5000)
    expect(fallbacks).toHaveLength(1)
  })

  it('shutdown stops the heartbeat and the helper', async () => {
    await sup.open('d1', open)
    await sup.shutdown()
    expect(engines[0].alive).toBe(false)
    const n = engines.length
    await vi.advanceTimersByTimeAsync(5000)
    expect(engines).toHaveLength(n)
    expect(sup.ready()).toBe(false)
  })

  it('a helper that cannot start at all falls back to Electron once', async () => {
    const second = new WebEngineSupervisor({
      create: () => {
        const e = new FakeWebEngine()
        e.open = async () => {
          throw Object.assign(new Error('web-bridge.exe not found'), { code: 'start' })
        }
        return e
      },
      onHold: (deckId) => holds.push(deckId),
      onFallback: (m) => fallbacks.push(m)
    })
    await expect(second.open('d1', open)).rejects.toMatchObject({ code: 'start' })
    expect(fallbacks).toEqual([WEB_ENGINE_FALLBACK])
    expect(second.ready()).toBe(false)
    await vi.advanceTimersByTimeAsync(5000)
    expect(fallbacks).toHaveLength(1)
  })
})

describe('WebEngineSupervisor during a restart', () => {
  /** A hung helper whose shutdown takes until `release` is called. */
  async function restarting(): Promise<() => Promise<void>> {
    await sup.open('d1', open)
    let release = (): void => {}
    const gate = new Promise<void>((r) => (release = r))
    engines[0].shutdown = () => gate
    engines[0].pingFails = true
    await vi.advanceTimersByTimeAsync(1000)
    return async () => {
      release()
      await vi.advanceTimersByTimeAsync(0)
    }
  }

  it('starts one helper only; a page opened meanwhile is opened once, by the new one', async () => {
    const finish = await restarting()
    const second = sup.open('d2', open)
    const nav = sup.navigate('d1', 'https://canva.com/later')
    expect(engines).toHaveLength(1)
    await finish()
    await expect(second).resolves.toMatchObject({ windowId: 'w2-d2' })
    await nav
    expect(engines).toHaveLength(2)
    expect([...engines[1].opened.keys()]).toEqual(['d1', 'd2'])
  })

  it('gives a page whose open the restart cut off the window of the new helper', async () => {
    await sup.open('d1', open)
    let cutOff = (): void => {}
    engines[0].open = () =>
      new Promise((_, reject) => (cutOff = () => reject(new Error('shutting down'))))
    engines[0].shutdown = async () => cutOff()
    const second = sup.open('d2', open)
    engines[0].pingFails = true
    await vi.advanceTimersByTimeAsync(1000)
    await expect(second).resolves.toMatchObject({ windowId: 'w2-d2' })
    expect([...engines[1].opened.keys()]).toEqual(['d1', 'd2'])
  })

  it('an open the helper refuses still fails, with no restart', async () => {
    await sup.open('d1', open)
    engines[0].open = async () => {
      throw new Error('refused')
    }
    await expect(sup.open('d2', open)).rejects.toThrow('refused')
    expect(engines).toHaveLength(1)
  })

  it('starts no helper when shut down meanwhile', async () => {
    const finish = await restarting()
    await sup.shutdown()
    await finish()
    expect(engines).toHaveLength(1)
  })
})
