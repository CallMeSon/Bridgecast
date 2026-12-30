import { BrowserWindow, screen } from 'electron'
import { join } from 'path'
import { toDisplayInfo, type DisplayInfo } from '../shared/displays'
import { Send, type HdmiStatus } from '../shared/ipc'
import type { HdmiSettings } from '../shared/settings'
import {
  placeRect,
  planHdmi,
  type Bounds,
  type HdmiPlan,
  type ScreenDisplay,
  type TargetMemo
} from './hdmi-plan'
import { loadRenderer } from './renderer-load'
import { quietE2e, quietRect } from './quiet-e2e'

const RESTART_DELAY_MS = 1000

/** Connected displays with their DIP bounds and exact-cover rect, primary marked. */
export function screenDisplays(): ScreenDisplay[] {
  const primaryId = screen.getPrimaryDisplay().id
  return screen.getAllDisplays().map((d, i) => {
    const info = { ...toDisplayInfo(d, primaryId, i), bounds: { ...d.bounds } }
    return { ...info, place: placeRect(info, d.scaleFactor) }
  })
}

/** Displays for the renderer; the one holding the operator window is marked. */
export const displayInfos = (
  ds: ScreenDisplay[],
  operatorId: number | null = null
): DisplayInfo[] =>
  ds.map(({ id, label, width, height, primary }) => ({
    id,
    label,
    width,
    height,
    primary,
    ...(id === operatorId ? { operator: true } : {})
  }))

/** Operator window moves/resizes are coalesced before HDMI is re-planned. */
const OPERATOR_MOVE_DEBOUNCE_MS = 150

/** Read by the dev/e2e debug hook (globalThis.__pptHdmi, only with PPT_OUTPUT_DUMP). */
export interface HdmiDebug {
  status: HdmiStatus
  exists: boolean
  ready: boolean
  visible: boolean
  /** A crashed window is still on screen as the cover until the rebuilt one shows. */
  covered: boolean
  focusable: boolean
  bounds: Bounds | null
  creates: number
  plans: string[]
  /** Displays as HDMI sees them (with the exact-cover rect). */
  displays: ScreenDisplay[]
  /** The display holding the operator window (never used for HDMI). */
  operatorId: number | null
}

/**
 * The HDMI output: one visible, frameless window covering the chosen second
 * display and rendering the renderer's `#/output` route (it receives the
 * `program:state` broadcasts).
 *
 * - Built when HDMI is enabled, destroyed when disabled or on app quit.
 * - Shown only after its renderer sent `output:ready` (first layer on screen),
 *   so it never flashes white or black when it appears.
 * - Never takes focus (focusable: false, showInactive): the operator window
 *   keeps the keyboard and its shortcuts. Not in the taskbar; cannot be closed
 *   by the user (it cannot be focused for Alt+F4, and `close` is refused).
 * - Follows `screen` events through planHdmi (see hdmi-plan.ts): unplugged →
 *   hidden (never moved onto another screen), re-plugged → shown again,
 *   resolution/scale change → bounds re-applied.
 * - Never on the display holding the operator window (it can differ from the
 *   primary after a primary swap, or when the operator window is dragged
 *   across): hidden there with an error, re-planned when that window moves.
 */
export class HdmiOutput {
  private win: BrowserWindow | null = null
  private ready = false
  private memo: TargetMemo | null = null
  private status: HdmiStatus = { state: 'off' }
  private started = false
  private quitting = false
  private restartTimer: ReturnType<typeof setTimeout> | null = null
  private creates = 0
  private plans: string[] = []
  private operatorWin: BrowserWindow | null = null
  private operatorTimer: ReturnType<typeof setTimeout> | null = null
  private lastOperatorId: number | null = null
  /** Tells whoever has windows that follow the output (native shows): its display, or null before it goes. */
  private placeListener: ((target: ScreenDisplay | null) => Promise<void>) | null = null
  private settledListener: ((deckId: string | null) => void) | null = null
  /** Bumped by every show, so a hide that waited for the shows to move back is dropped when the output came back. */
  private showSeq = 0
  /** A crashed window that was on screen: stays up as the cover (its last frame) until the rebuilt window is shown. */
  private cover: BrowserWindow | null = null
  /** Target display bounds last applied (used by quiet mode while the real window sits off-screen). */
  private plannedBounds: Bounds | null = null

  /**
   * @param onRetarget called when the output display was re-matched under a
   *   new id (Windows renumbered a re-plugged screen) so the id is saved.
   */
  constructor(
    private hdmi: HdmiSettings,
    private onStatus: (s: HdmiStatus) => void,
    private onDisplays: (d: DisplayInfo[]) => void,
    private onRetarget: (displayId: number) => void,
    private getDisplays: () => ScreenDisplay[] = screenDisplays
  ) {}

  start(): void {
    if (this.started || this.quitting) return
    this.started = true
    screen.on('display-added', this.onScreen)
    screen.on('display-removed', this.onScreen)
    screen.on('display-metrics-changed', this.onScreen)
    this.reconcile()
  }

  apply(next: HdmiSettings): void {
    this.hdmi = { ...next }
    if (this.started) this.reconcile()
  }

  displays(): DisplayInfo[] {
    return displayInfos(this.getDisplays(), this.operatorDisplayId())
  }

  /** The display holding the operator window, or null when there is none. */
  operatorDisplayId(): number | null {
    const w = this.operatorWin
    if (!w || w.isDestroyed()) return null
    if (quietE2e()) return screen.getPrimaryDisplay().id
    return screen.getDisplayMatching(w.getBounds()).id
  }

  /**
   * Follows the operator window: when it moves to another display (dragged,
   * maximized there, snapped), the display list is re-sent and HDMI re-planned
   * so the output never covers it.
   */
  watchOperator(win: BrowserWindow): void {
    this.operatorWin = win
    this.lastOperatorId = this.operatorDisplayId()
    const changed = (): void => {
      if (this.operatorTimer) clearTimeout(this.operatorTimer)
      this.operatorTimer = setTimeout(() => {
        this.operatorTimer = null
        if (this.quitting || this.operatorWin !== win || win.isDestroyed()) return
        const id = this.operatorDisplayId()
        if (id === this.lastOperatorId) return
        this.onScreen()
      }, OPERATOR_MOVE_DEBOUNCE_MS)
    }
    win.on('move', changed)
    win.on('resize', changed)
    win.on('closed', () => {
      if (this.operatorWin === win) this.operatorWin = null
    })
    if (this.started) this.onScreen()
  }

  /** Windows: the native shows follow the output display and leave it before the output window hides. */
  onPlacement(cb: (target: ScreenDisplay | null) => Promise<void>): void {
    this.placeListener = cb
  }

  /** The native deck whose stream is complete on the output; null when the window was created again. */
  onSettled(cb: (deckId: string | null) => void): void {
    this.settledListener = cb
  }

  /** Native handle of the visible output window (Windows), or null. */
  handle(): string | null {
    const w = this.win
    if (!w || w.isDestroyed() || !w.isVisible()) return null
    return w.getNativeWindowHandle().readBigUInt64LE().toString()
  }

  /** Back above a raised slide show; only this window is touched, so it works while PowerPoint hangs. */
  toTop(): void {
    if (this.win && !this.win.isDestroyed()) this.win.moveTop()
  }

  /** The display with these bounds. */
  private displayAt(bounds: Bounds): ScreenDisplay | undefined {
    return this.getDisplays().find((x) => sameRect(x.bounds, bounds))
  }

  private placeOn(bounds: Bounds): void {
    const d = this.displayAt(bounds)
    if (d) void this.placeListener?.(d)
  }

  /** Waits (at most PLACE_WAIT_MS) for the listener, then runs `then` unless a show came in meanwhile. */
  private leave(then: () => void): void {
    const seq = this.showSeq
    const cb = this.placeListener
    if (!cb) return then()
    let done = false
    const finish = (): void => {
      if (done) return
      done = true
      if (seq !== this.showSeq) return
      then()
      this.reconcile() // HDMI may have been turned on again while the shows were leaving
    }
    setTimeout(finish, PLACE_WAIT_MS)
    cb(null).then(finish, finish)
  }

  getStatus(): HdmiStatus {
    return this.status
  }

  /** True when `wc` is the HDMI output window's renderer. */
  ownsWebContents(wc: Electron.WebContents): boolean {
    return !!this.win && !this.win.isDestroyed() && this.win.webContents === wc
  }

  /** A display was added, removed or changed (also used by the e2e fake displays). */
  readonly onScreen = (): void => {
    if (this.quitting) return
    this.lastOperatorId = this.operatorDisplayId()
    this.onDisplays(this.displays())
    this.reconcile()
  }

  get debug(): HdmiDebug {
    const w = this.win && !this.win.isDestroyed() ? this.win : null
    return {
      status: this.status,
      exists: !!w,
      ready: this.ready,
      visible: !!w?.isVisible(),
      covered: !!this.cover && !this.cover.isDestroyed() && this.cover.isVisible(),
      focusable: !!w?.isFocusable(),
      bounds: w ? w.getBounds() : null,
      creates: this.creates,
      plans: [...this.plans],
      displays: this.getDisplays(),
      operatorId: this.operatorDisplayId()
    }
  }

  shutdown(): void {
    this.quitting = true
    screen.removeListener('display-added', this.onScreen)
    screen.removeListener('display-removed', this.onScreen)
    screen.removeListener('display-metrics-changed', this.onScreen)
    if (this.restartTimer) clearTimeout(this.restartTimer)
    this.restartTimer = null
    this.dropCover()
    if (this.operatorTimer) clearTimeout(this.operatorTimer)
    this.operatorTimer = null
    this.destroyWindow()
  }

  private reconcile(): void {
    if (this.quitting) return
    const w = this.win && !this.win.isDestroyed() ? this.win : null
    const plan = planHdmi(
      this.hdmi,
      this.getDisplays(),
      this.memo,
      {
        exists: !!w,
        ready: this.ready,
        visible: !!w?.isVisible(),
        bounds: w ? (quietE2e() ? this.plannedBounds : w.getBounds()) : null
      },
      this.operatorDisplayId()
    )
    this.memo = plan.memo
    // No display to cover (removed, operator's, disabled): the cover goes too.
    if (plan.targetId === null) this.dropCover()
    this.run(plan, w)
    // Rebuilding behind a visible cover still counts as showing (desktop guard stays on).
    const covered = !!this.cover && plan.status.state === 'hidden' && plan.targetId !== null
    this.setStatus(covered ? { state: 'showing' } : plan.status)
    if (plan.targetId !== null && plan.targetId !== this.hdmi.displayId) {
      this.hdmi = { ...this.hdmi, displayId: plan.targetId }
      this.onRetarget(plan.targetId)
    }
  }

  private run(plan: HdmiPlan, w: BrowserWindow | null): void {
    const a = plan.action
    if (a.type !== 'none') {
      this.plans.push(a.type)
      if (this.plans.length > 50) this.plans.shift()
    }
    switch (a.type) {
      case 'create':
        this.plannedBounds = a.bounds
        this.create(this.placeFor(a.bounds))
        return
      case 'show':
        if (!w) return
        this.plannedBounds = a.bounds
        place(w, this.placeFor(a.bounds))
        // Above the taskbar of that display; it is the only thing on it.
        w.setAlwaysOnTop(true, 'screen-saver')
        w.showInactive()
        // Windows may rescale on the first show on a display with other DPI.
        place(w, this.placeFor(a.bounds))
        this.showSeq++
        this.placeOn(a.bounds)
        this.dropCover() // the rebuilt window is on top and ready
        return
      case 'setBounds':
        this.plannedBounds = a.bounds
        if (w) place(w, this.placeFor(a.bounds))
        if (w?.isVisible()) this.placeOn(a.bounds)
        return
      case 'hide':
        this.leave(() => w?.hide())
        return
      case 'destroy':
        this.leave(() => this.destroyWindow())
        return
      case 'none':
        return
    }
  }

  /** The exact-cover rect of the display with these bounds (shifted off-screen in quiet e2e mode). */
  private placeFor(bounds: Bounds): Bounds {
    const base = this.displayAt(bounds)?.place ?? bounds
    if (!quietE2e()) return base
    return quietRect(
      base,
      screen.getAllDisplays().map((d) => d.bounds)
    )
  }

  private setStatus(s: HdmiStatus): void {
    if (s.state === this.status.state && s.message === this.status.message) return
    this.status = s
    if (s.state === 'error') console.error(`[hdmi] ${s.message}`)
    this.onStatus(s)
  }

  private create(bounds: Bounds): void {
    this.creates++
    this.ready = false
    this.settledListener?.(null)
    const win = new BrowserWindow({
      show: false,
      ...bounds,
      frame: false,
      thickFrame: false,
      roundedCorners: false,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      enableLargerThanScreen: true,
      skipTaskbar: true,
      focusable: false,
      backgroundColor: '#000000',
      title: 'Bridgecast HDMI',
      paintWhenInitiallyHidden: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        // Keeps rendering while hidden (display unplugged), so it is current when shown again.
        backgroundThrottling: false,
        spellcheck: false,
        // The console's zoom spreads to every window of the app's origin; this one never zooms.
        zoomMode: 'isolated'
      }
    })
    this.win = win
    place(win, bounds)
    const wc = win.webContents
    // Only this window's own renderer can make it ready (webContents.ipc).
    wc.ipc.on(Send.outputReady, () => {
      if (this.win !== win || win.isDestroyed()) return
      this.ready = true
      this.reconcile()
    })
    wc.ipc.on(Send.outputSettled, (_e, deckId: unknown) => {
      if (this.win === win && typeof deckId === 'string') this.settledListener?.(deckId)
    })
    win.on('close', (e) => {
      if (!this.quitting) e.preventDefault()
    })
    // Keep "Bridgecast HDMI" (the page's <title> would rename it "Bridgecast").
    win.on('page-title-updated', (e) => e.preventDefault())
    wc.on('render-process-gone', (_e, details) => {
      console.error(`[hdmi] renderer stopped (${details.reason}); recreating it`)
      this.scheduleRestart(win)
    })
    // Output only: no keyboard/mouse input, no navigation, no popups.
    wc.on('before-input-event', (e) => e.preventDefault())
    wc.on('will-navigate', (e) => e.preventDefault())
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))

    void loadRenderer(win, '/output')
  }

  private scheduleRestart(dead: BrowserWindow): void {
    if (this.quitting || this.restartTimer) return
    // Never the desktop: a dead window that is on screen stays up (its last
    // frame) until the rebuilt one is ready. Not ready, so no display event
    // can plan a show for it.
    if (this.win === dead) this.ready = false
    if (!dead.isDestroyed() && dead.isVisible()) {
      this.dropCover()
      this.cover = dead
    }
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      if (this.win === dead) {
        if (this.cover === dead) this.win = null
        else this.destroyWindow()
      }
      this.reconcile()
    }, RESTART_DELAY_MS)
  }

  private dropCover(): void {
    const c = this.cover
    this.cover = null
    if (!c) return
    if (this.win === c) this.destroyWindow()
    else if (!c.isDestroyed()) c.destroy()
  }

  private destroyWindow(): void {
    const w = this.win
    this.win = null
    this.ready = false
    this.plannedBounds = null
    if (w && !w.isDestroyed()) w.destroy()
  }
}

/** Longest the output window waits for the native shows to leave its display before it hides. */
const PLACE_WAIT_MS = 1500

const sameRect = (a: Bounds, b: Bounds): boolean =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

/**
 * Sets the window to `b` (a placeRect). With different scaling on the laptop
 * panel and the HDMI display, Windows can scale the size while it moves the
 * window between them, so the bounds are set again once it is on the target.
 */
function place(w: BrowserWindow, b: Bounds): void {
  w.setBounds(b)
  w.setBounds(b)
}
