import type { CaptureSource, PageBackend, PageBackendEvents, PageSize } from './page-backend'
import { loadFailedText } from './page-backend'
import type { WebPageEngine } from './web-engine'
import type { WebNavState } from '../../shared/web'
import { webDomain } from '../../shared/web'
import { slideshowSourceId } from '../slideshow/capture'
import { webLog } from './web-log'

/** Operator copy when the helper window cannot be captured (never a screen fallback). */
export const WEB_WINDOW_NOT_CAPTURABLE =
  'The web page window cannot be captured. Showing the last snapshot.'

/** `sendInputEvent` key names back to the DOM names the helper's key table uses. */
const DOM_KEYS: Readonly<Record<string, string>> = {
  Right: 'ArrowRight',
  Left: 'ArrowLeft',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  Space: ' '
}

function domKey(electronKey: string): string {
  return DOM_KEYS[electronKey] ?? electronKey
}

/** What the app uses to find the helper window's `desktopCapturer` source (injected in tests). */
type GetSources = (types: ['window']) => Promise<{ id: string; thumbnail?: unknown }[]>

interface WebView2BackendOptions {
  /** `desktopCapturer.getSources`, as main passes it. */
  getSources: GetSources
  /**
   * Where to park the helper window: outside every display, so the mouse pointer can never
   * be inside it (Windows capture draws the cursor into the frame; see web.log).
   */
  parkAt?: (canvas: PageSize) => { x: number; y: number }
}

interface PageState {
  /** Empty until the helper answers `open`. */
  windowId: string
  audioPipe: string | null
  canvas: PageSize
  lastNav?: WebNavState
  /** What the helper was last told; undefined = not told yet. */
  live?: boolean
  muted?: boolean
  level?: number
}

/**
 * Web deck pages in `web-bridge.exe`: each deck is a WebView2 window the helper owns, and
 * the outputs capture it with `desktopCapturer` (`chromeMediaSource: 'desktop'`). Sound
 * arrives through the helper's PCM pipe, not through the capture.
 */
export class WebView2PageBackend implements PageBackend {
  private pages = new Map<string, PageState>()
  private events: PageBackendEvents | null = null

  constructor(
    private engine: WebPageEngine,
    private opts: WebView2BackendOptions
  ) {
    engine.on('nav', (s) => {
      const p = this.pages.get(s.deckId)
      if (p) p.lastNav = s
      this.events?.nav(s)
    })
    engine.on('status', (s) => {
      const p = this.pages.get(s.deckId)
      if (!p) return
      webLog(`${s.deckId} helper status ${s.status}${s.message ? `: ${s.message}` : ''}`)
      if (s.status === 'ready') {
        // The helper reloads a crashed page by itself and reports it ready again: HOLD
        // stays until the operator resumes, so recovery needs this event.
        this.events?.loaded(s.deckId, {
          title: p.lastNav?.title ?? '',
          url: p.lastNav?.url ?? ''
        })
        return
      }
      if (s.status === 'error') {
        const domain = webDomain(p.lastNav?.url ?? '')
        this.events?.loadFailed(s.deckId, s.message || loadFailedText(domain))
        return
      }
      // `loading` = a new main-frame document started (NavigationStarting, or the reload
      // after a crash). The helper's nav `loading` stays true after a failed load, so only
      // this status may end an error.
      this.events?.navStarted(s.deckId)
    })
    engine.on('crashed', (deckId) => {
      const p = this.pages.get(deckId)
      if (!p) return
      webLog(`${deckId} helper reported a crash`)
      this.events?.crashed(deckId, loadFailedText(webDomain(p.lastNav?.url ?? '')))
    })
    engine.on('hung', (deckId) => {
      if (!this.pages.has(deckId)) return
      webLog(`${deckId} helper reported a hung page`)
      this.events?.hung(deckId)
    })
    engine.on('exited', () => {
      webLog('helper exited')
      for (const deckId of [...this.pages.keys()]) {
        const p = this.pages.get(deckId)
        this.events?.crashed(deckId, loadFailedText(webDomain(p?.lastNav?.url ?? '')))
      }
    })
  }

  setEvents(events: PageBackendEvents): void {
    this.events = events
  }

  async open(
    deckId: string,
    o: {
      url: string
      canvas: PageSize
      zoom: number
      profile: string
      live?: boolean
      level?: number
    }
  ): Promise<void> {
    const at = this.opts.parkAt?.(o.canvas)
    // Listed before the helper answers: a quick page reports `ready` before the reply to `open`.
    const page: PageState = { windowId: '', audioPipe: null, canvas: o.canvas }
    this.pages.set(deckId, page)
    let r: Awaited<ReturnType<WebPageEngine['open']>>
    try {
      r = await this.engine.open(deckId, {
        ...o,
        live: o.live ?? false,
        // Never heard before main has said what it may sound like (`setMuted`).
        muted: true,
        ...(at ? { x: at.x, y: at.y } : {})
      })
    } catch (e) {
      if (this.pages.get(deckId) === page) this.pages.delete(deckId)
      throw e
    }
    webLog(
      `${deckId} helper window ${r.windowId}${r.audioPipe ? ` pipe ${r.audioPipe}` : ' (no audio pipe)'}`
    )
    // Closed (or opened again) meanwhile: this answer is for a page that is gone.
    if (this.pages.get(deckId) !== page) return
    page.windowId = r.windowId
    page.audioPipe = r.audioPipe
  }

  /** The page may still be opening when the first capture id is asked for (operator preview). */
  private async pageOrWait(deckId: string, ms = 3000): Promise<PageState | null> {
    const until = Date.now() + ms
    while (Date.now() < until) {
      const p = this.pages.get(deckId)
      if (p?.windowId) return p
      await new Promise((r) => setTimeout(r, 50))
    }
    const p = this.pages.get(deckId)
    return p?.windowId ? p : null
  }

  async load(deckId: string, url: string): Promise<void> {
    await this.engine.navigate(deckId, url)
  }

  async reload(deckId: string): Promise<void> {
    await this.engine.reload(deckId)
  }

  async back(deckId: string): Promise<void> {
    await this.engine.back(deckId)
  }

  async forward(deckId: string): Promise<void> {
    await this.engine.forward(deckId)
  }

  /** The helper has a stop command now (the Prepare toolbar's Stop). */
  stop(deckId: string): void {
    if (!this.pages.has(deckId)) return
    this.engine.stop(deckId)
  }

  setLive(deckId: string, live: boolean): void {
    const p = this.pages.get(deckId)
    // The helper has no page to tell until `open` is answered.
    if (!p?.windowId || p.live === live) return
    p.live = live
    this.engine.setLive(deckId, live)
  }

  key(deckId: string, key: 'ArrowRight' | 'ArrowLeft'): void {
    this.engine.input(deckId, { kind: 'key', type: 'keyDown', keyCode: key, modifiers: [] })
    this.engine.input(deckId, { kind: 'key', type: 'keyUp', keyCode: key, modifiers: [] })
  }

  /**
   * The validated Electron pixel event, in the page's normalized space. The helper turns it
   * into DevTools input for its own CSS viewport, so it survives zoom and window resizes.
   */
  input(deckId: string, ev: Electron.InputEvent): void {
    const p = this.pages.get(deckId)
    if (!p) return
    const e = ev as unknown as Record<string, unknown>
    const { width: w, height: h } = p.canvas
    const unit = (v: unknown, size: number): number =>
      Math.min(Math.max((typeof v === 'number' ? v : 0) / size, 0), 1)
    const type = String(e.type)
    if (type === 'mouseWheel') {
      this.engine.input(deckId, {
        kind: 'wheel',
        x: unit(e.x, w),
        y: unit(e.y, h),
        deltaX: typeof e.deltaX === 'number' ? e.deltaX : 0,
        deltaY: typeof e.deltaY === 'number' ? e.deltaY : 0
      })
      return
    }
    if (type === 'keyDown' || type === 'keyUp' || type === 'char') {
      this.engine.input(deckId, {
        kind: 'key',
        type,
        keyCode: domKey(String(e.keyCode ?? '')),
        modifiers: Array.isArray(e.modifiers) ? (e.modifiers as string[]) : []
      })
      return
    }
    if (type === 'mouseLeave') {
      this.engine.input(deckId, {
        kind: 'mouse',
        type: 'mouseLeave',
        x: 0,
        y: 0,
        button: 'left',
        clickCount: 0
      })
      return
    }
    this.engine.input(deckId, {
      kind: 'mouse',
      type: type as 'mouseDown' | 'mouseUp' | 'mouseMove',
      x: unit(e.x, w),
      y: unit(e.y, h),
      button: (e.button as 'left' | 'right' | 'middle') ?? 'left',
      clickCount: typeof e.clickCount === 'number' ? e.clickCount : 0
    })
  }

  async setZoom(deckId: string, zoom: number): Promise<void> {
    await this.engine.setZoom(deckId, zoom)
  }

  resize(canvas: PageSize): void {
    for (const [deckId, p] of this.pages) {
      p.canvas = canvas
      void this.engine.resize(deckId, canvas).catch(() => undefined)
    }
  }

  async captureSource(deckId: string, requester: unknown): Promise<CaptureSource> {
    void requester // the helper window is captured with a fresh source id, not per requester
    const p = await this.pageOrWait(deckId)
    if (!p) throw new Error('The web page is not open. Reload the deck, then try again.')
    try {
      const id = await slideshowSourceId(p.windowId, (types) => this.opts.getSources(types))
      return { id, kind: 'desktop' }
    } catch (e) {
      // Never fall back to a screen: the output shows the deck's snapshot instead.
      webLog(
        `${deckId} helper window ${p.windowId} not capturable: ${e instanceof Error ? e.message : String(e)}`
      )
      throw new Error(WEB_WINDOW_NOT_CAPTURABLE)
    }
  }

  /** A PNG of the page from WebView2 itself: no window frame, no cursor, works parked. */
  async snapshot(deckId: string): Promise<Buffer | null> {
    const p = this.pages.get(deckId)
    if (!p) return null
    try {
      const b64 = await this.engine.snapshot(deckId)
      return b64 ? Buffer.from(b64, 'base64') : null
    } catch (e) {
      console.warn('[web] helper snapshot failed:', e instanceof Error ? e.message : e)
      return null
    }
  }

  popups(): number {
    return 0
  }

  audioPipe(deckId: string): string | null {
    return this.pages.get(deckId)?.audioPipe ?? null
  }

  setMuted(deckId: string, muted: boolean): void {
    const p = this.pages.get(deckId)
    if (!p?.windowId || p.muted === muted) return
    p.muted = muted
    // A failed request is sent again with the next change of the Program.
    void this.engine.setMuted(deckId, muted).catch(() => (p.muted = undefined))
  }

  setLevel(deckId: string, level: number): void {
    const p = this.pages.get(deckId)
    if (!p?.windowId || p.level === level) return
    p.level = level
    void this.engine.setLevel(deckId, level).catch(() => (p.level = undefined))
  }

  /** After the supervisor restarted the helper: the pages have new windows and pipes. */
  applyReopened(pages: Map<string, { windowId: string; audioPipe: string | null }>): void {
    for (const [deckId, r] of pages) {
      const p = this.pages.get(deckId)
      if (!p) continue
      p.windowId = r.windowId
      p.audioPipe = r.audioPipe
      // The new helper process has not been told any of these.
      p.live = undefined
      p.muted = undefined
      p.level = undefined
    }
  }

  async debug(deckId: string): Promise<Record<string, unknown> | null> {
    const p = this.pages.get(deckId)
    if (!p) return null
    return {
      windowOpen: false,
      contentSize: [p.canvas.width, p.canvas.height],
      sizeOk: true,
      url: p.lastNav?.url ?? ''
    }
  }

  async signOut(profiles: string[]): Promise<void> {
    for (const profile of new Set(profiles)) {
      await this.engine.signOut(profile).catch((e: unknown) => {
        console.warn('[web] sign out failed:', e instanceof Error ? e.message : e)
      })
    }
  }

  close(deckId: string): void {
    this.pages.delete(deckId)
    void this.engine.close(deckId).catch(() => undefined)
  }

  dispose(): void {
    this.pages.clear()
    void this.engine.shutdown().catch(() => undefined)
  }
}
