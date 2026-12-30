import { describe, expect, it, vi } from 'vitest'
import { LEAVE_SNAPSHOT_DELAY_MS, WebHost } from './web-host'
import type { PageBackend, PageBackendEvents, PageOpenOptions } from './page-backend'
import { FakeWebEngine } from './fake-web-engine'
import { WebView2PageBackend } from './webview2-backend'
import type { WebNavState } from '../../shared/web'

/**
 * WebHost's operator rules with a scripted backend: the ready gate, HOLD and the
 * no-op navigation rule (no HOLD for a Back that cannot go back).
 */

const canvas = { width: 1920, height: 1080 }

function make(pages?: PageBackend): {
  host: WebHost
  state: { shown: unknown; frozen: boolean; webHold: boolean }
  statuses: { deckId: string; status: string }[]
  events: PageBackendEvents
  calls: string[]
  live: Map<string, boolean>
  opened: Map<string, PageOpenOptions>
} {
  let events: PageBackendEvents | null = null
  const calls: string[] = []
  const live = new Map<string, boolean>()
  const opened = new Map<string, PageOpenOptions>()
  const backend: PageBackend = {
    setEvents: (e) => {
      events = e
    },
    open: async (deckId, o) => void opened.set(deckId, o),
    load: async (deckId) => void calls.push(`load:${deckId}`),
    reload: async (deckId) => void calls.push(`reload:${deckId}`),
    back: async (deckId) => void calls.push(`back:${deckId}`),
    forward: async (deckId) => void calls.push(`forward:${deckId}`),
    stop: () => undefined,
    key: () => undefined,
    input: () => undefined,
    setZoom: async () => undefined,
    resize: () => undefined,
    captureSource: async () => ({ id: 'window:1:0', kind: 'desktop' as const }),
    snapshot: async (deckId) => {
      calls.push(`snapshot ${deckId}`)
      return null
    },
    setLive: (deckId, value) => {
      live.set(deckId, value)
    },
    signOut: async () => undefined,
    close: () => undefined,
    dispose: () => undefined
  }
  const state = {
    shown: null as unknown,
    frozen: false,
    webHold: false
  }
  const appState = {
    get state(): unknown {
      return state
    },
    setWebHold: (v: boolean): void => {
      state.webHold = v
    }
  }
  const statuses: { deckId: string; status: string }[] = []
  const lib = {
    getDeck: (id: string) => ({ id, source: 'web', name: id, web: { url: `https://a.b/${id}` } }),
    listEvents: () => [{ id: 'ev', deckIds: ['d1'] }],
    updateWebSnapshot: (): void => undefined,
    setWebZoom: () => undefined,
    renameDeck: (): void => undefined
  }
  const host = new WebHost(
    lib as never,
    appState as never,
    () => canvas,
    (deckId, s) => statuses.push({ deckId, status: s }),
    pages ?? backend,
    () => undefined
  )
  return { host, state, statuses, events: events as unknown as PageBackendEvents, calls, live, opened }
}

const navState = (
  loading: boolean,
  url = 'https://a.b/d1',
  extra: Partial<WebNavState> = {}
): WebNavState => ({
  deckId: 'd1',
  url,
  title: 'T',
  canGoBack: false,
  canGoForward: false,
  loading,
  zoom: 1,
  cursor: 'default',
  ...extra
})

const deck = { id: 'd1', source: 'web', name: 'd1', web: { url: 'https://a.b/d1' } }

describe('WebHost leaving air', () => {
  it('captures the page only after the take', async () => {
    vi.useFakeTimers()
    const { host, calls } = make()
    host.syncEvent([deck] as never, 'd1')
    host.syncEvent([deck] as never, null)
    expect(calls).not.toContain('snapshot d1')
    await vi.advanceTimersByTimeAsync(LEAVE_SNAPSHOT_DELAY_MS)
    expect(calls).toContain('snapshot d1')
    vi.useRealTimers()
  })
})

describe('WebHost ready gate', () => {
  it('is closed until the page is loaded and a frame was seen', () => {
    const { host, events } = make()
    host.syncEvent([deck] as never, null)
    expect(host.webReady('d1')).toBe(false)
    events.nav(navState(true))
    expect(host.webReady('d1')).toBe(false)
    events.loaded('d1', { title: 'T', url: 'https://a.b/d1' })
    expect(host.webReady('d1')).toBe(false)
    host.frameSeen('d1')
    expect(host.webReady('d1')).toBe(true)
  })

  it('closes again when the page starts loading another document', () => {
    const { host, events, statuses } = make()
    host.syncEvent([deck] as never, null)
    events.nav(navState(true))
    events.loaded('d1', { title: 'T', url: 'https://a.b/d1' })
    host.frameSeen('d1')
    expect(host.webReady('d1')).toBe(true)
    events.navStarted('d1')
    events.nav(navState(true, 'https://a.b/other'))
    expect(host.webReady('d1')).toBe(false)
    expect(statuses.at(-1)).toEqual({ deckId: 'd1', status: 'loading' })
    events.loaded('d1', { title: 'T', url: 'https://a.b/other' })
    expect(host.webReady('d1')).toBe(true)
  })

  it('a failed page reports the error and recovers on the next successful load', () => {
    const { host, events } = make()
    host.syncEvent([deck] as never, null)
    events.loadFailed('d1', 'Could not open a.b. Check the internet connection, then Reload.')
    expect(host.statuses()[0]).toMatchObject({ status: 'error' })
    events.navStarted('d1')
    events.nav(navState(true))
    expect(host.statuses()[0]).toMatchObject({ status: 'loading' })
    events.loaded('d1', { title: 'T', url: 'https://a.b/d1' })
    expect(host.statuses()[0]).toMatchObject({ status: 'loading' })
  })

  it('keeps the error while the failed load finishes (the error page is not a new document)', () => {
    const { host, events } = make()
    host.syncEvent([deck] as never, null)
    events.nav(navState(true, ''))
    events.loadFailed('d1', 'Could not open a.b. Check the internet connection, then Reload.')
    // Chromium commits its error page at the failed address inside the same load.
    events.nav(navState(true))
    events.loaded('d1', { title: 'a.b', url: 'https://a.b/d1' })
    events.nav(navState(false))
    host.frameSeen('d1')
    expect(host.statuses()[0]).toMatchObject({
      status: 'error',
      message: 'Could not open a.b. Check the internet connection, then Reload.'
    })
    expect(host.webReady('d1')).toBe(false)
  })
})

describe('WebHost navigation', () => {
  it('Back and Forward do nothing (and do not HOLD) when the page cannot go there', async () => {
    const { host, state, events, calls } = make()
    host.syncEvent([deck] as never, 'd1')
    state.shown = { deckId: 'd1', web: { deckId: 'd1' } }
    state.frozen = false
    events.nav(navState(false, 'https://a.b/d1', { canGoBack: false, canGoForward: false }))
    await host.back('d1')
    await host.forward('d1')
    expect(state.webHold).toBe(false)
    expect(calls).toEqual([])
  })

  it('Back on air with history HOLDS first, then goes back', async () => {
    const { host, state, events, calls } = make()
    host.syncEvent([deck] as never, 'd1')
    state.shown = { deckId: 'd1', web: { deckId: 'd1' } }
    events.nav(navState(false, 'https://a.b/d1', { canGoBack: true }))
    await host.back('d1')
    expect(state.webHold).toBe(true)
    expect(calls).toEqual(['back:d1'])
  })

  it('tells the backend which decks are on the output (the helper popup rule)', () => {
    const { host, state, live } = make()
    host.syncEvent([deck] as never, null)
    expect(live.get('d1')).toBe(false)
    state.shown = { deckId: 'd1', web: { deckId: 'd1' } }
    host.syncEvent([deck] as never, 'd1')
    expect(live.get('d1')).toBe(true)
  })
})

describe('WebHost diagnostics', () => {
  it("names the reason when the address is Google's verification wall", () => {
    const { host, events } = make()
    host.syncEvent([deck] as never, null)
    events.nav(navState(false, 'https://www.google.com/sorry/index?continue=x'))
    expect(host.statuses()[0].status).toBe('error')
    expect(host.statuses()[0].message).toContain('verify it is not a robot')
    // A normal page clears it again.
    events.nav(navState(true, 'https://www.google.com/search?q=x'))
    expect(host.statuses()[0].status).toBe('loading')
    events.nav(navState(false, 'https://www.google.com/search?q=x'))
    expect(host.statuses()[0].status).toBe('loading')
  })

  it('warns when a page has been loading for a long time (blocked or unreachable)', () => {
    vi.useFakeTimers()
    try {
      const { host } = make()
      host.syncEvent([deck] as never, null)
      vi.advanceTimersByTime(8000)
      expect(host.statuses()[0].warning).toContain('still loading')
    } finally {
      vi.useRealTimers()
    }
  })

  it('warns when a loaded page never delivers a capture frame, and clears it on a frame', () => {
    vi.useFakeTimers()
    try {
      const { host, events } = make()
      host.syncEvent([deck] as never, null)
      events.loaded('d1', { title: 'T', url: 'https://a.b/d1' })
      expect(host.statuses()[0].warning).toBeUndefined()
      vi.advanceTimersByTime(8000)
      expect(host.statuses()[0].warning).toContain('cannot be captured')
      host.frameSeen('d1')
      expect(host.statuses()[0].warning).toBeUndefined()
      expect(host.statuses()[0].status).toBe('ready')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('WebHost over the helper (issue 207)', () => {
  it('leaves no page on Loading when 50 quick pairs report ready before `open` is answered', async () => {
    const engine = new FakeWebEngine()
    // A quick page finishes its load while the helper is still starting the sound capture, so
    // its reports reach the app before the reply to `open`.
    engine.open = async (deckId) => {
      engine.emitStatus(deckId, 'loading')
      engine.emitNav({ ...navState(true), deckId })
      engine.emitStatus(deckId, 'ready')
      return { windowId: `fake-${deckId}`, audioPipe: null }
    }
    const backend = new WebView2PageBackend(engine, { getSources: async () => [] })
    const { host } = make(backend)
    const ids = Array.from({ length: 100 }, (_, i) => `d${i}`)
    host.syncEvent(ids.map((id) => ({ ...deck, id })) as never, null)
    await Promise.resolve()
    for (const id of ids) host.frameSeen(id)
    expect(ids.filter((id) => !host.webReady(id))).toEqual([])
  })
})

describe('WebHost sound level', () => {
  it('opens a page at the level main gives for its deck', () => {
    const { host, opened } = make()
    host.levelOf = () => 0.25
    host.syncEvent([deck] as never, null)
    expect(opened.get('d1')?.level).toBe(0.25)
  })
})
